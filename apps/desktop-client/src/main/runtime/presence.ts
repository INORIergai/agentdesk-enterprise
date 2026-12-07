import { app } from 'electron';
import type { Presence } from './presence-backoff';

export interface PresenceMonitorOptions {
  getIdleSeconds?: () => number;
  intervalMs?: number;
  thresholdSeconds?: number;
  onHeartbeat: (presence: Presence) => void;
}

/** Samples Windows powerMonitor idle time and emits an active/idle heartbeat every 30s. */
export class PresenceMonitor {
  private timer: NodeJS.Timeout | null = null;
  private readonly getIdleSeconds: () => number;
  private readonly intervalMs: number;
  private readonly thresholdSeconds: number;
  private readonly onHeartbeat: (presence: Presence) => void;
  private last: Presence = 'active';

  constructor(options: PresenceMonitorOptions) {
    const { powerMonitor } = require('electron') as typeof import('electron');
    this.getIdleSeconds = options.getIdleSeconds ?? (() => powerMonitor.getSystemIdleTime());
    this.intervalMs = options.intervalMs ?? 30_000;
    this.thresholdSeconds = options.thresholdSeconds ?? 300;
    this.onHeartbeat = options.onHeartbeat;
  }

  start(): void {
    if (this.timer) return;
    this.tick();
    this.timer = setInterval(() => this.tick(), this.intervalMs);
    app.on('before-quit', () => this.stop());
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  current(): Presence {
    return this.last;
  }

  private tick(): void {
    try {
      const idle = this.getIdleSeconds();
      this.last = idle >= this.thresholdSeconds ? 'idle' : 'active';
      this.onHeartbeat(this.last);
    } catch {
      this.last = 'active';
      this.onHeartbeat('active');
    }
  }
}
