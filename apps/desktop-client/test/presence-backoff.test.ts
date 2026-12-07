import { describe, expect, it } from 'vitest';
import { classifyPresence, nextReconnectDelay } from '../src/main/runtime/presence-backoff';

describe('presence classification', () => {
  it('marks less than 5 minutes idle as active', () => {
    expect(classifyPresence(0)).toBe('active');
    expect(classifyPresence(299)).toBe('active');
  });

  it('marks 5+ minutes idle as idle', () => {
    expect(classifyPresence(300)).toBe('idle');
    expect(classifyPresence(900)).toBe('idle');
  });

  it('treats invalid idle readings as active', () => {
    expect(classifyPresence(Number.NaN)).toBe('active');
    expect(classifyPresence(-1)).toBe('active');
  });
});

describe('websocket reconnect backoff', () => {
  it('backs off exponentially from 1s', () => {
    expect([0, 1, 2, 3, 4].map((n) => nextReconnectDelay(n))).toEqual([1000, 2000, 4000, 8000, 16000]);
  });

  it('caps at 30s', () => {
    expect(nextReconnectDelay(10)).toBe(30000);
  });

  it('applies bounded jitter without exceeding the cap', () => {
    const delay = nextReconnectDelay(5, { jitterRatio: 0.2, random: () => 1 });
    expect(delay).toBe(30000);
    const low = nextReconnectDelay(2, { jitterRatio: 0.2, random: () => 0 });
    expect(low).toBeGreaterThanOrEqual(3200);
  });
});
