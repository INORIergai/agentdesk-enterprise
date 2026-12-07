import { create } from 'zustand';
import type { UserProfile } from '@agentdesk/shared-types';
import { adminApi } from '../lib/api/endpoints';
import { clearSession, getSessionToken, readSessionUser, saveSession } from '../lib/session';

interface AuthState {
  token: string | null;
  user: UserProfile | null;
  loggingIn: boolean;
  login: (email: string, password: string) => Promise<void>;
  logout: () => void;
  refreshProfile: () => Promise<void>;
}

const storedToken = getSessionToken();
const storedUser = readSessionUser();

export const useAuthStore = create<AuthState>((set, get) => ({
  token: storedToken,
  user: storedToken ? storedUser : null,
  loggingIn: false,

  async login(email, password) {
    set({ loggingIn: true });
    try {
      const res = await adminApi.login(email.trim(), password);
      saveSession(res.accessToken, res.user);
      set({ token: res.accessToken, user: res.user, loggingIn: false });
    } catch (err) {
      set({ loggingIn: false });
      throw err;
    }
  },

  logout() {
    clearSession();
    set({ token: null, user: null });
  },

  async refreshProfile() {
    if (!get().token) return;
    const user = await adminApi.me();
    const token = get().token;
    if (token) saveSession(token, user);
    set({ user });
  },
}));

export function useIsAuthenticated(): boolean {
  return useAuthStore((s) => Boolean(s.token && s.user));
}

export function useIsPlatformAdmin(): boolean {
  return useAuthStore((s) => s.user?.role === 'platform_admin');
}
