import { app, dialog, type BrowserWindow } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import type { CheckPathResult } from '../../shared/ipc';
import { isPathInside, resolveRealPath } from '../security/path-sandbox';

export class FolderStore {
  private filePath: string;
  private folders: string[] = [];
  private sessionFolders = new Set<string>();

  constructor() {
    this.filePath = path.join(app.getPath('userData'), 'authorized-folders.json');
    try {
      const parsed = JSON.parse(fs.readFileSync(this.filePath, 'utf8')) as { folders?: string[] };
      this.folders = Array.isArray(parsed.folders) ? parsed.folders.filter((item) => typeof item === 'string') : [];
    } catch {
      this.folders = [];
    }
  }

  list(): string[] {
    return [...this.folders, ...this.sessionFolders].filter((item, index, all) => {
      const key = item.toLowerCase();
      return all.findIndex((other) => other.toLowerCase() === key) === index;
    });
  }

  private persist(): void {
    try {
      fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
      fs.writeFileSync(this.filePath, JSON.stringify({ folders: this.folders }, null, 2), 'utf8');
    } catch {
      // best effort
    }
  }

  async selectFolder(window: BrowserWindow | null): Promise<string | null> {
    const result = window
      ? await dialog.showOpenDialog(window, {
          title: '选择要授权给 AI 员工的工作目录（只读，写入仅限 _agent_output/）',
          properties: ['openDirectory']
        })
      : await dialog.showOpenDialog({ properties: ['openDirectory'] });
    if (result.canceled || !result.filePaths[0]) return null;
    const selected = result.filePaths[0];
    this.add(selected);
    return selected;
  }

  add(folder: string): void {
    if (!this.folders.some((item) => item.toLowerCase() === folder.toLowerCase())) {
      this.folders.push(folder);
      this.persist();
    }
  }

  revoke(folder: string): void {
    this.folders = this.folders.filter((item) => item.toLowerCase() !== folder.toLowerCase());
    this.sessionFolders.delete(folder);
    this.persist();
  }

  check(target: string): CheckPathResult {
    const resolvedTarget = resolveRealPath(target);
    for (const folder of this.folders) {
      const root = resolveRealPath(folder);
      if (isPathInside(root, resolvedTarget)) {
        return {
          authorized: true,
          inOutput: isPathInside(path.join(root, '_agent_output'), resolvedTarget),
          singleAuthorized: false
        };
      }
    }
    for (const folder of this.sessionFolders) {
      const root = resolveRealPath(folder);
      if (isPathInside(root, resolvedTarget)) {
        return {
          authorized: true,
          inOutput: isPathInside(path.join(root, '_agent_output'), resolvedTarget),
          singleAuthorized: true
        };
      }
    }
    return { authorized: false, inOutput: false, singleAuthorized: false };
  }

  /** One-shot authorization for a dropped file outside every authorized root. */
  async requestSingle(window: BrowserWindow | null, target: string): Promise<boolean> {
    if (!target) return false;
    const parent = path.dirname(path.resolve(target));
    const result = window
      ? await dialog.showMessageBox(window, {
          type: 'warning',
          title: '文件不在授权目录内',
          message: '该文件位于未授权的本地目录。',
          detail: `是否仅为本次任务授权读取/写入父目录？\n\n${parent}\n\n写操作仍只允许落在该目录的 _agent_output/ 子目录。`,
          buttons: ['仅本次授权', '取消'],
          defaultId: 1,
          cancelId: 1,
          noLink: true
        })
      : await dialog.showMessageBox({
          type: 'warning',
          message: '是否仅本次授权该目录？',
          detail: parent,
          buttons: ['仅本次授权', '取消'],
          defaultId: 1,
          cancelId: 1
        });
    if (result.response !== 0) return false;
    this.sessionFolders.add(parent);
    return true;
  }
}
