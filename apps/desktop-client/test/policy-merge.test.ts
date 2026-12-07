import { describe, expect, it } from 'vitest';
import {
  applyUserPreference,
  isFieldLocked,
  mergePolicies
} from '../src/main/policy/policy-merge';

const company = {
  policy: { 'llm.gatewayUrl': 'https://litellm.corp.local', 'cli.allowShell': false },
  lockedFields: ['llm.gatewayUrl', 'cli.allowShell']
};
const department = {
  policy: { 'llm.gatewayUrl': 'https://dept-litellm.corp.local', 'llm.defaultModel': 'dept/model' }
};
const user = {
  policy: {
    'llm.gatewayUrl': 'https://evil.example',
    'llm.defaultModel': 'user/model',
    'browser.domainAllowlist': ['*.corp.local']
  }
};

describe('managed policy merge', () => {
  it('company locked fields win over department and user', () => {
    const result = mergePolicies({ company, department, user });
    expect(result.policy['llm.gatewayUrl']).toBe('https://litellm.corp.local');
    expect(result.sources['llm.gatewayUrl']).toBe('company');
    expect(result.sources['cli.allowShell']).toBe('company');
  });

  it('department overrides user preferences for unlocked fields', () => {
    const result = mergePolicies({ company, department, user });
    expect(result.policy['llm.defaultModel']).toBe('dept/model');
    expect(result.sources['llm.defaultModel']).toBe('department');
  });

  it('user preference is used when neither company nor department defines the field', () => {
    const result = mergePolicies({ company, department, user });
    expect(result.policy['browser.domainAllowlist']).toEqual(['*.corp.local']);
    expect(result.sources['browser.domainAllowlist']).toBe('user');
  });

  it('company values win even when not locked', () => {
    const result = mergePolicies({
      company: { policy: { 'update.channel': 'beta' } },
      department: { policy: { 'update.channel': 'stable' } },
      user: { policy: { 'update.channel': 'stable' } }
    });
    expect(result.policy['update.channel']).toBe('beta');
    expect(result.sources['update.channel']).toBe('company');
  });

  it('never concatenates arrays across layers', () => {
    const result = mergePolicies({
      company: { policy: { 'browser.domainAllowlist': ['a.corp.local'] } },
      department: { policy: { 'browser.domainAllowlist': ['b.corp.local'] } },
      user: { policy: { 'browser.domainAllowlist': ['c.corp.local'] } }
    });
    expect(result.policy['browser.domainAllowlist']).toEqual(['a.corp.local']);
  });

  it('lists locked fields and marks them locked', () => {
    const result = mergePolicies({ company, department, user });
    expect(result.lockedFields).toEqual(['cli.allowShell', 'llm.gatewayUrl']);
    expect(isFieldLocked(result, 'llm.gatewayUrl')).toBe(true);
    expect(isFieldLocked(result, 'llm.defaultModel')).toBe(false);
  });

  it('refuses to mutate a locked field via a user preference', () => {
    const result = mergePolicies({ company, department, user });
    const attempted = applyUserPreference(result, 'llm.gatewayUrl', 'https://override.example');
    expect(attempted.policy['llm.gatewayUrl']).toBe('https://litellm.corp.local');
    expect(attempted.sources['llm.gatewayUrl']).toBe('company');
  });

  it('allows a user preference on an unlocked field', () => {
    const result = mergePolicies({ company, department, user });
    const attempted = applyUserPreference(result, 'llm.defaultModel', 'local/model');
    expect(attempted.policy['llm.defaultModel']).toBe('local/model');
    expect(attempted.sources['llm.defaultModel']).toBe('user');
  });

  it('defaults version and keeps a supplied version', () => {
    expect(mergePolicies({}).version).toBe(1);
    expect(mergePolicies({ version: 7 }).version).toBe(7);
  });

  it('can lock a field the company did not explicitly set', () => {
    const result = mergePolicies({
      company: { policy: {}, lockedFields: ['cli.allowlist'] },
      user: { policy: { 'cli.allowlist': ['node'] } }
    });
    expect(result.lockedFields).toContain('cli.allowlist');
    expect(isFieldLocked(result, 'cli.allowlist')).toBe(true);
    expect(result.policy['cli.allowlist']).toBeUndefined();
  });
});
