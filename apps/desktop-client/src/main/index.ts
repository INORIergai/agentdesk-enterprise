import './ws-env';
import { app, BrowserWindow, Menu, Notification, Tray, nativeImage, net, protocol, session, shell } from 'electron';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import type { BroadcastNotice } from '@agentdesk/shared-types';
import {
  IS_MOCK,
  MOCK_FOLDERS,
  MOCK_NOTICES,
  getControlPlaneUrl,
  getDeviceId,
  getUpdateUrl
} from './config';
import { AuthManager } from './auth/auth-manager';
import { FolderStore } from './workspace/folder-store';
import { LocalMcpHost } from './local-mcp/host';
import { PolicyService } from './policy/policy-service';
import { UpdateManager } from './runtime/updater';
import { NoticeService } from './runtime/notices';
import { BugReporter } from './runtime/bugs';
import { PresenceMonitor } from './runtime/presence';
import { WsClient } from './runtime/ws-client';
import { configureLogger, log } from './runtime/logger';
import {
  broadcastApproval,
  broadcastAuth,
  broadcastLocalToolLog,
  broadcastNotice,
  broadcastNoticeRecall,
  broadcastPolicy,
  broadcastUpdater,
  registerIpc,
  type IpcContext
} from './ipc';
import { resolveInsideAnyRoot } from './security/path-sandbox';

const PROTOCOL = 'agentdesk';
const APP_SCHEME = 'app';
const isDev = !app.isPackaged && Boolean(process.env.ELECTRON_RENDERER_URL);

// 打包后通过自定义 app:// 安全协议加载渲染层（而非 file://）：
// 使 CSP 的 'self' 能正确匹配脚本源、ESM module 正常加载，规避 file:// 白屏。
protocol.registerSchemesAsPrivileged([
  { scheme: APP_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } }
]);

function registerAppProtocol(): void {
  const rendererRoot = path.resolve(__dirname, '../renderer');
  protocol.handle(APP_SCHEME, (request) => {
    let pathname = decodeURIComponent(new URL(request.url).pathname);
    if (!pathname || pathname === '/') pathname = '/index.html';
    const filePath = path.resolve(rendererRoot, `.${pathname}`);
    if (filePath !== rendererRoot && !filePath.startsWith(rendererRoot + path.sep)) {
      return new Response('Not found', { status: 404 });
    }
    return net.fetch(pathToFileURL(filePath).toString());
  });
}

let mainWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let ws: WsClient | null = null;
let quitting = false;

if (process.env.AGENTDESK_DEBUG_PORT) {
  app.commandLine.appendSwitch('remote-debugging-port', process.env.AGENTDESK_DEBUG_PORT);
}
if (process.env.AGENTDESK_USER_DATA) {
  app.setPath('userData', process.env.AGENTDESK_USER_DATA);
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
}

if (process.defaultApp) {
  if (process.argv.length >= 2) {
    app.setAsDefaultProtocolClient(PROTOCOL, process.execPath, [path.resolve(process.argv[1])]);
  }
} else {
  app.setAsDefaultProtocolClient(PROTOCOL);
}

configureLogger();

const auth = new AuthManager();
const policy = new PolicyService();
let folders!: FolderStore;
let host!: LocalMcpHost;
let notices!: NoticeService;
let updater!: UpdateManager;
const bugs = new BugReporter(true);
let presence: PresenceMonitor | null = null;
let ctx!: IpcContext;

function iconPath(): string {
  return path.join(app.getAppPath(), 'resources', 'icon.png');
}

function buildCsp(): string {
  // 控制面地址由用户在登录页填写（可能是任意内网 http/https 主机与端口），
  // 因此 connect-src 不能只放行 localhost；脚本源仍严格限制为 'self'。
  const connect = ["'self'", 'http:', 'https:', 'ws:', 'wss:'];
  if (isDev) connect.push('ws://localhost:*', 'http://localhost:*');
  return [
    "default-src 'self'",
    `script-src 'self'${isDev ? " 'unsafe-inline' 'unsafe-eval'" : ''}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    `connect-src ${connect.join(' ')}`,
    "worker-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'none'",
    "frame-ancestors 'none'"
  ].join('; ');
}

function createWindow(): BrowserWindow {
  const window = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1100,
    minHeight: 700,
    show: false,
    frame: false,
    backgroundColor: '#F3F5F9',
    title: 'Bluejay Enterprise',
    icon: nativeImage.createFromPath(iconPath()),
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
      spellcheck: false,
      devTools: isDev || process.env.AGENTDESK_DEBUG_PORT !== undefined
    }
  });

  window.once('ready-to-show', () => window.show());
  window.on('close', (event) => {
    if (!quitting && tray) {
      event.preventDefault();
      window.hide();
    }
  });

  // Deny every popup and navigation away from the app shell.
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\//i.test(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  window.webContents.on('will-navigate', (event, url) => {
    const allowed = isDev
      ? url.startsWith(process.env.ELECTRON_RENDERER_URL as string)
      : url.startsWith(`${APP_SCHEME}://`);
    if (!allowed) event.preventDefault();
  });
  window.webContents.on('render-process-gone', (_event, details) => {
    void bugs.capture(new Error(`Renderer gone: ${details.reason}`), 'renderer');
  });
  window.webContents.on('console-message', (_event, level, message) => {
    if (level >= 3) {
      bugs.addBreadcrumb('renderer-error', message.slice(0, 300));
      // 渲染层错误（含 CSP 拦截、fetch 失败）同步写入 main.log，便于现场取证。
      log.warn('renderer console:', message.slice(0, 500));
    }
  });
  window.webContents.on('did-fail-load', (_event, code, description, url) => {
    log.warn(`renderer load failed (${code}): ${description} ${url}`);
  });

  if (isDev) {
    void window.loadURL(process.env.ELECTRON_RENDERER_URL as string);
  } else {
    void window.loadURL(`${APP_SCHEME}://agentdesk/index.html`);
  }
  return window;
}

function showWindow(): void {
  if (!mainWindow || mainWindow.isDestroyed()) {
    mainWindow = createWindow();
    return;
  }
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

function createTray(): void {
  const image = nativeImage.createFromPath(iconPath()).resize({ width: 16, height: 16 });
  tray = new Tray(image);
  tray.setToolTip('Bluejay Enterprise');
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: '打开 Bluejay', click: () => showWindow() },
      { type: 'separator' },
      {
        label: '退出',
        click: () => {
          quitting = true;
          app.quit();
        }
      }
    ])
  );
  tray.on('double-click', () => showWindow());
}

function showSystemNotification(title: string, body: string): void {
  if (!Notification.isSupported()) return;
  const notification = new Notification({ title, body, silent: false });
  notification.on('click', () => showWindow());
  notification.show();
}

function handleNotice(notice: BroadcastNotice): void {
  notices.add(notice);
  broadcastNotice(ctx, notice);
  if (notice.displayType === 'tray') {
    showSystemNotification(notice.title, notice.content);
  }
}

function startRealtime(): void {
  presence?.start();
  if (IS_MOCK) return;
  const token = auth.getAccessToken();
  if (!token) return;
  ws?.stop();
  ws = new WsClient({
    baseUrl: getControlPlaneUrl(),
    token,
    hello: {
      deviceId: getDeviceId(),
      appVersion: app.getVersion(),
      hostname: os.hostname(),
      osVersion: `${os.type()} ${os.release()}`
    },
    handlers: {
      onPolicyUpdate: (effective) => {
        policy.applyFromServer(effective);
        broadcastPolicy(ctx);
        bugs.addBreadcrumb('policy', `policy_update v${effective.version}`);
      },
      onNotice: handleNotice,
      onNoticeRecall: (id) => {
        notices.recall(id);
        broadcastNoticeRecall(ctx, id);
      },
      onUpdateAvailable: (version, force) => {
        broadcastUpdater(ctx, { state: 'available', version, forced: force });
        void updater.check();
      },
      onApprovalDecided: (approval) => {
        broadcastApproval(ctx, approval);
        showSystemNotification('审批状态已更新', `${approval.actionName}：${approval.status}`);
      },
      onLocalToolCall: (call) => host.execute(call),
      onConnectionChange: (connected) => bugs.addBreadcrumb('ws', connected ? 'connected' : 'disconnected'),
      onAuthExpired: () => {
        stopRealtime();
        auth.logout();
        broadcastAuth(ctx);
        showSystemNotification('登录已失效', '会话已过期，请重新登录');
      }
    }
  });
  ws.start();
}

function stopRealtime(): void {
  ws?.stop();
  ws = null;
}

async function openLocalFile(filePath: string): Promise<void> {
  // Only open files that live inside an authorized folder; never arbitrary paths.
  const resolved = resolveInsideAnyRoot(folders.list(), filePath, 'read');
  const error = await shell.openPath(resolved.resolvedPath);
  if (error) throw new Error(error);
}

async function bootstrap(): Promise<void> {
  folders = new FolderStore();
  if (IS_MOCK) MOCK_FOLDERS.forEach((folder) => folders.add(folder));

  notices = new NoticeService(IS_MOCK ? (MOCK_NOTICES as BroadcastNotice[]) : []);
  host = new LocalMcpHost({
    getRoots: () => folders.list(),
    onLog: (entry) => {
      bugs.addBreadcrumb('local-tool', `${entry.tool} ${entry.ok ? 'ok' : 'blocked'}`);
      broadcastLocalToolLog(ctx, entry);
    }
  });
  updater = new UpdateManager((status) => broadcastUpdater(ctx, status));
  presence = new PresenceMonitor({ onHeartbeat: (value) => ws?.sendHeartbeat(value) });

  ctx = {
    getWindow: () => mainWindow,
    auth,
    folders,
    host,
    policy,
    updater,
    notices,
    bugs,
    appInfo: {
      version: app.getVersion(),
      platform: process.platform,
      arch: process.arch,
      mock: IS_MOCK,
      controlPlaneUrl: getControlPlaneUrl(),
      userDataPath: app.getPath('userData'),
      logPath: app.getPath('logs'),
      deviceId: getDeviceId()
    },
    notify: (payload) => showSystemNotification(payload.title, payload.body),
    startRealtime,
    stopRealtime,
    openLocalFile
  };
  registerIpc(ctx);

  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    callback({
      responseHeaders: {
        ...details.responseHeaders,
        'Content-Security-Policy': [buildCsp()]
      }
    });
  });
  session.defaultSession.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));

  bugs.installGlobalHandlers();
  updater.configure(getUpdateUrl());

  registerAppProtocol();

  mainWindow = createWindow();
  try {
    createTray();
  } catch (error) {
    log.warn('tray unavailable:', (error as Error).message);
  }

  if (app.isPackaged && !IS_MOCK) {
    setTimeout(() => void updater.check(), 15_000);
    setInterval(() => void updater.check(), 4 * 60 * 60 * 1000);
  }

  if (IS_MOCK) {
    // Mock mode feeds a tray notice shortly after sign-in so all three display types can be reviewed.
    setTimeout(() => {
      const tray = MOCK_NOTICES.find((n) => n.displayType === 'tray');
      if (tray) showSystemNotification(tray.title, tray.content);
    }, 4000);
  }
}

app.on('second-instance', (_event, argv) => {
  showWindow();
  const url = argv.find((arg) => arg.startsWith(`${PROTOCOL}://`));
  if (url) {
    void auth.handleProtocolUrl(url).then(() => broadcastAuth(ctx));
  }
});

app.on('open-url', (event, url) => {
  event.preventDefault();
  void auth.handleProtocolUrl(url).then(() => broadcastAuth(ctx));
});

app.on('before-quit', () => {
  quitting = true;
  stopRealtime();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin' && quitting) app.quit();
});

if (gotLock) {
  void app.whenReady().then(async () => {
    app.setAppUserModelId('com.agentdesk.enterprise.desktop');
    try {
      await bootstrap();
      log.info(`Bluejay started (mock=${IS_MOCK}, version=${app.getVersion()})`);
    } catch (error) {
      log.error('bootstrap failed', error);
      void bugs.capture(error, 'main');
    }
  });
  app.on('activate', () => showWindow());
}
