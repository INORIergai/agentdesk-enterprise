import { describe, expect, it } from 'vitest';
import type { ManagedPolicyRecord, PolicyPayload } from '@agentdesk/shared-types';
import {
  buildScopeDraft,
  companyLockedFields,
  isDirty,
  isFieldDisabled,
  isLocked,
  isValidDomainPattern,
  mergeEffectivePolicy,
  POLICY_DEFAULTS,
  toggleLock,
  validatePolicy,
  withCompanyLocks,
} from '../policy';

const basePolicy: PolicyPayload = {
  ...POLICY_DEFAULTS,
  'llm.gatewayUrl': 'https://litellm.corp.internal/v1',
};

const company: ManagedPolicyRecord = {
  id: 'c1',
  version: 24,
  scopeType: 'company',
  departmentId: null,
  policy: { ...basePolicy, 'cli.allowShell': false, 'update.channel': 'stable' },
  lockedFields: ['cli.allowShell', 'llm.gatewayUrl'],
  isPublished: true,
  publishedAt: '2026-12-01T00:00:00.000Z',
};

const department: ManagedPolicyRecord = {
  id: 'd1',
  version: 7,
  scopeType: 'department',
  departmentId: 'dept-digital',
  policy: {
    'cli.allowShell': true,
    'llm.gatewayUrl': 'https://evil.example.com/v1',
    'update.channel': 'beta',
    'cli.allowlist': ['git', 'python'],
  },
  lockedFields: ['cli.allowlist'],
  isPublished: true,
  publishedAt: '2026-12-02T00:00:00.000Z',
};

describe('托管策略锁定逻辑', () => {
  it('切换强制锁定字段', () => {
    expect(toggleLock(['a'], 'b')).toEqual(['a', 'b']);
    expect(toggleLock(['a', 'b'], 'a')).toEqual(['b']);
    expect(isLocked(['a'], 'a')).toBe(true);
    expect(isLocked(['a'], 'b')).toBe(false);
  });

  it('公司锁定优先于部门覆盖（三层优先级）', () => {
    const merged = mergeEffectivePolicy(company, department);
    expect(merged.policy['cli.allowShell']).toBe(false);
    expect(merged.policy['llm.gatewayUrl']).toBe('https://litellm.corp.internal/v1');
    expect(merged.sources['cli.allowShell']).toBe('company');
    expect(merged.sources['llm.gatewayUrl']).toBe('company');
    // 未被公司锁定的字段采用部门值
    expect(merged.policy['update.channel']).toBe('beta');
    expect(merged.sources['update.channel']).toBe('department');
    expect(merged.lockedFields).toEqual(['cli.allowShell', 'llm.gatewayUrl', 'cli.allowlist']);
  });

  it('部门层级下，公司锁定字段在 UI 中禁用且强制取公司值', () => {
    const raw = buildScopeDraft([company, department], 'department', 'dept-digital');
    expect(raw.policy['cli.allowShell']).toBe(true);

    const locked = withCompanyLocks([company, department], raw);
    expect(locked.policy['cli.allowShell']).toBe(false);
    expect(locked.policy['update.channel']).toBe('beta');
    // 部门自身的锁定保留，但移除与公司重复的字段
    expect(locked.lockedFields).toEqual(['cli.allowlist']);

    const companyLocks = companyLockedFields([company, department]);
    expect(isFieldDisabled('department', 'cli.allowShell', companyLocks)).toBe(true);
    expect(isFieldDisabled('company', 'cli.allowShell', companyLocks)).toBe(false);
    expect(isFieldDisabled('department', 'update.channel', companyLocks)).toBe(false);
  });

  it('选择最高版本作为当前草稿，并检测未下发变更', () => {
    const draft = buildScopeDraft([company, department], 'company', null);
    expect(draft.version).toBe(24);
    expect(
      isDirty({ ...draft.policy, 'update.channel': 'beta' }, draft.policy, draft.lockedFields, draft.lockedFields),
    ).toBe(true);
    expect(isDirty(draft.policy, draft.policy, draft.lockedFields, draft.lockedFields)).toBe(false);
  });

  it('校验网关地址、域名白名单与命令白名单', () => {
    const invalid = validatePolicy({
      ...POLICY_DEFAULTS,
      'llm.gatewayUrl': 'ftp://x',
      'browser.domainAllowlist': ['https://bad.example.com/path'],
      'cli.allowlist': ['git; rm -rf /'],
    });
    expect(invalid['llm.gatewayUrl']).toContain('http');
    expect(invalid['browser.domainAllowlist']).toContain('域名格式不合法');
    expect(invalid['cli.allowlist']).toContain('禁止管道');

    expect(validatePolicy(POLICY_DEFAULTS)).toEqual({});
  });

  it('域名模式接受内网通配与 IP，拒绝裸星号与 URL', () => {
    expect(isValidDomainPattern('*.corp.local')).toBe(true);
    expect(isValidDomainPattern('sfdx-intranet.corp.local:8443')).toBe(true);
    expect(isValidDomainPattern('10.20.4.18')).toBe(true);
    expect(isValidDomainPattern('*')).toBe(false);
    expect(isValidDomainPattern('https://dify.corp.local')).toBe(false);
    expect(isValidDomainPattern('999.1.1.1')).toBe(false);
  });
});
