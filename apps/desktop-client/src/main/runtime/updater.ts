import { app } from 'electron';
import { autoUpdater, type UpdateInfo } from 'electron-updater';
import type { UpdateStatus } from '../../shared/ipc';
import { IS_MOCK } from '../config';
import { log } from './logger';

export class UpdateManager {
  private status: UpdateStatus = { state: IS_MOCK ? 'mock' : 'idle' };
  private readonly onStatus: (status: UpdateStatus) => void;

  constructor(onStatus: (status: UpdateStatus) => void) {
    this.onStatus = onStatus;
    autoUpdater.autoDownload = true;
    autoUpdater.autoInstallOnAppQuit = true;
    autoUpdater.logger = log;

    autoUpdater.on('checking-for-update', () => this.set({ state: 'checking' }));
    autoUpdater.on('update-available', (info: UpdateInfo) => {
      this.set({ state: 'available', version: info.version, forced: false });
    });
    autoUpdater.on('update-not-available', () => this.set({ state: 'not-available' }));
    autoUpdater.on('download-progress', (progress) =>
      this.set({ state: 'downloading', progress: Math.round(progress.percent) })
    );
    autoUpdater.on('update-downloaded', (info: UpdateInfo) =>
      this.set({ state: 'downloaded', version: info.version })
    );
    autoUpdater.on('error', (error: Error) => {
      log.warn('updater error:', error.message);
      this.set({ state: 'error', message: error.message });
    });
  }

  getStatus(): UpdateStatus {
    return this.status;
  }

  private set(status: UpdateStatus): void {
    this.status = status;
    this.onStatus(status);
  }

  /** Generic provider URL comes from managed config (defaults to <control-plane>/api/ota/). */
  configure(updateUrl: string, channel: 'stable' | 'beta' = 'stable'): void {
    if (IS_MOCK) return;
    try {
      autoUpdater.setFeedURL({ provider: 'generic', url: updateUrl });
      autoUpdater.channel = channel === 'beta' ? 'beta' : 'latest';
    } catch (error) {
      log.warn('updater configure failed:', (error as Error).message);
    }
  }

  async check(): Promise<UpdateStatus> {
    if (IS_MOCK) return this.status;
    if (!app.isPackaged) {
      this.set({ state: 'disabled', message: '开发模式不检查更新' });
      return this.status;
    }
    try {
      this.set({ state: 'checking' });
      await autoUpdater.checkForUpdates();
    } catch (error) {
      this.set({ state: 'error', message: (error as Error).message });
    }
    return this.status;
  }

  async install(): Promise<void> {
    if (IS_MOCK) return;
    // 下载未完成时 quitAndInstall 会抛 “No update filepath provided”，此处直接忽略。
    if (this.status.state !== 'downloaded') {
      log.warn(`install ignored: update not downloaded (state=${this.status.state})`);
      return;
    }
    autoUpdater.quitAndInstall(false, true);
  }
}
