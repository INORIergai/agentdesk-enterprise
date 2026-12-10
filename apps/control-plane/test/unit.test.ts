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
import { PolicyService } from '../src/services/policyService.js';
import { toStreamEvent, type SessionEventRow } from '../src/db/events.js';
import { EvalService } from '../src/services/evalService.js';
import { planMessageAppend } from '../src/lib/conversation.js';
import type { DbPool } from '../src/db/pool.js';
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

describe('有效策略与模型网关单一事实源', () => {
  const companyRow = {
    id: 'p1',
    version: '1',
    scope_type: 'company' as const,
    department_id: null,
    policy_json: {
      'llm.gatewayUrl': 'http://litellm.agentdesk.internal/v1',
      'llm.defaultModel': 'policy-model',
    },
    locked_fields: ['llm.gatewayUrl'],
    is_published: true,
    published_at: new Date('2026-12-01T00:00:00Z'),
    published_by_name: 'admin',
  };

  function fakePool(): DbPool {
    return {
      query: async (_sql: string, params?: unknown[]) => ({
        rows: params?.[0] === 'company' ? [companyRow] : [],
        rowCount: 1,
      }),
    } as unknown as DbPool;
  }

  it('管理端 app_settings 的网关覆盖策略旧值，锁定字段仍标记为企业托管', async () => {
    const service = new PolicyService(fakePool(), async () => ({
      source: 'database',
      baseUrl: 'https://gateway.example.com/v1',
      model: 'auto/deepseek-v4.1-flash',
    }));
    const effective = await service.getEffective(null);
    expect(effective.policy['llm.gatewayUrl']).toBe('https://gateway.example.com/v1');
    expect(effective.policy['llm.defaultModel']).toBe('auto/deepseek-v4.1-flash');
    expect(effective.sources['llm.gatewayUrl']).toBe('company');
    expect(effective.lockedFields).toContain('llm.gatewayUrl');
  });

  it('未配置数据库网关或解析失败时回退到策略值', async () => {
    const envService = new PolicyService(fakePool(), async () => ({
      source: 'env',
      baseUrl: 'https://env.example.com/v1',
      model: 'env-model',
    }));
    const envEffective = await envService.getEffective(null);
    expect(envEffective.policy['llm.gatewayUrl']).toBe('http://litellm.agentdesk.internal/v1');
    expect(envEffective.policy['llm.defaultModel']).toBe('policy-model');

    const brokenService = new PolicyService(fakePool(), async () => {
      throw new Error('settings unavailable');
    });
    const brokenEffective = await brokenService.getEffective(null);
    expect(brokenEffective.policy['llm.gatewayUrl']).toBe('http://litellm.agentdesk.internal/v1');
  });
});

describe('SSE 判断依据透传（Issue #4）', () => {
  it('把 skill_invoked.payload.evidence 映射到 step 事件', () => {
    const ev = toStreamEvent({
      id: 'e1',
      task_id: 't1',
      seq_no: 7,
      event_type: 'skill_invoked',
      actor_type: 'agent',
      actor_id: null,
      ai_employee_version: '1.0.0',
      skill_ref: 'sfdx-roi-sanity-check@1.0.0',
      payload: {
        title: 'ROI 合理性校验',
        status: 'success',
        evidence: {
          summary: 'ROI 校验通过',
          basis: ['投资额 120 万', '年收益 180 万'],
          confidence: 'high',
        },
      },
      model_name: null,
      prompt_tokens: 0,
      completion_tokens: 10,
      cost_cny: '0.02',
      department_id: 'dept-test',
      created_at: new Date('2026-12-10T00:00:00Z'),
    } as SessionEventRow);
    expect(ev.type).toBe('step');
    if (ev.type === 'step') {
      expect(ev.evidence?.summary).toBe('ROI 校验通过');
      expect(ev.evidence?.basis).toHaveLength(2);
      expect(ev.evidence?.confidence).toBe('high');
    }
  });
});

describe('AI 员工质量聚合（Issue #4）', () => {
  const rows = [
    {
      employee_key: 'sfdx-project-reviewer',
      employee_name: 'SF/DX 课题初审员',
      employee_version: '1.0.1',
      step_skill: 'sfdx-review-report-gen@1.0.1',
      total: 4,
      accepted: 3,
      corrected: 0,
      rejected: 1,
      last_feedback_at: new Date('2026-12-10T09:00:00Z'),
    },
    {
      employee_key: 'sfdx-project-reviewer',
      employee_name: 'SF/DX 课题初审员',
      employee_version: '1.0.1',
      step_skill: 'sfdx-roi-sanity-check@1.0.0',
      total: 2,
      accepted: 2,
      corrected: 0,
      rejected: 0,
      last_feedback_at: new Date('2026-12-10T08:00:00Z'),
    },
    {
      employee_key: 'contract-clause-reviewer',
      employee_name: '合同条款比对员',
      employee_version: null,
      step_skill: null,
      total: 1,
      accepted: 0,
      corrected: 1,
      rejected: 0,
      last_feedback_at: new Date('2026-12-09T08:00:00Z'),
    },
  ];

  function pool(): DbPool {
    return {
      query: async () => ({ rows, rowCount: rows.length }),
    } as unknown as DbPool;
  }

  it('按员工 / 版本 / 步骤聚合，并计算采纳、修正、点踩率', async () => {
    const report = await new EvalService(pool()).quality({ days: 30 });
    expect(report.totals.total).toBe(7);
    expect(report.totals.accepted).toBe(5);
    expect(report.totals.corrected).toBe(1);
    expect(report.totals.rejected).toBe(1);
    expect(report.totals.acceptRate).toBe(0.7143);
    expect(report.employees).toHaveLength(2);
    expect(report.employees[0]!.employeeKey).toBe('sfdx-project-reviewer');
    expect(report.employees[0]!.total).toBe(6);
    expect(report.employees[0]!.employeeVersion).toBe('1.0.1');
    expect(report.versions).toHaveLength(2);
    expect(report.versions.some((v) => v.employeeVersion === 'unknown')).toBe(true);
    expect(report.skills).toHaveLength(3);
    expect(report.skills.find((s) => s.stepSkill === 'sfdx-review-report-gen@1.0.1')?.acceptRate).toBe(0.75);
    expect(report.employees[0]!.lastFeedbackAt).toBe('2026-12-10T09:00:00.000Z');
  });

  it('无样本时比率返回 null，避免把 0/0 显示成 0%', async () => {
    const empty = { query: async () => ({ rows: [], rowCount: 0 }) } as unknown as DbPool;
    const report = await new EvalService(empty).quality({ days: 7 });
    expect(report.rangeDays).toBe(7);
    expect(report.totals.total).toBe(0);
    expect(report.totals.acceptRate).toBeNull();
    expect(report.totals.rejectRate).toBeNull();
    expect(report.employees).toEqual([]);
  });
});

describe('任务内多轮消息规划（v1.6.0）', () => {
  const messages = [
    { id: 'u1', turnNo: 1, role: 'user' as const, content: '初审这份课题', inputFiles: [{ name: 'a.docx', path: '/a.docx' }], createdAt: '2026-12-10T00:00:00Z' },
    { id: 'a1', turnNo: 1, role: 'assistant' as const, content: '已完成', createdAt: '2026-12-10T00:01:00Z' },
  ];

  it('followup 新增一轮并累加附件', () => {
    const plan = planMessageAppend({
      live: messages,
      mode: 'followup',
      content: '把 ROI 写得更保守',
      files: [{ name: 'b.xlsx', path: '/b.xlsx' }],
      existingFiles: [{ name: 'a.docx', path: '/a.docx' }],
    });
    expect(plan.turnNo).toBe(2);
    expect(plan.content).toBe('把 ROI 写得更保守');
    expect(plan.supersededIds).toEqual([]);
    expect(plan.mergedFiles.map((f) => f.name)).toEqual(['a.docx', 'b.xlsx']);
  });

  it('edit 复用当前轮并替代该轮用户与助手消息', () => {
    const plan = planMessageAppend({
      live: messages,
      mode: 'edit',
      content: '改成更严格的初审口径',
      files: [],
      existingFiles: [],
    });
    expect(plan.turnNo).toBe(2);
    expect(plan.replacedTurnNo).toBe(1);
    expect(plan.supersededIds).toEqual(['u1', 'a1']);
    expect(plan.mergedFiles.map((f) => f.name)).toEqual(['a.docx']);
  });

  it('regenerate 复用上一条用户消息，只替代助手输出', () => {
    const plan = planMessageAppend({
      live: messages,
      mode: 'regenerate',
      content: '',
      files: [],
      existingFiles: [],
    });
    expect(plan.turnNo).toBe(2);
    expect(plan.replacedTurnNo).toBe(1);
    expect(plan.content).toBe('初审这份课题');
    expect(plan.supersededIds).toEqual(['u1', 'a1']);
  });

  it('没有用户消息时拒绝重新生成，空追问也拒绝', () => {
    expect(() =>
      planMessageAppend({ live: [], mode: 'regenerate', content: '', files: [], existingFiles: [] }),
    ).toThrow();
    expect(() =>
      planMessageAppend({ live: messages, mode: 'followup', content: '   ', files: [], existingFiles: [] }),
    ).toThrow();
  });
});

describe('SSE 轮次事件（v1.6.0）', () => {
  it('把 task_started.payload.turn 映射为 turn 事件', () => {
    const ev = toStreamEvent({
      id: 'e2',
      task_id: 't1',
      seq_no: 20,
      event_type: 'task_started',
      actor_type: 'system',
      actor_id: null,
      ai_employee_version: '1.0.0',
      skill_ref: null,
      payload: { status: 'RUNNING', turn: 2, followUp: true },
      model_name: null,
      prompt_tokens: 0,
      completion_tokens: 0,
      cost_cny: '0',
      department_id: 'dept-test',
      created_at: new Date('2026-12-10T00:00:00Z'),
    } as SessionEventRow);
    expect(ev).toMatchObject({ type: 'turn', turn: 2 });
  });
});
