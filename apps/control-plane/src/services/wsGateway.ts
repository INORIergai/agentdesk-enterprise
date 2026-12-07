import { randomUUID } from 'node:crypto';
import type { IncomingMessage, Server } from 'node:http';
import type {
  AdminWsEvent,
  ApprovalDto,
  BroadcastNotice,
  ClientToServerWs,
  EffectivePolicy,
  LocalToolName,
  MandateScope,
  ServerToClientWs,
} from '@agentdesk/shared-types';
import { WebSocket, WebSocketServer, type RawData } from 'ws';
import type { AppConfig } from '../config.js';
import type { DbPool } from '../db/pool.js';
import type { AuthService } from '../services/authService.js';
import type { PolicyService } from '../services/policyService.js';
import type { JwtPayload } from '../lib/jwt.js';
import { hasRole } from '../lib/jwt.js';

interface ClientConn {
  ws: WebSocket;
  accountId: string;
  departmentId: string;
  deviceId: string | null;
  deviceRowId: string | null;
  presence: 'active' | 'idle';
  lastSeen: number;
  helloAt: number | null;
}

interface PendingCall {
  resolve: (value: { ok: boolean; result?: unknown; error?: string }) => void;
  timer: NodeJS.Timeout;
}

const HEARTBEAT_INTERVAL_MS = 30_000;
const OFFLINE_TIMEOUT_MS = 90_000;

export class WsGateway {
  private readonly wss = new WebSocketServer({ noServer: true });
  private readonly clients = new Map<string, Set<ClientConn>>();
  private readonly allClients = new Set<ClientConn>();
  private readonly adminConns = new Set<WebSocket>();
  private readonly pending = new Map<string, PendingCall>();
  private heartbeatTimer: NodeJS.Timeout | null = null;
  private sweepTimer: NodeJS.Timeout | null = null;
  private noticeLoader:
    | ((accountId: string, departmentId: string) => Promise<BroadcastNotice[]>)
    | null = null;

  constructor(
    private readonly config: AppConfig,
    private readonly pool: DbPool,
    private readonly auth: AuthService,
    private readonly policies: PolicyService,
    private readonly log: { info: (o: unknown, m?: string) => void; warn: (o: unknown, m?: string) => void },
  ) {}

  setNoticeLoader(fn: (accountId: string, departmentId: string) => Promise<BroadcastNotice[]>): void {
    this.noticeLoader = fn;
  }

  attach(server: Server): void {
    server.on('upgrade', (req, socket, head) => {
      let url: URL;
      try {
        url = new URL(req.url ?? '/', 'http://localhost');
      } catch {
        socket.destroy();
        return;
      }
      const pathname = url.pathname;
      if (pathname !== '/ws/client' && pathname !== '/ws/admin') {
        socket.destroy();
        return;
      }
      const token = url.searchParams.get('token') ?? '';
      let payload: JwtPayload;
      try {
        payload = this.auth.verifyToken(token);
      } catch {
        socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
        socket.destroy();
        return;
      }
      if (pathname === '/ws/admin' && !hasRole(payload.role, 'dept_admin')) {
        socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
        socket.destroy();
        return;
      }
      this.wss.handleUpgrade(req, socket, head, (ws) => {
        if (pathname === '/ws/admin') this.onAdminConnection(ws, payload);
        else this.onClientConnection(ws, payload);
      });
    });
    this.heartbeatTimer = setInterval(() => this.heartbeat(), HEARTBEAT_INTERVAL_MS);
    this.sweepTimer = setInterval(() => {
      void this.sweepOffline();
    }, 15_000);
    this.heartbeatTimer.unref?.();
    this.sweepTimer.unref?.();
  }

  private send(ws: WebSocket, msg: ServerToClientWs | AdminWsEvent): void {
    if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
  }

  private onAdminConnection(ws: WebSocket, payload: JwtPayload): void {
    this.adminConns.add(ws);
    this.send(ws, { t: 'device_presence', onlineClients: this.onlineClientCount() });
    ws.on('message', () => {
      /* admin connections are downstream-only */
    });
    ws.on('close', () => this.adminConns.delete(ws));
    ws.on('error', () => this.adminConns.delete(ws));
    void payload;
  }

  private onClientConnection(ws: WebSocket, payload: JwtPayload): void {
    const conn: ClientConn = {
      ws,
      accountId: payload.sub,
      departmentId: payload.departmentId,
      deviceId: null,
      deviceRowId: null,
      presence: 'active',
      lastSeen: Date.now(),
      helloAt: null,
    };
    this.allClients.add(conn);

    ws.on('message', (raw: RawData) => {
      conn.lastSeen = Date.now();
      let msg: ClientToServerWs;
      try {
        msg = JSON.parse(raw.toString()) as ClientToServerWs;
      } catch {
        return;
      }
      switch (msg.t) {
        case 'hello':
          void this.onHello(conn, msg.deviceId, msg.appVersion, msg.hostname, msg.osVersion);
          break;
        case 'heartbeat':
          conn.presence = msg.presence === 'idle' ? 'idle' : 'active';
          if (conn.deviceRowId) {
            void this.pool
              .query(
                `UPDATE client_devices SET presence_status=$2, last_heartbeat_at=NOW() WHERE id=$1`,
                [conn.deviceRowId, conn.presence],
              )
              .catch(() => undefined);
          }
          break;
        case 'pong':
          break;
        case 'policy_ack':
          if (conn.deviceRowId) {
            void this.pool
              .query('UPDATE client_devices SET applied_policy_version=$2 WHERE id=$1', [
                conn.deviceRowId,
                msg.version,
              ])
              .catch(() => undefined);
          }
          break;
        case 'local_tool_result': {
          const pendingCall = this.pending.get(msg.callId);
          if (pendingCall) {
            clearTimeout(pendingCall.timer);
            this.pending.delete(msg.callId);
            pendingCall.resolve({
              ok: Boolean(msg.ok) && !msg.guardBlocked,
              result: msg.result,
              error: msg.guardBlocked ? 'local guard blocked' : msg.error,
            });
          }
          break;
        }
        default:
          break;
      }
    });

    ws.on('close', () => {
      void this.removeClient(conn);
    });
    ws.on('error', () => {
      void this.removeClient(conn);
    });
  }

  private async onHello(
    conn: ClientConn,
    deviceId: string,
    appVersion: string,
    hostname?: string,
    osVersion?: string,
  ): Promise<void> {
    if (!deviceId || typeof deviceId !== 'string') return;
    conn.deviceId = deviceId;
    conn.helloAt = Date.now();
    const res = await this.pool.query<{ id: string }>(
      `INSERT INTO client_devices
         (device_fingerprint, account_id, hostname, os_version, app_version, presence_status, last_heartbeat_at)
       VALUES ($1,$2,$3,$4,$5,'active',NOW())
       ON CONFLICT (device_fingerprint) DO UPDATE SET
         account_id=EXCLUDED.account_id,
         hostname=EXCLUDED.hostname,
         os_version=EXCLUDED.os_version,
         app_version=EXCLUDED.app_version,
         presence_status='active',
         last_heartbeat_at=NOW()
       RETURNING id`,
      [deviceId, conn.accountId, hostname ?? null, osVersion ?? null, appVersion ?? 'unknown'],
    );
    conn.deviceRowId = res.rows[0]?.id ?? null;
    let set = this.clients.get(conn.accountId);
    if (!set) {
      set = new Set();
      this.clients.set(conn.accountId, set);
    }
    set.add(conn);
    this.broadcastDevicePresence();

    if (this.noticeLoader) {
      try {
        const pending = await this.noticeLoader(conn.accountId, conn.departmentId);
        for (const notice of pending) this.send(conn.ws, { t: 'notice', notice });
      } catch (err) {
        this.log.warn({ error: (err as Error).message }, 'failed to load pending notices');
      }
    }
    // Push the effective policy right after hello so the client can hot-reload.
    try {
      const effective = await this.policies.getEffective(conn.departmentId);
      this.send(conn.ws, { t: 'policy_update', effective });
    } catch {
      /* ignore */
    }
  }

  private async removeClient(conn: ClientConn): Promise<void> {
    this.allClients.delete(conn);
    const set = this.clients.get(conn.accountId);
    if (set) {
      set.delete(conn);
      if (set.size === 0) this.clients.delete(conn.accountId);
    }
    if (conn.deviceRowId) {
      try {
        await this.pool.query(
          `UPDATE client_devices SET presence_status='offline' WHERE id=$1`,
          [conn.deviceRowId],
        );
      } catch {
        /* ignore */
      }
    }
    this.broadcastDevicePresence();
  }

  private heartbeat(): void {
    const now = Date.now();
    for (const conn of this.allClients) {
      if (now - conn.lastSeen > OFFLINE_TIMEOUT_MS) {
        conn.ws.terminate();
        continue;
      }
      this.send(conn.ws, { t: 'ping' });
    }
    for (const ws of this.adminConns) this.send(ws, { t: 'device_presence', onlineClients: this.onlineClientCount() });
  }

  private async sweepOffline(): Promise<void> {
    const now = Date.now();
    for (const conn of [...this.allClients]) {
      if (now - conn.lastSeen > OFFLINE_TIMEOUT_MS) {
        conn.ws.terminate();
        await this.removeClient(conn);
      }
    }
  }

  onlineClientCount(): number {
    const now = Date.now();
    const devices = new Set<string>();
    for (const conn of this.allClients) {
      if (conn.deviceId && now - conn.lastSeen <= OFFLINE_TIMEOUT_MS) devices.add(conn.deviceId);
    }
    return devices.size;
  }

  private broadcastDevicePresence(): void {
    const msg: AdminWsEvent = { t: 'device_presence', onlineClients: this.onlineClientCount() };
    for (const ws of this.adminConns) this.send(ws, msg);
  }

  async broadcastPolicyUpdate(): Promise<void> {
    for (const [accountId, conns] of this.clients) {
      void accountId;
      const first = [...conns][0];
      if (!first) continue;
      try {
        const effective: EffectivePolicy = await this.policies.getEffective(first.departmentId);
        for (const conn of conns) this.send(conn.ws, { t: 'policy_update', effective });
      } catch {
        /* ignore */
      }
    }
  }

  pushNotice(notice: BroadcastNotice, accountIds: string[]): void {
    for (const accountId of accountIds) {
      for (const conn of this.clients.get(accountId) ?? []) {
        this.send(conn.ws, { t: 'notice', notice });
      }
    }
  }

  pushNoticeRecall(noticeId: string, accountIds: string[]): void {
    for (const accountId of accountIds) {
      for (const conn of this.clients.get(accountId) ?? []) {
        this.send(conn.ws, { t: 'notice_recall', noticeId });
      }
    }
  }

  sendApprovalDecided(accountId: string, approval: ApprovalDto): void {
    for (const conn of this.clients.get(accountId) ?? []) {
      this.send(conn.ws, { t: 'approval_decided', approval });
    }
  }

  notifyApprovalNew(approvalId: string): void {
    const msg: AdminWsEvent = { t: 'approval_new', approvalId };
    for (const ws of this.adminConns) this.send(ws, msg);
  }

  notifyBugNew(fingerprint: string, severity: 'P0' | 'P1' | 'P2' | 'P3'): void {
    const msg: AdminWsEvent = { t: 'bug_new', fingerprint, severity };
    for (const ws of this.adminConns) this.send(ws, msg);
  }

  async callLocalTool(
    accountId: string,
    taskId: string,
    tool: string,
    args: Record<string, unknown>,
    mandateSignature: string,
    mandateScope: MandateScope,
    timeoutMs: number,
  ): Promise<{ ok: boolean; result?: unknown; error?: string }> {
    const now = Date.now();
    const conns = [...(this.clients.get(accountId) ?? [])].filter(
      (c) => c.helloAt !== null && now - c.lastSeen <= OFFLINE_TIMEOUT_MS && c.ws.readyState === WebSocket.OPEN,
    );
    if (conns.length === 0) {
      throw new Error('desktop client offline');
    }
    const callId = randomUUID();
    const message: ServerToClientWs = {
      t: 'local_tool_call',
      callId,
      taskId,
      tool: tool as LocalToolName,
      args,
      mandateSignature,
      mandateScope,
    };
    const promise = new Promise<{ ok: boolean; result?: unknown; error?: string }>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(callId);
        reject(new Error('local tool call timeout'));
      }, Math.max(100, timeoutMs));
      timer.unref?.();
      this.pending.set(callId, { resolve, timer });
    });
    for (const conn of conns) this.send(conn.ws, message);
    return promise;
  }

  close(): void {
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);
    if (this.sweepTimer) clearInterval(this.sweepTimer);
    for (const call of this.pending.values()) clearTimeout(call.timer);
    this.pending.clear();
    for (const conn of this.allClients) {
      try {
        conn.ws.close();
      } catch {
        /* ignore */
      }
    }
    for (const ws of this.adminConns) {
      try {
        ws.close();
      } catch {
        /* ignore */
      }
    }
    this.clients.clear();
    this.allClients.clear();
    this.adminConns.clear();
    this.wss.close();
  }
}
