/**
 * 会话执行洞察：把运行态数据折算成只读的展示口径。
 * 全部为纯函数：UI 只负责渲染，进度 / 成本 / 边界 / 溯源都不会各自编造。
 */
import type { EffectivePolicy, RoleManifest } from '@agentdesk/shared-types';
import type { StepState } from '../components/workbench-parts';
import type { WorkbenchConfig } from './workbench-store';

export type ProvenanceSource = 'company' | 'department' | 'user';

export const PROVENANCE_LABEL: Record<ProvenanceSource, string> = {
  company: '公司强制',
  department: '部门默认',
  user: '本地偏好',
};

export const WRITE_POLICY_LABEL: Record<RoleManifest['boundaries']['write_policy'], string> = {
  none: '只读',
  workspace_output_only: '仅产物目录',
  approved_write: '审批后写入',
};

export function roundCny(n: number): number {
  return Math.round((Number.isFinite(n) ? n : 0) * 1000) / 1000;
}

/** 成本展示：小额保三位小数，避免 ¥0.00 掩盖真实消耗。 */
export function formatCny(n: number): string {
  const v = roundCny(n);
  return v >= 10 ? v.toFixed(2) : v.toFixed(3);
}

export function formatDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return '0s';
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)}s`;
  const m = Math.floor(ms / 60_000);
  const s = Math.round((ms % 60_000) / 1000);
  return `${m}m${String(s).padStart(2, '0')}s`;
}

export function formatPolicyValue(value: unknown): string {
  if (value === undefined || value === null) return '—';
  if (typeof value === 'boolean') return value ? '允许' : '禁止';
  if (Array.isArray(value)) return value.length ? value.join('、') : '（空）';
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

export interface TrailSummary {
  total: number;
  done: number;
  running: number;
  blocked: number;
  failed: number;
  pending: number;
  durationMs: number;
  costCny: number;
  tone: 'muted' | 'accent' | 'success' | 'warning' | 'danger';
  headline: string;
  meta: string;
}

/** 折叠轨迹的摘要行：一句话说清这一步走到了哪里，也不用逐条展开。 */
export function summarizeTrail(steps: readonly StepState[]): TrailSummary {
  const counts: Record<StepState['status'], number> = {
    pending: 0,
    running: 0,
    success: 0,
    blocked: 0,
    failed: 0,
  };
  let durationMs = 0;
  let costCny = 0;
  for (const s of steps) {
    counts[s.status] += 1;
    if (s.durationMs) durationMs += s.durationMs;
    if (s.costCny) costCny += s.costCny;
  }
  const total = steps.length;
  const done = counts.success;
  let tone: TrailSummary['tone'] = 'muted';
  let headline = '暂无执行记录';
  if (total) {
    if (counts.failed) {
      tone = 'danger';
      headline = `失败 ${counts.failed} 步 · 完成 ${done}/${total}`;
    } else if (counts.blocked) {
      tone = 'warning';
      headline = `Guard 拦截 ${counts.blocked} 步 · 完成 ${done}/${total}`;
    } else if (counts.running) {
      tone = 'accent';
      headline = `执行中 · 完成 ${done}/${total}`;
    } else if (done === total) {
      tone = 'success';
      headline = `全部完成 · ${total} 步`;
    } else {
      headline = `待执行 · 未开始 ${counts.pending} 步`;
    }
  }
  const meta = [formatDuration(durationMs), roundCny(costCny) > 0 ? `¥${formatCny(costCny)}` : null]
    .filter(Boolean)
    .join(' · ');
  return {
    total,
    done,
    running: counts.running,
    blocked: counts.blocked,
    failed: counts.failed,
    pending: counts.pending,
    durationMs,
    costCny: roundCny(costCny),
    tone,
    headline,
    meta,
  };
}

/** 等待人工介入的状态：任务没有在跑，UI 不能把卡片/输入框锁成“执行中”。 */
export const WAITING_STATUSES = ['SUSPENDED_WAITING_INPUT', 'SUSPENDED_WAITING_APPROVAL'] as const;

export function isWaitingForHuman(status?: string | null): boolean {
  return Boolean(status) && (WAITING_STATUSES as readonly string[]).includes(status as string);
}

export interface BudgetUsage {
  usedCny: number;
  capCny: number;
  percent: number;
  over: boolean;
  label: string;
}

export function budgetUsage(steps: readonly StepState[], capCny: number): BudgetUsage {
  const used = roundCny(steps.reduce((sum, s) => sum + (s.costCny ?? 0), 0));
  const cap = roundCny(capCny);
  const percent = cap > 0 ? Math.min(100, Math.round((used / cap) * 100)) : 0;
  return {
    usedCny: used,
    capCny: cap,
    percent,
    over: cap > 0 && used > cap,
    label: cap > 0 ? `¥${formatCny(used)} / ¥${formatCny(cap)}` : `¥${formatCny(used)}`,
  };
}

export interface RunLimits {
  loopCap: number;
  budgetCapCny: number;
  writePolicy: RoleManifest['boundaries']['write_policy'];
  /** 工作台配置高于员工边界时，按 Manifest 收窄 */
  narrowedByManifest: boolean;
}

/** 工作台配置只能收紧、不能放大 Manifest 边界。 */
export function runLimits(
  manifest: RoleManifest | undefined | null,
  config: Pick<WorkbenchConfig, 'maxLoops' | 'budgetCny'>,
): RunLimits {
  const boundary = manifest?.boundaries;
  const loopCap = boundary ? Math.min(config.maxLoops, boundary.max_loops) : config.maxLoops;
  const budgetCapCny = boundary ? Math.min(config.budgetCny, boundary.budget_per_task_cny) : config.budgetCny;
  return {
    loopCap,
    budgetCapCny: roundCny(budgetCapCny),
    writePolicy: boundary?.write_policy ?? 'workspace_output_only',
    narrowedByManifest: Boolean(
      boundary && (loopCap < config.maxLoops || budgetCapCny < config.budgetCny),
    ),
  };
}

export const POLICY_FIELD_LABELS: Record<string, string> = {
  'llm.gatewayUrl': '模型网关地址',
  'llm.defaultModel': '默认模型',
  'cli.allowShell': '允许本地 Shell',
  'cli.allowlist': 'CLI 白名单',
  'browser.domainAllowlist': '浏览器域名白名单',
  'bug.autoReport': '自动上报故障',
  'bug.autoRedact': '上报前脱敏',
  'workspace.requireOutputDir': '仅写入产物目录',
  'update.channel': '更新通道',
};

export interface PolicyRowView {
  key: string;
  label: string;
  value: string;
  source: ProvenanceSource;
  locked: boolean;
}

/** 逐字段列出托管策略与来源层级，锁定字段在 UI 上必须置灰不可改。 */
export function policyRows(policy?: EffectivePolicy | null): PolicyRowView[] {
  if (!policy?.policy) return [];
  const locked = new Set(policy.lockedFields ?? []);
  return Object.entries(policy.policy)
    .filter(([key]) => !key.startsWith('__'))
    .map(([key, value]) => ({
      key,
      label: POLICY_FIELD_LABELS[key] ?? key,
      value: formatPolicyValue(value),
      source: (policy.sources?.[key] ?? 'company') as ProvenanceSource,
      locked: locked.has(key),
    }));
}

export interface PolicyHeadline {
  hasPolicy: boolean;
  version: number;
  total: number;
  locked: number;
  label: string;
}

export function policyHeadline(policy?: EffectivePolicy | null): PolicyHeadline {
  const rows = policyRows(policy);
  const locked = rows.filter((r) => r.locked).length;
  const version = policy?.version ?? 0;
  return {
    hasPolicy: Boolean(policy),
    version,
    total: rows.length,
    locked,
    label: policy
      ? `策略 v${version}${locked ? ` · ${locked} 项锁定` : ''}`
      : '未加载托管策略',
  };
}

interface RunLike {
  taskId: string;
  running: boolean;
  status: string;
  employeeKey: string;
  turn: number;
}

export interface BackgroundRunView {
  taskId: string;
  employeeKey: string;
  status: string;
  turn: number;
}

/** 后台仍在跑的会话：用于在输入框上方提示“别把并行任务丢了”。 */
export function backgroundRuns(
  runs: Record<string, RunLike>,
  activeSessionId?: string | null,
  scopeIds?: readonly string[] | null,
): BackgroundRunView[] {
  const scope = scopeIds ? new Set(scopeIds) : null;
  return Object.values(runs ?? {})
    .filter((r) => r && r.running && r.taskId !== activeSessionId)
    .filter((r) => (scope ? scope.has(r.taskId) : true))
    .map((r) => ({ taskId: r.taskId, employeeKey: r.employeeKey, status: r.status, turn: r.turn }));
}

export interface BoundaryRow {
  label: string;
  value: string;
  hint?: string;
}

/** Manifest 声明的硬边界：这里的每一项都不允许前端改写。 */
export function manifestBoundaryRows(manifest?: RoleManifest | null): BoundaryRow[] {
  if (!manifest) return [];
  const b = manifest.boundaries;
  const rows: BoundaryRow[] = [
    { label: '写权限', value: WRITE_POLICY_LABEL[b.write_policy], hint: '写操作默认仅限 _agent_output/ 子目录' },
    { label: '循环上限', value: `${b.max_loops} 次` },
    { label: '单任务预算', value: `¥${formatCny(b.budget_per_task_cny)}` },
    { label: '数据范围', value: b.data_scope?.length ? b.data_scope.join('、') : '未声明' },
    {
      label: '高风险审批',
      value: b.approval?.high_risk?.length ? b.approval.high_risk.join('；') : '无（仍受通用审批约束）',
    },
    { label: '允许工具', value: manifest.tools.allow.join('、') || '—' },
    { label: '禁止工具', value: manifest.tools.deny.join('、') || '—' },
  ];
  return rows;
}

/** 当前工作台实际生效的运行边界（Manifest 收窄后的结果）。 */
export function runtimeBoundaryRows(config: WorkbenchConfig, limits: RunLimits): BoundaryRow[] {
  const workspace = config.workspaceDir
    ? (config.workspaceDir.split(/[\\/]/).filter(Boolean).at(-1) ?? config.workspaceDir)
    : '未选择';
  const narrowedHint = limits.narrowedByManifest ? '工作台上限高于员工边界，已按 Manifest 收窄' : undefined;
  return [
    { label: '生效循环上限', value: `${limits.loopCap} 次`, hint: narrowedHint },
    { label: '生效预算上限', value: `¥${formatCny(limits.budgetCapCny)}`, hint: narrowedHint },
    { label: '写权限', value: WRITE_POLICY_LABEL[limits.writePolicy] },
    { label: '工作目录（沙箱）', value: workspace, hint: '本地读写都限制在该目录内' },
    { label: '已加载 Skills', value: config.skillKeys.length ? config.skillKeys.join('、') : '未加载' },
    {
      label: '已加载插件（能力包）',
      value: (config.pluginKeys ?? []).length ? (config.pluginKeys ?? []).join('、') : '未加载',
    },
  ];
}
