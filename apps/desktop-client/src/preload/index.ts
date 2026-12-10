import { contextBridge, ipcRenderer, webUtils } from 'electron';
import type { BroadcastNotice, EffectivePolicy, UserProfile } from '@agentdesk/shared-types';
import type { UploadInspection } from '../shared/sensitivity';
import type {
  AgentDesktopAPI,
  AppInfo,
  AuthState,
  CheckPathResult,
  DesktopNotificationPayload,
  LocalHealth,
  LocalToolLog,
  UpdateStatus,
  WorkspaceEntry
} from '../shared/ipc';
import { IPC } from '../shared/ipc';

function subscribe<T>(channel: string, callback: (payload: T) => void): () => void {
  const listener = (_event: Electron.IpcRendererEvent, payload: T) => callback(payload);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

/**
 * Strict allowlist bridge. The renderer can never reach ipcRenderer, fs, child_process,
 * or arbitrary channel names.
 */
const api: AgentDesktopAPI = {
  auth: {
    loginPassword: (email: string, password: string) =>
      ipcRenderer.invoke(IPC.authLoginPassword, email, password) as Promise<AuthState>,
    loginSSO: () => ipcRenderer.invoke(IPC.authLoginSSO) as Promise<AuthState>,
    logout: () => ipcRenderer.invoke(IPC.authLogout) as Promise<void>,
    getAccessToken: () => ipcRenderer.invoke(IPC.authToken) as Promise<string>,
    getUser: () => ipcRenderer.invoke(IPC.authUser) as Promise<UserProfile | null>,
    restore: () => ipcRenderer.invoke(IPC.authRestore) as Promise<AuthState>,
    onAuthChanged: (cb) => subscribe<AuthState>(IPC.authChanged, cb)
  },
  workspace: {
    selectFolder: () => ipcRenderer.invoke(IPC.workspaceSelectFolder) as Promise<string | null>,
    getAuthorizedFolders: () => ipcRenderer.invoke(IPC.workspaceFolders) as Promise<string[]>,
    revokeFolder: (folderPath: string) => ipcRenderer.invoke(IPC.workspaceRevokeFolder, folderPath) as Promise<void>,
    checkPath: (filePath: string) => ipcRenderer.invoke(IPC.workspaceCheckPath, filePath) as Promise<CheckPathResult>,
    requestSingleAuthorization: (filePath: string) =>
      ipcRenderer.invoke(IPC.workspaceSingleAuth, filePath) as Promise<boolean>,
    exportArtifact: (folder: string, fileName: string, content: string) =>
      ipcRenderer.invoke(IPC.workspaceExportArtifact, folder, fileName, content) as Promise<string>,
    listFolder: (folder: string) =>
      ipcRenderer.invoke(IPC.workspaceListFolder, folder) as Promise<WorkspaceEntry[]>,
    readTextFile: (filePath: string) =>
      ipcRenderer.invoke(IPC.workspaceReadText, filePath) as Promise<string>,
    inspectUpload: (input: { name: string; text?: string }) =>
      ipcRenderer.invoke(IPC.workspaceInspectUpload, input) as Promise<UploadInspection>,
    getPathForFile: (file: File) => {
      try {
        return webUtils.getPathForFile(file);
      } catch {
        return '';
      }
    }
  },
  localMcp: {
    getHealthStatus: () => ipcRenderer.invoke(IPC.localMcpHealth) as Promise<LocalHealth>,
    onToolExecutionLog: (cb) => subscribe<LocalToolLog>(IPC.localMcpLog, cb),
    abortTask: (taskId: string) => ipcRenderer.invoke(IPC.localMcpAbort, taskId) as Promise<void>
  },
  system: {
    showDesktopNotification: (payload: DesktopNotificationPayload) => {
      void ipcRenderer.invoke(IPC.systemNotify, payload);
    },
    openLocalFile: (filePath: string) => ipcRenderer.invoke(IPC.systemOpenFile, filePath) as Promise<void>,
    minimize: () => ipcRenderer.send(IPC.systemMinimize),
    maximize: () => ipcRenderer.send(IPC.systemMaximize),
    close: () => ipcRenderer.send(IPC.systemClose),
    platform: process.platform
  },
  policy: {
    getEffective: () => ipcRenderer.invoke(IPC.policyGet) as Promise<EffectivePolicy>,
    onPolicyUpdate: (cb) => subscribe<EffectivePolicy>(IPC.policyUpdate, cb)
  },
  notice: {
    getPending: () => ipcRenderer.invoke(IPC.noticePending) as Promise<BroadcastNotice[]>,
    markRead: (id: string) => ipcRenderer.invoke(IPC.noticeMarkRead, id) as Promise<void>,
    onNotice: (cb) => subscribe<BroadcastNotice>(IPC.noticeNew, cb),
    onNoticeRecall: (cb) => subscribe<string>(IPC.noticeRecall, cb)
  },
  updater: {
    check: () => ipcRenderer.invoke(IPC.updaterCheck) as Promise<UpdateStatus>,
    install: () => ipcRenderer.invoke(IPC.updaterInstall) as Promise<void>,
    getStatus: () => ipcRenderer.invoke(IPC.updaterStatus) as Promise<UpdateStatus>,
    onUpdateAvailable: (cb) => subscribe<UpdateStatus>(IPC.updaterAvailable, cb)
  },
  app: {
    getInfo: () => ipcRenderer.invoke(IPC.appInfo) as Promise<AppInfo>,
    setControlPlane: (url: string) => ipcRenderer.invoke(IPC.appSetControlPlane, url) as Promise<AppInfo>
  }
};

contextBridge.exposeInMainWorld('agentAPI', api);
