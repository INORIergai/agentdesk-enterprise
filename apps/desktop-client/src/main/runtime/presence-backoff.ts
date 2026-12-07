export type Presence = 'active' | 'idle';

/** Windows powerMonitor.getSystemIdleTime() returns seconds. */
export function classifyPresence(idleSeconds: number, thresholdSeconds = 300): Presence {
  if (!Number.isFinite(idleSeconds) || idleSeconds < 0) return 'active';
  return idleSeconds >= thresholdSeconds ? 'idle' : 'active';
}

export function nextReconnectDelay(
  attempt: number,
  options: { baseMs?: number; maxMs?: number; jitterRatio?: number; random?: () => number } = {}
): number {
  const baseMs = options.baseMs ?? 1000;
  const maxMs = options.maxMs ?? 30_000;
  const jitterRatio = options.jitterRatio ?? 0;
  const random = options.random ?? Math.random;
  const exponential = Math.min(maxMs, baseMs * 2 ** Math.max(0, attempt));
  if (jitterRatio <= 0) return exponential;
  const jitter = exponential * jitterRatio * (random() * 2 - 1);
  return Math.max(0, Math.min(maxMs, Math.round(exponential + jitter)));
}
