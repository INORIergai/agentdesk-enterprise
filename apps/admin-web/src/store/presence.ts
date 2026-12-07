import { create } from 'zustand';

export type PresenceSource = 'ws' | 'mock' | 'idle';

interface PresenceState {
  onlineClients: number | null;
  connected: boolean;
  source: PresenceSource;
  setPresence: (onlineClients: number | null, connected: boolean, source: PresenceSource) => void;
}

export const usePresenceStore = create<PresenceState>((set) => ({
  onlineClients: null,
  connected: false,
  source: 'idle',
  setPresence(onlineClients, connected, source) {
    set({ onlineClients, connected, source });
  },
}));
