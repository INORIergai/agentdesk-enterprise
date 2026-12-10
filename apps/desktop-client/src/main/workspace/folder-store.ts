import { app, dialog, type BrowserWindow } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import type { CheckPathResult, WorkspaceEntry } from '../../shared/ipc';
import { isPathInside, resolveRealPath } from '../security/path-sandbox';

const MAX_LIST_ENTRIES = 200;
const MAX_TEXT_BYTES = 2 * 1024 * 1024;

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

  /** 「资料空间」只列授权目录内的内容，且只读取一层，避免渲染层任意遍历磁盘。 */
  listFolder(folder: string): WorkspaceEntry[] {
    if (!this.check(folder).authorized) throw new Error('目录未授权');
    if (!fs.existsSync(folder)) throw new Error('目录不存在或已被移动');
    const resolved = resolveRealPath(folder);
    const root = this.folders.find((item) => isPathInside(resolveRealPath(item), resolved))
      ?? [...this.sessionFolders].find((item) => isPathInside(resolveRealPath(item), resolved));
    if (!root) throw new Error('目录未授权');
    const entries = fs.readdirSync(resolved, { withFileTypes: true });
    return entries
      .filter((entry) => !entry.isSymbolicLink() && !entry.name.startsWith('.'))
      .map((entry) => {
        const target = path.join(resolved, entry.name);
        let size = 0;
        try {
          size = entry.isFile() ? fs.statSync(target).size : 0;
        } catch {
          size = 0;
        }
        return { name: entry.name, path: target, isDir: entry.isDirectory(), size };
      })
      .sort((a, b) => (a.isDir === b.isDir ? a.name.localeCompare(b.name) : a.isDir ? -1 : 1))
      .slice(0, MAX_LIST_ENTRIES);
  }

  /** 读取授权目录内的文本文件；超过 2MB 或非 UTF-8 文本时由调用方降级为仅路径引用。 */
  readTextFile(target: string): string {
    if (!this.check(target).authorized) throw new Error('文件未授权');
    if (!fs.existsSync(target)) throw new Error('文件不存在或已被移动');
    const resolved = resolveRealPath(target);
    const stat = fs.statSync(resolved);
    if (!stat.isFile()) throw new Error('不是文件');
    if (stat.size > MAX_TEXT_BYTES) throw new Error('文件超过 2MB，仅按路径引用');
    return fs.readFileSync(resolved, 'utf8');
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
