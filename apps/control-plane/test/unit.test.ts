import { describe, expect, it } from 'vitest';
import { mergePolicies } from '../src/lib/policy.js';
import { checkBudget, checkHighRisk, checkLoop, checkToolAllowed } from '../src/lib/guard.js';
import { computeFingerprint } from '../src/lib/fingerprint.js';
import {
  compareVersions,
  isEligibleForRollout,
  isPathInside,
  rolloutBucket,
  sanitizeFileName,
} from '../src/lib/rollout.js';
import { checkRoi } from '../src/lib/roi.js';
import { redactBreadcrumbs, redactText } from '../src/lib/redact.js';
import { mandateIsActive, signMandate, verifyMandateSignature } from '../src/lib/mandate.js';
import type { MandateScope } from '@agentdesk/shared-types';

describe('托管策略三层合并', () => {
  it('公司 locked 字段不可被部门或用户覆盖', () => {
    const eff = mergePolicies({
      company: { version: 5, policy: { 'cli.allowShell': false, 'llm.defaultModel': 'a' }, lockedFields: ['cli.allowShell'] },
      department: { version: 3, policy: { 'cli.allowShell': true, 'llm.defaultModel': 'b' }, lockedFields: [] },
      userPrefs: { 'cli.allowShell': true, 'update.channel': 'beta' },
    });
    expect(eff.policy['cli.allowShell']).toBe(false);
    expect(eff.sources['cli.allowShell']).toBe('company');
    expect(eff.policy['llm.defaultModel']).toBe('a');
    expect(eff.policy['update.channel']).toBe('beta');
    expect(eff.lockedFields).toContain('cli.allowShell');
    expect(eff.version).toBe(5);
  });

  it('部门默认覆盖用户偏好但不覆盖公司字段', () => {
    const eff = mergePolicies({
      company: { version: 1, policy: { 'llm.defaultModel': 'company-model' }, lockedFields: [] },
      department: { version: 2, policy: { 'llm.defaultModel': 'dept-model', 'update.channel': 'stable' }, lockedFields: ['update.channel'] },
      userPrefs: { 'update.channel': 'beta', 'llm.defaultModel': 'user-model' },
    });
    expect(eff.policy['llm.defaultModel']).toBe('company-model');
    expect(eff.policy['update.channel']).toBe('stable');
    expect(eff.sources['update.channel']).toBe('department');
    expect(eff.lockedFields).toEqual(['update.channel']);
  });

  it('无任何层级时返回空策略 version 0', () => {
    const eff = mergePolicies({});
    expect(eff.version).toBe(0);
    expect(eff.policy).toEqual({});
    expect(eff.lockedFields).toEqual([]);
  });
});

describe('Guard 守卫', () => {
  it('循环与预算上限', () => {
    expect(checkLoop(8, 8).allowed).toBe(true);
    expect(checkLoop(9, 8).allowed).toBe(false);
    expect(checkBudget(2.99, 3).allowed).toBe(true);
    expect(checkBudget(3.01, 3).allowed).toBe(false);
  });

  it('deny 黑名单优先于 allow 白名单', () => {
    const allow = ['mcp:local-filesystem:readonly', 'mcp:local-cli:shell'];
    const deny = ['mcp:local-cli:shell'];
    expect(checkToolAllowed('mcp:local-filesystem:readonly', allow, deny).allowed).toBe(true);
    expect(checkToolAllowed('mcp:local-cli:shell', allow, deny).allowed).toBe(false);
    expect(checkToolAllowed('mcp:unknown', allow, deny).allowed).toBe(false);
  });

  it('高风险动作与 write_policy=none 需要审批', () => {
    expect(checkHighRisk('回写', ['回写'], 'workspace_output_only').requireApproval).toBe(true);
    expect(checkHighRisk('普通', [], 'none').requireApproval).toBe(true);
    expect(checkHighRisk('普通', [], 'approved_write').requireApproval).toBe(false);
  });
});

describe('脱敏', () => {
  it('剥离 token/cookie/邮箱/手机号/身份证/Windows 用户路径', () => {
    const input = [
      'Authorization: Bearer abcdef1234567890',
      'Cookie: session=supersecretvalue; theme=dark',
      '联系 zhangsan@corp.com 手机 13800138000',
      '身份证 11010519491231002X',
      '路径 C:\\Users\\alice\\project\\a.docx',
    ].join('\n');
    const { text, applied } = redactText(input);
    expect(text).not.toContain('abcdef1234567890');
    expect(text).not.toContain('supersecretvalue');
    expect(text).not.toContain('zhangsan@corp.com');
    expect(text).not.toContain('13800138000');
    expect(text).not.toContain('11010519491231002X');
    expect(text).not.toContain('alice');
    expect(text).toContain('[REDACTED');
    expect(applied.length).toBeGreaterThanOrEqual(5);
  });

  it('breadcrumbs 逐条脱敏', () => {
    const { items } = redactBreadcrumbs([
      { ts: 't1', type: 'net', message: 'password=TopSecret123' },
      { ts: 't2', type: 'ui', message: 'normal click' },
    ]);
    expect(items[0]!.message).not.toContain('TopSecret123');
    expect(items[1]!.message).toBe('normal click');
  });
});

describe('错误指纹', () => {
  it('动态数字与路径被归一化，不同错误码指纹不同', () => {
    const a = computeFingerprint('E1', 'Error\n at f (C:\\Users\\a\\x.js:10:5)\n at g (C:\\Users\\a\\y.js:22:1)');
    const b = computeFingerprint('E1', 'Error\n at f (C:\\Users\\b\\x.js:99:8)\n at g (C:\\Users\\b\\y.js:11:4)');
    const c = computeFingerprint('E2', 'Error\n at f (C:\\Users\\a\\x.js:10:5)');
    expect(a).toBe(b);
    expect(a).not.toBe(c);
    expect(a).toHaveLength(64);
  });
});

describe('OTA 灰度与路径安全', () => {
  it('bucket 稳定且在 0..99', () => {
    const b = rolloutBucket('device-123');
    expect(b).toBeGreaterThanOrEqual(0);
    expect(b).toBeLessThan(100);
    expect(rolloutBucket('device-123')).toBe(b);
  });

  it('百分比与部门白名单', () => {
    expect(isEligibleForRollout({ deviceId: 'd', rolloutPercentage: 0, rolloutDeptIds: [] })).toBe(false);
    expect(isEligibleForRollout({ deviceId: 'd', rolloutPercentage: 100, rolloutDeptIds: [] })).toBe(true);
    expect(
      isEligibleForRollout({ deviceId: 'd', departmentId: 'dept-x', rolloutPercentage: 100, rolloutDeptIds: ['dept-y'] }),
    ).toBe(false);
    expect(
      isEligibleForRollout({ deviceId: 'd', departmentId: 'dept-y', rolloutPercentage: 100, rolloutDeptIds: ['dept-y'] }),
    ).toBe(true);
  });

  it('文件名与路径穿越防护', () => {
    expect(sanitizeFileName('AgentDesk-Setup-1.0.0.exe')).toBe('AgentDesk-Setup-1.0.0.exe');
    expect(sanitizeFileName('../etc/passwd')).toBeNull();
    expect(sanitizeFileName('..\\win.ini')).toBeNull();
    expect(sanitizeFileName('a/b.exe')).toBeNull();
    expect(isPathInside('/srv/ota', '/srv/ota/x.exe')).toBe(true);
    expect(isPathInside('/srv/ota', '/srv/ota/../secret')).toBe(false);
  });

  it('版本比较', () => {
    expect(compareVersions('1.2.0', '1.10.0')).toBe(-1);
    expect(compareVersions('2.0.0', '2.0.0')).toBe(0);
    expect(compareVersions('1.0.1', '1.0.0')).toBe(1);
  });
});

describe('ROI 确定性校验', () => {
  it('合理测算通过', () => {
    const r = checkRoi('本项目投资 500 万元，预计年收益 900 万元。');
    expect(r.investmentWan).toBe(500);
    expect(r.annualBenefitWan).toBe(900);
    expect(r.roiPercent).toBe(80);
    expect(r.passed).toBe(true);
  });

  it('缺少收益金额不通过', () => {
    const r = checkRoi('本次投资 500 万元。');
    expect(r.passed).toBe(false);
    expect(r.missing.length).toBeGreaterThan(0);
  });

  it('收益低于投入 ROI 为负报错', () => {
    const r = checkRoi('投入 800 万元，年收益 200 万元。');
    expect(r.passed).toBe(false);
    expect(r.findings.some((f) => f.severity === 'error')).toBe(true);
  });

  it('回收期超过 60 个月报错', () => {
    const r = checkRoi('投入 1000 万元，年收益 100 万元。');
    expect(r.paybackMonths).toBe(120);
    expect(r.passed).toBe(false);
  });
});

describe('Mandate 签名', () => {
  const scope: MandateScope = {
    mandateId: 'm1',
    taskId: 't1',
    employeeKey: 'sfdx-project-reviewer',
    allowTools: ['mcp:local-filesystem:readonly'],
    denyTools: ['mcp:local-cli:shell'],
    dataScope: ['DX历史课题库'],
    writePolicy: 'workspace_output_only',
    budgetCny: 3,
    expiresAt: new Date(Date.now() + 3600_000).toISOString(),
  };

  it('签名可验证，篡改后失效', () => {
    const sig = signMandate(scope, 'secret-key-1234567890');
    expect(verifyMandateSignature(scope, sig, 'secret-key-1234567890')).toBe(true);
    const tampered = { ...scope, budgetCny: 999 };
    expect(verifyMandateSignature(tampered, sig, 'secret-key-1234567890')).toBe(false);
    expect(verifyMandateSignature(scope, sig, 'other-key')).toBe(false);
  });

  it('过期判断', () => {
    expect(mandateIsActive(scope)).toBe(true);
    const expired = { ...scope, expiresAt: new Date(Date.now() - 1000).toISOString() };
    expect(mandateIsActive(expired)).toBe(false);
  });
});
