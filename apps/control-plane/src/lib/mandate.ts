import { createHmac, timingSafeEqual } from 'node:crypto';
import type { MandateScope } from '@agentdesk/shared-types';

/** Deterministic JSON stringification with sorted object keys. */
export function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  const parts = keys.map((k) => `${JSON.stringify(k)}:${stableStringify(obj[k])}`);
  return `{${parts.join(',')}}`;
}

export function signMandate(scope: MandateScope, secret: string): string {
  return createHmac('sha256', secret).update(stableStringify(scope)).digest('hex');
}

export function verifyMandateSignature(
  scope: MandateScope,
  signature: string,
  secret: string,
): boolean {
  const expected = signMandate(scope, secret);
  const a = Buffer.from(expected, 'hex');
  const b = Buffer.from(signature, 'hex');
  if (a.length !== b.length || a.length === 0) return false;
  return timingSafeEqual(a, b);
}

export function mandateIsActive(scope: MandateScope, now = Date.now()): boolean {
  const expires = Date.parse(scope.expiresAt);
  return Number.isFinite(expires) && expires > now;
}
