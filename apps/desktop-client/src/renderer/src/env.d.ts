/// <reference types="vite/client" />
import type { AgentDesktopAPI } from '../../shared/ipc';

declare global {
  interface Window {
    agentAPI: AgentDesktopAPI;
  }
}

export {};
