import { createHash } from 'node:crypto';
import path from 'node:path';

export function rolloutBucket(deviceId: string): number {
  const hash = createHash('sha256').update(deviceId).digest('hex');
  return Number(BigInt(`0x${hash}`) % 100n);
}

export interface RolloutInput {
  deviceId: string | null | undefined;
  departmentId?: string | null;
  rolloutPercentage: number;
  rolloutDeptIds: string[];
}

/** sha256(deviceId) % 100 < rolloutPercentage AND department whitelist. */
export function isEligibleForRollout(input: RolloutInput): boolean {
  const deptWhitelist = input.rolloutDeptIds ?? [];
  if (deptWhitelist.length > 0) {
    if (!input.departmentId || !deptWhitelist.includes(input.departmentId)) return false;
  }
  const pct = Math.max(0, Math.min(100, input.rolloutPercentage));
  if (pct === 0) return false;
  if (pct === 100) return true;
  if (!input.deviceId) return false;
  return rolloutBucket(input.deviceId) < pct;
}

/** Numeric semver comparison for x.y.z (pre-release tags ignored). */
export function compareVersions(a: string, b: string): number {
  const pa = a.split('-')[0]!.split('.').map((n) => Number(n) || 0);
  const pb = b.split('-')[0]!.split('.').map((n) => Number(n) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i += 1) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return d > 0 ? 1 : -1;
  }
  return 0;
}

export function sanitizeFileName(name: string): string | null {
  if (!name || name.includes('\0')) return null;
  if (name !== path.basename(name)) return null;
  if (name === '.' || name === '..' || name.includes('/') || name.includes('\\')) return null;
  if (!/^[A-Za-z0-9._-]+$/.test(name)) return null;
  return name;
}

export function isPathInside(root: string, candidate: string): boolean {
  const resolvedRoot = path.resolve(root);
  const resolved = path.resolve(candidate);
  const rel = path.relative(resolvedRoot, resolved);
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
}
