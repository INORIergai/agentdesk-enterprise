import type {
  BroadcastNotice,
  EffectivePolicy,
  UserProfile
} from '@agentdesk/shared-types';
import type { UploadInspection } from './sensitivity';

export type Unsubscribe = () => void;

export interface AppInfo {
  version: string;
  platform: string;
  arch: string;
  mock: boolean;
  controlPlaneUrl: string;
  userDataPath: string;
  logPath: string;
  deviceId: string;
}

export interface AuthState {
  authenticated: boolean;
  user: UserProfile | null;
  mock: boolean;
}

export type LocalToolHealth = 'ready' | 'running' | 'error' | 'not-installed' | 'disabled';

export interface LocalHealth {
  filesystem: LocalToolHealth;
  playwright: LocalToolHealth;
  cli: LocalToolHealth;
}

export interface LocalToolLog {
  id: string;
  taskId: string;
  tool: string;
  ok: boolean;
  guardBlocked?: boolean;
  message: string;
  at: string;
}

export interface CheckPathResult {
  authorized: boolean;
  inOutput: boolean;
  singleAuthorized: boolean;
}

/** 授权目录内的一条文件 / 子目录记录（「资料空间」列表用，只返回一层）。 */
export interface WorkspaceEntry {
  name: string;
  path: string;
  isDir: boolean;
  size: number;
}

export type UpdateState =
  | 'idle'
  | 'checking'
  | 'available'
  | 'not-available'
  | 'downloading'
  | 'downloaded'
  | 'error'
  | 'disabled'
  | 'mock';

export interface UpdateStatus {
  state: UpdateState;
  version?: string;
  progress?: number;
  message?: string;
  forced?: boolean;
}

export interface DesktopNotificationPayload {
  title: string;
  body: string;
  taskId: string;
}

/**
 * The complete surface exposed on `window.agentAPI`. The preload bridges these to
 * a fixed IPC allowlist; `ipcRenderer`, `fs` and `child_process` are never exposed.
 */
export interface AgentDesktopAPI {
  auth: {
    loginPassword: (email: string, password: string) => Promise<AuthState>;
    loginSSO: () => Promise<AuthState>;
    logout: () => Promise<void>;
    getAccessToken: () => Promise<string>;
    getUser: () => Promise<UserProfile | null>;
    restore: () => Promise<AuthState>;
    onAuthChanged: (cb: (state: AuthState) => void) => Unsubscribe;
  };
  workspace: {
    selectFolder: () => Promise<string | null>;
    getAuthorizedFolders: () => Promise<string[]>;
    revokeFolder: (folderPath: string) => Promise<void>;
    checkPath: (filePath: string) => Promise<CheckPathResult>;
    requestSingleAuthorization: (filePath: string) => Promise<boolean>;
    exportArtifact: (folder: string, fileName: string, content: string) => Promise<string>;
    /** 列出已授权目录一层内容（「从资料空间添加文件」） */
    listFolder: (folder: string) => Promise<WorkspaceEntry[]>;
    /** 读取已授权目录内文本文件（≤ 2MB，仅用于附件正文） */
    readTextFile: (filePath: string) => Promise<string>;
    /** 上传前密级安检：主进程执行，命中密级标记或身份证号时阻止添加附件 */
    inspectUpload: (input: { name: string; text?: string }) => Promise<UploadInspection>;
    getPathForFile: (file: File) => string;
  };
  localMcp: {
    getHealthStatus: () => Promise<LocalHealth>;
    onToolExecutionLog: (cb: (log: LocalToolLog) => void) => Unsubscribe;
    abortTask: (taskId: string) => Promise<void>;
  };
  system: {
    showDesktopNotification: (payload: DesktopNotificationPayload) => void;
    openLocalFile: (filePath: string) => Promise<void>;
    minimize: () => void;
    maximize: () => void;
    close: () => void;
    platform: string;
  };
  policy: {
    getEffective: () => Promise<EffectivePolicy>;
    onPolicyUpdate: (cb: (policy: EffectivePolicy) => void) => Unsubscribe;
  };
  notice: {
    getPending: () => Promise<BroadcastNotice[]>;
    markRead: (id: string) => Promise<void>;
    onNotice: (cb: (notice: BroadcastNotice) => void) => Unsubscribe;
    onNoticeRecall: (cb: (noticeId: string) => void) => Unsubscribe;
  };
  updater: {
    check: () => Promise<UpdateStatus>;
    install: () => Promise<void>;
    getStatus: () => Promise<UpdateStatus>;
    onUpdateAvailable: (cb: (status: UpdateStatus) => void) => Unsubscribe;
  };
  app: {
    getInfo: () => Promise<AppInfo>;
    /** Persist a new control-plane base URL (e.g. the内网 gateway) and return refreshed info. */
    setControlPlane: (url: string) => Promise<AppInfo>;
  };
}

export const IPC = {
  authLoginPassword: 'auth:login-password',
  authLoginSSO: 'auth:login-sso',
  authLogout: 'auth:logout',
  authToken: 'auth:token',
  authUser: 'auth:user',
  authRestore: 'auth:restore',
  authChanged: 'auth:changed',
  workspaceSelectFolder: 'workspace:select-folder',
  workspaceFolders: 'workspace:folders',
  workspaceRevokeFolder: 'workspace:revoke-folder',
  workspaceCheckPath: 'workspace:check-path',
  workspaceSingleAuth: 'workspace:single-auth',
  workspaceExportArtifact: 'workspace:export-artifact',
  workspaceListFolder: 'workspace:list-folder',
  workspaceReadText: 'workspace:read-text',
  workspaceInspectUpload: 'workspace:inspect-upload',
  localMcpHealth: 'local-mcp:health',
  localMcpAbort: 'local-mcp:abort',
  localMcpLog: 'local-mcp:log',
  systemNotify: 'system:notify',
  systemOpenFile: 'system:open-file',
  systemMinimize: 'system:minimize',
  systemMaximize: 'system:maximize',
  systemClose: 'system:close',
  policyGet: 'policy:get',
  policyUpdate: 'policy:update',
  noticePending: 'notice:pending',
  noticeMarkRead: 'notice:mark-read',
  noticeNew: 'notice:new',
  noticeRecall: 'notice:recall',
  updaterCheck: 'updater:check',
  updaterInstall: 'updater:install',
  updaterStatus: 'updater:status',
  updaterAvailable: 'updater:available',
  appInfo: 'app:info',
  appSetControlPlane: 'app:set-control-plane',
  approvalDecided: 'approval:decided',
  presenceUpdate: 'presence:update'
} as const;
