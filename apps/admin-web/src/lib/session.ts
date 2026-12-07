import type { UserProfile } from '@agentdesk/shared-types';

/**
 * 管理端凭证仅保存在 sessionStorage：关闭标签页即失效。
 * 严禁写入 localStorage / Cookie / 任何持久化配置文件。
 */
const TOKEN_KEY = 'agentdesk.admin.token';
const USER_KEY = 'agentdesk.admin.user';

export function getSessionToken(): string | null {
  try {
    return sessionStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

export function saveSession(token: string, user: UserProfile): void {
  try {
    sessionStorage.setItem(TOKEN_KEY, token);
    sessionStorage.setItem(USER_KEY, JSON.stringify(user));
  } catch {
    /* 隐私模式下忽略 */
  }
}

export function readSessionUser(): UserProfile | null {
  try {
    const raw = sessionStorage.getItem(USER_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as UserProfile;
    if (!parsed || typeof parsed.id !== 'string') return null;
    return parsed;
  } catch {
    return null;
  }
}

export function clearSession(): void {
  try {
    sessionStorage.removeItem(TOKEN_KEY);
    sessionStorage.removeItem(USER_KEY);
  } catch {
    /* ignore */
  }
}
