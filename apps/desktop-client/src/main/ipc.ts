import { ipcMain, shell, type BrowserWindow } from 'electron';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { AppInfo, DesktopNotificationPayload } from '../shared/ipc';
import { IPC } from '../shared/ipc';
import { inspectUpload } from '../shared/sensitivity';
import { IS_MOCK } from './config';
import { assertWithinRoot, outputPathFor } from './security/path-sandbox';
import type { AuthManager } from './auth/auth-manager';
import type { FolderStore } from './workspace/folder-store';
import type { LocalMcpHost } from './local-mcp/host';
import type { PolicyService } from './policy/policy-service';
import type { UpdateManager } from './runtime/updater';
import type { NoticeService } from './runtime/notices';
import type { BugReporter } from './runtime/bugs';
import { getUpdateUrl, writeClientConfig } from './config';

export interface IpcContext {
  getWindow: () => BrowserWindow | null;
  auth: AuthManager;
  folders: FolderStore;
  host: LocalMcpHost;
  policy: PolicyService;
  updater: UpdateManager;
  notices: NoticeService;
  bugs: BugReporter;
  appInfo: AppInfo;
  notify: (payload: DesktopNotificationPayload) => void;
  startRealtime: () => void;
  stopRealtime: () => void;
  openLocalFile: (filePath: string) => Promise<void>;
}

let registered = false;

function send(ctx: IpcContext, channel: string, payload: unknown): void {
  const window = ctx.getWindow();
  if (window && !window.isDestroyed()) window.webContents.send(channel, payload);
}

export function broadcastPolicy(ctx: IpcContext): void {
  send(ctx, IPC.policyUpdate, ctx.policy.get());
}

export function broadcastNotice(ctx: IpcContext, notice: unknown): void {
  send(ctx, IPC.noticeNew, notice);
}

export function broadcastNoticeRecall(ctx: IpcContext, noticeId: string): void {
  send(ctx, IPC.noticeRecall, noticeId);
}

export function broadcastAuth(ctx: IpcContext): void {
  send(ctx, IPC.authChanged, ctx.auth.getState());
}

export function broadcastLocalToolLog(ctx: IpcContext, log: unknown): void {
  send(ctx, IPC.localMcpLog, log);
}

export function broadcastUpdater(ctx: IpcContext, status: unknown): void {
  send(ctx, IPC.updaterAvailable, status);
}

export function broadcastApproval(ctx: IpcContext, approval: unknown): void {
  send(ctx, IPC.approvalDecided, approval);
}

export function registerIpc(ctx: IpcContext): void {
  if (registered) return;
  registered = true;

  ipcMain.handle(IPC.authLoginPassword, async (_event, email: string, password: string) => {
    const state = await ctx.auth.loginPassword(email, password);
    ctx.bugs.addBreadcrumb('auth', 'password login');
    if (state.authenticated) {
      await ctx.policy.refresh(() => ctx.auth.getAccessToken());
      ctx.updater.configure(getUpdateUrl(), (ctx.policy.get().policy['update.channel'] as 'stable' | 'beta') ?? 'stable');
      ctx.startRealtime();
    }
    broadcastAuth(ctx);
    broadcastPolicy(ctx);
    return state;
  });

  ipcMain.handle(IPC.authLoginSSO, async () => {
    const state = await ctx.auth.loginSSO();
    if (state.authenticated) {
      await ctx.policy.refresh(() => ctx.auth.getAccessToken());
      ctx.startRealtime();
    }
    broadcastAuth(ctx);
    return state;
  });

  ipcMain.handle(IPC.authLogout, async () => {
    ctx.stopRealtime();
    ctx.auth.logout();
    broadcastAuth(ctx);
  });

  ipcMain.handle(IPC.authToken, () => ctx.auth.getAccessToken());
  ipcMain.handle(IPC.authUser, () => ctx.auth.getUser());

  ipcMain.handle(IPC.authRestore, async () => {
    const state = await ctx.auth.restore();
    if (state.authenticated) {
      await ctx.policy.refresh(() => ctx.auth.getAccessToken());
      ctx.startRealtime();
    }
    return state;
  });

  ipcMain.handle(IPC.workspaceSelectFolder, async () => ctx.folders.selectFolder(ctx.getWindow()));
  ipcMain.handle(IPC.workspaceFolders, () => ctx.folders.list());
  ipcMain.handle(IPC.workspaceRevokeFolder, (_event, folder: string) => {
    ctx.folders.revoke(folder);
  });
  ipcMain.handle(IPC.workspaceCheckPath, (_event, filePath: string) => ctx.folders.check(filePath));
  ipcMain.handle(IPC.workspaceListFolder, (_event, folder: string) => ctx.folders.listFolder(folder));
  ipcMain.handle(IPC.workspaceReadText, (_event, filePath: string) => ctx.folders.readTextFile(filePath));
  // 上传前密级安检：只记录命中类型与数量，不写原始敏感值。
  ipcMain.handle(IPC.workspaceInspectUpload, (_event, input: { name?: string; text?: string }) => {
    const result = inspectUpload({
      name: typeof input?.name === 'string' ? input.name : '',
      text: typeof input?.text === 'string' ? input.text.slice(0, 2_000_000) : undefined
    });
    ctx.bugs.addBreadcrumb(
      'sensitivity',
      result.level === 'block' ? 'upload blocked' : result.level === 'warn' ? 'upload warned' : 'upload inspected'
    );
    return result;
  });
  ipcMain.handle(IPC.workspaceSingleAuth, async (_event, filePath: string) => {
    const allowed = await ctx.folders.requestSingle(ctx.getWindow(), filePath);
    if (allowed) ctx.bugs.addBreadcrumb('workspace', 'single-path authorization granted');
    return allowed;
  });
  ipcMain.handle(IPC.workspaceExportArtifact, async (_event, folder: string, fileName: string, content: string) => {
    const safeName = path.basename(fileName);
    if (IS_MOCK) return path.join(folder, '_agent_output', safeName);
    if (!ctx.folders.check(folder).authorized) throw new Error('目标目录未授权');
    const target = outputPathFor(folder, safeName);
    const resolved = assertWithinRoot(folder, target, 'write');
    await fs.mkdir(path.dirname(resolved.resolvedPath), { recursive: true });
    await fs.writeFile(resolved.resolvedPath, String(content ?? ''), 'utf8');
    ctx.bugs.addBreadcrumb('workspace', 'artifact exported to _agent_output');
    return resolved.resolvedPath;
  });

  ipcMain.handle(IPC.localMcpHealth, () => ctx.host.getHealth());
  ipcMain.handle(IPC.localMcpAbort, (_event, taskId: string) => ctx.host.abortTask(taskId));

  ipcMain.handle(IPC.systemNotify, (_event, payload: DesktopNotificationPayload) => ctx.notify(payload));
  ipcMain.handle(IPC.systemOpenFile, async (_event, filePath: string) => ctx.openLocalFile(filePath));
  ipcMain.on(IPC.systemMinimize, () => ctx.getWindow()?.minimize());
  ipcMain.on(IPC.systemMaximize, () => {
    const window = ctx.getWindow();
    if (!window) return;
    if (window.isMaximized()) window.unmaximize();
    else window.maximize();
  });
  ipcMain.on(IPC.systemClose, () => ctx.getWindow()?.close());

  ipcMain.handle(IPC.policyGet, () => ctx.policy.get());
  ipcMain.handle(IPC.noticePending, () => ctx.notices.listPending());
  ipcMain.handle(IPC.noticeMarkRead, (_event, id: string) => ctx.notices.markRead(id));

  ipcMain.handle(IPC.updaterCheck, () => ctx.updater.check());
  ipcMain.handle(IPC.updaterInstall, () => ctx.updater.install());
  ipcMain.handle(IPC.updaterStatus, () => ctx.updater.getStatus());

  ipcMain.handle(IPC.appInfo, () => ctx.appInfo);
  ipcMain.handle(IPC.appSetControlPlane, (_event, rawUrl: string) => {
    let normalized: string;
    try {
      const url = new URL(String(rawUrl).trim());
      if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error('protocol');
      normalized = url.toString().replace(/\/+$/, '');
    } catch {
      throw new Error('控制面地址无效，需以 http:// 或 https:// 开头');
    }
    writeClientConfig({ controlPlaneUrl: normalized });
    ctx.appInfo.controlPlaneUrl = normalized;
    try {
      ctx.updater.configure(getUpdateUrl(), (ctx.policy.get().policy['update.channel'] as 'stable' | 'beta') ?? 'stable');
    } catch {
      /* updater may be disabled in mock */
    }
    return ctx.appInfo;
  });
  ipcMain.handle('shell:open-external', async (_event, url: string) => {
    if (/^https:\/\//i.test(url)) await shell.openExternal(url);
  });
}
