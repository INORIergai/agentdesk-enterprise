import { app, safeStorage } from 'electron';
import fs from 'node:fs';
import path from 'node:path';

interface StoredToken {
  accessToken: string;
  savedAt: string;
  userId?: string;
}

/**
 * Access/refresh tokens are encrypted with Windows DPAPI through Electron safeStorage.
 * There is deliberately no plaintext fallback: if encryption is unavailable we refuse to persist.
 */
export class TokenStore {
  private readonly filePath: string;
  private memory: StoredToken | null = null;
  private readonly memoryOnly: boolean;

  constructor(memoryOnly = false) {
    this.filePath = path.join(app.getPath('userData'), 'credentials.bin');
    this.memoryOnly = memoryOnly;
  }

  save(token: StoredToken): void {
    this.memory = token;
    if (this.memoryOnly) return;
    if (!safeStorage.isEncryptionAvailable()) {
      throw new Error('safeStorage 不可用，拒绝以明文保存登录凭证');
    }
    const encrypted = safeStorage.encryptString(JSON.stringify(token));
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
    fs.writeFileSync(this.filePath, encrypted, { mode: 0o600 });
  }

  load(): StoredToken | null {
    if (this.memoryOnly) return this.memory;
    if (this.memory) return this.memory;
    try {
      if (!fs.existsSync(this.filePath)) return null;
      if (!safeStorage.isEncryptionAvailable()) return null;
      const decrypted = safeStorage.decryptString(fs.readFileSync(this.filePath));
      const parsed = JSON.parse(decrypted) as StoredToken;
      this.memory = parsed;
      return parsed;
    } catch {
      return null;
    }
  }

  clear(): void {
    this.memory = null;
    if (this.memoryOnly) return;
    try {
      fs.rmSync(this.filePath, { force: true });
    } catch {
      // best effort
    }
  }
}
