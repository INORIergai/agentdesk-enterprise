import { EventEmitter } from 'node:events';
import type { StreamEvent } from '@agentdesk/shared-types';

/** In-process fan-out for SSE; persisted replay still comes from session_events. */
export class EventBus {
  private readonly emitter = new EventEmitter();

  constructor() {
    this.emitter.setMaxListeners(0);
  }

  publish(taskId: string, event: StreamEvent): void {
    this.emitter.emit(`task:${taskId}`, event);
  }

  subscribe(taskId: string, listener: (event: StreamEvent) => void): () => void {
    const key = `task:${taskId}`;
    this.emitter.on(key, listener);
    return () => this.emitter.off(key, listener);
  }

  close(): void {
    this.emitter.removeAllListeners();
  }
}
