import { create } from 'zustand';
import type { BroadcastNotice, EffectivePolicy, UserProfile } from '@agentdesk/shared-types';
import type { AppInfo, AuthState } from '../../shared/ipc';

type Theme = 'light' | 'dark';

interface AppStore {
  info: AppInfo | null;
  auth: AuthState;
  theme: Theme;
  policy: EffectivePolicy | null;
  notices: BroadcastNotice[];
  dismissedNotices: string[];
  modalNoticeId: string | null;
  setInfo: (info: AppInfo) => void;
  setAuth: (auth: AuthState) => void;
  setTheme: (theme: Theme) => void;
  setPolicy: (policy: EffectivePolicy) => void;
  addNotice: (notice: BroadcastNotice) => void;
  removeNotice: (id: string) => void;
  dismiss: (id: string) => void;
  openModal: (id: string | null) => void;
}

export const useAppStore = create<AppStore>((set) => ({
  info: null,
  auth: { authenticated: false, user: null, mock: false },
  // 默认深色：高对比、低眩光，长时间阅读不刺眼；浅色主题保留为可切换选项。
  theme: 'dark',
  policy: null,
  notices: [],
  dismissedNotices: [],
  modalNoticeId: null,
  setInfo: (info) => set({ info }),
  setAuth: (auth) => set({ auth }),
  setTheme: (theme) => set({ theme }),
  setPolicy: (policy) => set({ policy }),
  addNotice: (notice) =>
    set((s) =>
      s.notices.some((n) => n.id === notice.id) ? s : { notices: [notice, ...s.notices] },
    ),
  removeNotice: (id) => set((s) => ({ notices: s.notices.filter((n) => n.id !== id) })),
  dismiss: (id) => set((s) => ({ dismissedNotices: [...s.dismissedNotices, id] })),
  openModal: (id) => set({ modalNoticeId: id }),
}));

export function applyTheme(theme: Theme): void {
  document.documentElement.dataset.theme = theme;
}

export type { UserProfile };
