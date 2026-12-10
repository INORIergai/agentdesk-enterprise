import { describe, expect, it } from 'vitest';
import type { EffectivePolicy, RoleManifest } from '@agentdesk/shared-types';
import {
  backgroundRuns,
  budgetUsage,
  formatCny,
  formatDuration,
  isWaitingForHuman,
  manifestBoundaryRows,
  policyHeadline,
  policyRows,
  runLimits,
  runtimeBoundaryRows,
  summarizeTrail,
} from '../src/renderer/src/lib/run-insights';
import type { StepState } from '../src/renderer/src/components/workbench-parts';

function step(partial: Partial<StepState> & { key: string }): StepState {
  return { skillRef: 'skill@1.0.0', title: partial.key, status: 'success', ...partial };
}

const manifest: RoleManifest = {
  id: 'sfdx-project-reviewer',
  name: '课题初审员',
  version: '1.0.0',
  owner: '数字化推进部',
  visibility: 'department',
  status: 'certified',
  persona: { identity: '评审员', communication: '结论先行' },
  mission: '初审',
  process: [{ step: '解析', skill: 'local-doc-extract@1.1.0' }],
  deliverables: ['意见书'],
  tools: { allow: ['mcp:local-filesystem:readonly'], deny: ['mcp:local-cli:shell'] },
  boundaries: {
    max_loops: 8,
    budget_per_task_cny: 3,
    data_scope: ['DX历史课题库'],
    write_policy: 'workspace_output_only',
    approval: { high_risk: ['回写初审意见'] },
  },
};

describe('run-insights · trail', () => {
  it('sums duration and cost and reports completion', () => {
    const summary = summarizeTrail([
      step({ key: 'a', durationMs: 1200, costCny: 0.2 }),
      step({ key: 'b', durationMs: 800, costCny: 0.1 }),
    ]);
    expect(summary.done).toBe(2);
    expect(summary.total).toBe(2);
    expect(summary.durationMs).toBe(2000);
    expect(summary.costCny).toBe(0.3);
    expect(summary.tone).toBe('success');
    expect(summary.meta).toBe('2.0s · ¥0.300');
  });

  it('prioritises failure over blocked and running', () => {
    const summary = summarizeTrail([
      step({ key: 'a' }),
      step({ key: 'b', status: 'blocked' }),
      step({ key: 'c', status: 'failed' }),
      step({ key: 'd', status: 'running' }),
    ]);
    expect(summary.tone).toBe('danger');
    expect(summary.headline).toContain('失败 1 步');
  });

  it('reports an empty trail without inventing progress', () => {
    const summary = summarizeTrail([]);
    expect(summary.headline).toBe('暂无执行记录');
    expect(summary.meta).toBe('0s');
  });
});

describe('run-insights · limits', () => {
  it('narrows workbench caps to the manifest boundary', () => {
    const limits = runLimits(manifest, { maxLoops: 20, budgetCny: 9 });
    expect(limits.loopCap).toBe(8);
    expect(limits.budgetCapCny).toBe(3);
    expect(limits.narrowedByManifest).toBe(true);
    expect(limits.writePolicy).toBe('workspace_output_only');
  });

  it('keeps a stricter workbench setting untouched', () => {
    const limits = runLimits(manifest, { maxLoops: 4, budgetCny: 1 });
    expect(limits.loopCap).toBe(4);
    expect(limits.budgetCapCny).toBe(1);
    expect(limits.narrowedByManifest).toBe(false);
  });

  it('computes budget usage and flags overspend', () => {
    const usage = budgetUsage([step({ key: 'a', costCny: 1.5 }), step({ key: 'b', costCny: 2 })], 3);
    expect(usage.usedCny).toBe(3.5);
    expect(usage.over).toBe(true);
    expect(usage.percent).toBe(100);
    expect(usage.label).toBe('¥3.500 / ¥3.000');
  });
});

describe('run-insights · policy provenance', () => {
  const policy: EffectivePolicy = {
    version: 7,
    policy: {
      'bug.autoReport': false,
      'cli.allowlist': ['git', 'node'],
      'update.channel': 'stable',
    },
    lockedFields: ['bug.autoReport'],
    sources: { 'bug.autoReport': 'company', 'cli.allowlist': 'department', 'update.channel': 'user' },
  };

  it('labels each field with its provenance and locked state', () => {
    const rows = policyRows(policy);
    expect(rows.map((r) => r.label)).toEqual(['自动上报故障', 'CLI 白名单', '更新通道']);
    expect(rows[0]).toMatchObject({ source: 'company', locked: true, value: '禁止' });
    expect(rows[1]).toMatchObject({ source: 'department', locked: false, value: 'git、node' });
  });

  it('summarises version and locked count', () => {
    expect(policyHeadline(policy).label).toBe('策略 v7 · 1 项锁定');
    expect(policyHeadline(null).hasPolicy).toBe(false);
    expect(policyRows(null)).toEqual([]);
  });
});

describe('run-insights · waiting states', () => {
  it('never treats a suspended-for-human task as running', () => {
    expect(isWaitingForHuman('SUSPENDED_WAITING_INPUT')).toBe(true);
    expect(isWaitingForHuman('SUSPENDED_WAITING_APPROVAL')).toBe(true);
    expect(isWaitingForHuman('RUNNING')).toBe(false);
    expect(isWaitingForHuman(null)).toBe(false);
    expect(isWaitingForHuman(undefined)).toBe(false);
  });
});

describe('run-insights · background runs', () => {
  const runs = {
    t1: { taskId: 't1', running: true, status: 'RUNNING', employeeKey: 'a', turn: 2 },
    t2: { taskId: 't2', running: true, status: 'RUNNING', employeeKey: 'b', turn: 1 },
    t3: { taskId: 't3', running: false, status: 'COMPLETED', employeeKey: 'c', turn: 1 },
  };

  it('excludes the active session and finished runs', () => {
    expect(backgroundRuns(runs, 't1').map((r) => r.taskId)).toEqual(['t2']);
  });

  it('can be scoped to the current workbench', () => {
    expect(backgroundRuns(runs, null, ['t3'])).toEqual([]);
    expect(backgroundRuns(runs, null, ['t1', 't2']).map((r) => r.taskId)).toEqual(['t1', 't2']);
  });
});

describe('run-insights · boundary rows', () => {
  it('describes manifest boundaries, including empty deny lists', () => {
    const rows = manifestBoundaryRows(manifest);
    expect(rows[0]).toMatchObject({ label: '写权限', value: '仅产物目录' });
    expect(rows[6]).toMatchObject({ label: '禁止工具', value: 'mcp:local-cli:shell' });
  });

  it('throws away undeclared approve lists rather than guessing', () => {
    const bare: RoleManifest = { ...manifest, boundaries: { ...manifest.boundaries, approval: undefined } };
    expect(manifestBoundaryRows(bare).find((r) => r.label === '高风险审批')?.value).toContain('仍受通用审批约束');
    expect(manifestBoundaryRows(null)).toEqual([]);
  });

  it('shows effective runtime caps and the sandbox folder name', () => {
    const limits = runLimits(manifest, { maxLoops: 20, budgetCny: 9 });
    const rows = runtimeBoundaryRows(
      { employeeKeys: [], skillKeys: ['s1'], maxLoops: 20, budgetCny: 9, agentMd: '', workspaceDir: 'D:\\proj\\课题' },
      limits,
    );
    expect(rows[0]).toMatchObject({ label: '生效循环上限', value: '8 次' });
    expect(rows[0]?.hint).toContain('Manifest');
    expect(rows[3]).toMatchObject({ label: '工作目录（沙箱）', value: '课题' });
    expect(rows[4]).toMatchObject({ value: 's1' });
  });
});

describe('run-insights · formatting', () => {
  it('formats small amounts with three decimals', () => {
    expect(formatCny(0.004)).toBe('0.004');
    expect(formatCny(12.5)).toBe('12.50');
    expect(formatDuration(0)).toBe('0s');
    expect(formatDuration(75_000)).toBe('1m15s');
  });
});
