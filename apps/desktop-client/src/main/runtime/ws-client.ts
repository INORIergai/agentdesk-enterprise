import WebSocket from 'ws';
import type {
  ApprovalDto,
  BroadcastNotice,
  EffectivePolicy,
  ServerToClientWs
} from '@agentdesk/shared-types';
import type { LocalToolResult } from '../local-mcp/host';
import type { Presence } from './presence-backoff';
import { nextReconnectDelay } from './presence-backoff';
import { log } from './logger';

export interface WsClientHandlers {
  onPolicyUpdate: (policy: EffectivePolicy) => void;
  onNotice: (notice: BroadcastNotice) => void;
  onNoticeRecall: (noticeId: string) => void;
  onUpdateAvailable: (version: string, force: boolean) => void;
  onApprovalDecided: (approval: ApprovalDto) => void;
  onLocalToolCall: (call: Extract<ServerToClientWs, { t: 'local_tool_call' }>) => Promise<LocalToolResult>;
  onConnectionChange: (connected: boolean) => void;
}

export interface WsClientOptions {
  baseUrl: string;
  token: string;
  hello: { deviceId: string; appVersion: string; hostname?: string; osVersion?: string };
  handlers: WsClientHandlers;
}

export class WsClient {
  private socket: WebSocket | null = null;
  private stopped = true;
  private attempt = 0;
  private reconnectTimer: NodeJS.Timeout | null = null;
  private readonly options: WsClientOptions;
  private lastPresence: Presence = 'active';

  constructor(options: WsClientOptions) {
    this.options = options;
  }

  start(): void {
    if (!this.stopped) return;
    this.stopped = false;
    this.connect();
  }

  stop(): void {
    this.stopped = true;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
    this.socket?.removeAllListeners();
    this.socket?.close();
    this.socket = null;
  }

  isConnected(): boolean {
    return this.socket?.readyState === WebSocket.OPEN;
  }

  sendHeartbeat(presence: Presence): void {
    this.lastPresence = presence;
    this.send({ t: 'heartbeat', presence });
  }

  private wsUrl(): string {
    const base = this.options.baseUrl.replace(/\/+$/, '').replace(/^http/, 'ws');
    return `${base}/ws/client?token=${encodeURIComponent(this.options.token)}`;
  }

  private connect(): void {
    try {
      const socket = new WebSocket(this.wsUrl(), { handshakeTimeout: 15_000 });
      this.socket = socket;
      socket.on('open', () => {
        this.attempt = 0;
        this.options.handlers.onConnectionChange(true);
        this.send({
          t: 'hello',
          deviceId: this.options.hello.deviceId,
          appVersion: this.options.hello.appVersion,
          hostname: this.options.hello.hostname,
          osVersion: this.options.hello.osVersion
        });
        this.send({ t: 'heartbeat', presence: this.lastPresence });
      });
      socket.on('message', (raw) => void this.handleMessage(raw.toString()));
      socket.on('close', () => {
        this.options.handlers.onConnectionChange(false);
        this.scheduleReconnect();
      });
      socket.on('error', (error) => {
        log.warn('ws error:', error.message);
        this.options.handlers.onConnectionChange(false);
      });
    } catch (error) {
      log.warn('ws connect failed:', (error as Error).message);
      this.scheduleReconnect();
    }
  }

  private scheduleReconnect(): void {
    if (this.stopped || this.reconnectTimer) return;
    const delay = nextReconnectDelay(this.attempt++, { jitterRatio: 0.2 });
    log.info(`ws reconnect in ${delay}ms (attempt ${this.attempt})`);
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (!this.stopped) this.connect();
    }, delay);
  }

  private send(message: unknown): void {
    if (this.socket?.readyState === WebSocket.OPEN) {
      this.socket.send(JSON.stringify(message));
    }
  }

  private async handleMessage(raw: string): Promise<void> {
    let message: ServerToClientWs;
    try {
      message = JSON.parse(raw) as ServerToClientWs;
    } catch {
      log.warn('ws received non-JSON frame');
      return;
    }
    switch (message.t) {
      case 'policy_update':
        this.options.handlers.onPolicyUpdate(message.effective);
        this.send({ t: 'policy_ack', version: message.effective.version });
        break;
      case 'notice':
        this.options.handlers.onNotice(message.notice);
        break;
      case 'notice_recall':
        this.options.handlers.onNoticeRecall(message.noticeId);
        break;
      case 'update_available':
        this.options.handlers.onUpdateAvailable(message.version, message.force);
        break;
      case 'approval_decided':
        this.options.handlers.onApprovalDecided(message.approval);
        break;
      case 'local_tool_call': {
        const result = await this.options.handlers.onLocalToolCall(message);
        this.send({
          t: 'local_tool_result',
          callId: message.callId,
          ok: result.ok,
          result: result.result,
          error: result.error,
          guardBlocked: result.guardBlocked
        });
        break;
      }
      case 'ping':
        this.send({ t: 'pong' });
        break;
      default:
        break;
    }
  }
}
