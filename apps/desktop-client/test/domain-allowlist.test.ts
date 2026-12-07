import { describe, expect, it } from 'vitest';
import {
  browserProfileDir,
  checkUrlAgainstAllowlist,
  hostMatchesPattern,
  isDomainAllowed,
  routeGuardDecision
} from '../src/main/security/domain-allowlist';

const allow = ['*.corp.local', 'erp.corp.local', '10.20.30.40'];

describe('Playwright domain allowlist', () => {
  it('allows an exact host', () => {
    expect(isDomainAllowed('https://erp.corp.local/approval/1', allow)).toBe(true);
  });

  it('allows wildcard subdomains', () => {
    expect(isDomainAllowed('https://dify.corp.local/mcp/sse', allow)).toBe(true);
    expect(isDomainAllowed('https://a.b.corp.local/x', allow)).toBe(true);
  });

  it('does not let the wildcard match the apex domain', () => {
    expect(hostMatchesPattern('corp.local', '*.corp.local')).toBe(false);
  });

  it('blocks external domains', () => {
    const decision = checkUrlAgainstAllowlist('https://example.com', allow);
    expect(decision.allowed).toBe(false);
    expect(decision.reason).toContain('不在白名单');
  });

  it('blocks lookalike suffixes and path tricks', () => {
    expect(isDomainAllowed('https://corp.local.evil.com/x', allow)).toBe(false);
    expect(isDomainAllowed('https://evil.com/corp.local', allow)).toBe(false);
  });

  it('blocks non-http protocols', () => {
    expect(isDomainAllowed('file:///C:/secret.txt', allow)).toBe(false);
    expect(isDomainAllowed('javascript:alert(1)', allow)).toBe(false);
    expect(isDomainAllowed('data:text/html,hi', allow)).toBe(false);
  });

  it('blocks URL-embedded credentials', () => {
    expect(isDomainAllowed('https://user:hunter2@erp.corp.local/', allow)).toBe(false);
  });

  it('ignores ports and normalizes uppercase hosts', () => {
    expect(isDomainAllowed('https://ERP.CORP.LOCAL:8443/x', allow)).toBe(true);
  });

  it('allows listed IP addresses but not arbitrary IPs', () => {
    expect(isDomainAllowed('http://10.20.30.40:8080/x', allow)).toBe(true);
    expect(isDomainAllowed('http://10.20.30.41/x', allow)).toBe(false);
  });

  it('fails closed for an empty allowlist and ignores a bare * wildcard', () => {
    expect(isDomainAllowed('https://erp.corp.local', [])).toBe(false);
    expect(isDomainAllowed('https://anything.example', ['*'])).toBe(false);
  });

  it('returns continue/abort decisions for page.route', () => {
    expect(routeGuardDecision('https://erp.corp.local/a', allow)).toBe('continue');
    expect(routeGuardDecision('https://example.com', allow)).toBe('abort');
  });

  it('builds an isolated profile dir with a sanitized task id', () => {
    const base = 'C:\\Users\\alice\\AppData\\Roaming\\AgentDesk';
    const dir = browserProfileDir(base, '../../evil/task');
    expect(dir.toLowerCase()).toContain('browser_profiles');
    expect(dir).not.toContain('..');
    expect(dir.endsWith('task')).toBe(true);
  });
});
