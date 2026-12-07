/** Playwright/intranet navigation allowlist. Supports exact hosts and `*.corp.local` wildcards. */
import path from 'node:path';

export function normalizeHostname(hostname: string): string {
  return hostname.trim().toLowerCase().replace(/\.$/, '');
}

export function hostMatchesPattern(hostname: string, pattern: string): boolean {
  const host = normalizeHostname(hostname);
  let rule = pattern.trim().toLowerCase();
  if (!rule) return false;
  // Tolerate pasted URLs/ports in the admin policy.
  rule = rule.replace(/^[a-z]+:\/\//, '').split('/')[0].split(':')[0].replace(/\.$/, '');
  if (rule.startsWith('*.')) {
    const suffix = rule.slice(1); // .corp.local
    return host.endsWith(suffix) && host.length > suffix.length;
  }
  return host === rule;
}

export interface DomainDecision {
  allowed: boolean;
  reason?: string;
}

export function checkUrlAgainstAllowlist(rawUrl: string, allowlist: string[]): DomainDecision {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { allowed: false, reason: 'URL 无法解析' };
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { allowed: false, reason: `仅允许 http/https，收到 ${parsed.protocol}` };
  }
  if (parsed.username || parsed.password) {
    return { allowed: false, reason: '禁止 URL 内嵌凭证' };
  }
  if (!allowlist.length) {
    return { allowed: false, reason: '域名白名单为空，默认全部拦截' };
  }
  for (const pattern of allowlist) {
    if (pattern.trim() === '*') continue; // wildcard-all is never honored
    if (hostMatchesPattern(parsed.hostname, pattern)) return { allowed: true };
  }
  return { allowed: false, reason: `域名不在白名单：${parsed.hostname}` };
}

export function isDomainAllowed(rawUrl: string, allowlist: string[]): boolean {
  return checkUrlAgainstAllowlist(rawUrl, allowlist).allowed;
}

/** Playwright page.route guard: abort anything that is not allowlisted. */
export function routeGuardDecision(rawUrl: string, allowlist: string[]): 'continue' | 'abort' {
  return isDomainAllowed(rawUrl, allowlist) ? 'continue' : 'abort';
}

/** Per-task isolated profile directory, with a sanitized task id (no traversal). */
export function browserProfileDir(baseDir: string, taskId: string): string {
  const safe =
    taskId
      .replace(/[^A-Za-z0-9._-]/g, '_')
      .replace(/\.{2,}/g, '_')
      .replace(/^\.+/, '_')
      .slice(0, 80) || 'unknown-task';
  return path.join(baseDir, 'browser_profiles', safe);
}
