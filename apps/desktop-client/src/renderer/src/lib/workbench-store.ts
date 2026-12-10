/**
 * 多工作台 / 会话 本地模型（工作台即一块可自定义的“黑板”）。
 *
 * 每个工作台绑定：AI 员工（可多个）、启用的 Skills、循环上限、单任务预算、agent.md。
 * 每个工作台下挂若干会话（会话 = 一次 taskId 运行）。纯函数 + localStorage 持久化，便于单测。
 */

export interface WorkbenchConfig {
  /** 绑定的 AI 员工（employeeKey，可多个；第一个为主执行者） */
  employeeKeys: string[];
  /** 启用的 Skill（skillKey） */
  skillKeys: string[];
  /** 循环上限（覆盖 manifest 默认） */
  maxLoops: number;
  /** 单任务预算（CNY） */
  budgetCny: number;
  /** agent.md：工作台级指令 / 角色约定，运行时注入到任务上下文 */
  agentMd: string;
  /** 工作目录（沙箱）；未选择时不允许开始任务 */
  workspaceDir?: string;
  /** 默认自主度：询问 / 自主 / 完全 */
  mode?: 'ask' | 'auto' | 'full';
  /** 已加载的插件（pluginKey） */
  pluginKeys?: string[];
  /** 用户自建技能（本地 skill key） */
  customSkillKeys?: string[];
}

export interface Workbench {
  id: string;
  name: string;
  emoji: string;
  config: WorkbenchConfig;
  /** 本工作台的会话（taskId 列表，按加入顺序） */
  sessionIds: string[];
  createdAt: string;
}

/** 会话级元数据：自定义名称、置顶、从工作台移除（仅本地隐藏，任务本身保留）。 */
export interface SessionMeta {
  /** 用户重命名后的会话标题；为空时显示 AI 员工名 */
  name?: string;
  /** 置顶时间（ISO）；存在即置顶 */
  pinnedAt?: string;
  /** 从工作台移除的时间（ISO）；用于阻止“孤儿会话”自动迁回 */
  hiddenAt?: string;
}

export interface WorkbenchState {
  version: 1;
  workbenches: Workbench[];
  activeWorkbenchId: string;
  /** 会话级元数据，按 taskId 索引 */
  sessionMeta?: Record<string, SessionMeta>;
}

export const LOOPS_MIN = 1;
export const LOOPS_MAX = 50;
export const BUDGET_MIN = 0;
export const BUDGET_MAX = 500;

export function clampLoops(n: number): number {
  const v = Number.isFinite(n) ? Math.round(n) : 6;
  return Math.min(LOOPS_MAX, Math.max(LOOPS_MIN, v));
}

export function clampBudget(n: number): number {
  const v = Number.isFinite(n) ? Math.round(n * 100) / 100 : 3;
  return Math.min(BUDGET_MAX, Math.max(BUDGET_MIN, v));
}

export function emptyConfig(): WorkbenchConfig {
  return {
    employeeKeys: [],
    skillKeys: [],
    maxLoops: 6,
    budgetCny: 3,
    agentMd: '',
    mode: 'auto',
    pluginKeys: [],
    customSkillKeys: [],
  };
}

export const DEFAULT_AGENT_MD = `# 工作角色
你是本工作台的主执行 Agent。

## 工作方式
- 结论先行，先给结论再给依据。
- 执行前先对齐目标与验收标准，不确定时明确标注「需人工复核」。
- 高风险写操作必须先停下来等待审批，不得擅自回写。
`;

export function uid(prefix = 'wb'): string {
  const rnd =
    typeof globalThis.crypto?.randomUUID === 'function'
      ? globalThis.crypto.randomUUID().slice(0, 8)
      : Math.random().toString(36).slice(2, 10);
  return `${prefix}-${Date.now().toString(36)}-${rnd}`;
}

export function makeWorkbench(
  name: string,
  emoji = '🧩',
  partial: Partial<WorkbenchConfig> = {},
): Workbench {
  return {
    id: uid(),
    name: name.trim() || '未命名工作台',
    emoji,
    config: { ...emptyConfig(), ...partial },
    sessionIds: [],
    createdAt: new Date().toISOString(),
  };
}

/** 首次启动时预置的工作台示例，让“多工作台”概念立即可见。 */
export function makeDefaultState(): WorkbenchState {
  const a = makeWorkbench('课题评审', '🧭', {
    employeeKeys: ['sfdx-project-reviewer'],
    skillKeys: ['local-doc-extract', 'sfdx-duplicate-and-align', 'sfdx-roi-sanity-check', 'sfdx-review-report-gen'],
    maxLoops: 8,
    budgetCny: 3,
    agentMd: DEFAULT_AGENT_MD,
  });
  const b = makeWorkbench('合同法务', '⚖️', {
    employeeKeys: ['contract-clause-reviewer'],
    skillKeys: [],
    maxLoops: 6,
    budgetCny: 2,
  });
  const c = makeWorkbench('个人事务', '✨', {
    employeeKeys: ['meeting-minutes'],
    skillKeys: [],
    maxLoops: 5,
    budgetCny: 1,
  });
  return { version: 1, workbenches: [a, b, c], activeWorkbenchId: a.id };
}

function sanitizeConfig(raw: unknown): WorkbenchConfig {
  const c = (raw ?? {}) as Partial<WorkbenchConfig>;
  return {
    employeeKeys: Array.isArray(c.employeeKeys) ? c.employeeKeys.filter((x) => typeof x === 'string') : [],
    skillKeys: Array.isArray(c.skillKeys) ? c.skillKeys.filter((x) => typeof x === 'string') : [],
    maxLoops: clampLoops(Number(c.maxLoops ?? 6)),
    budgetCny: clampBudget(Number(c.budgetCny ?? 3)),
    agentMd: typeof c.agentMd === 'string' ? c.agentMd : '',
    workspaceDir: typeof c.workspaceDir === 'string' && c.workspaceDir ? c.workspaceDir : undefined,
    mode: c.mode === 'ask' || c.mode === 'auto' || c.mode === 'full' ? c.mode : 'auto',
    pluginKeys: Array.isArray(c.pluginKeys) ? c.pluginKeys.filter((x) => typeof x === 'string') : [],
    customSkillKeys: Array.isArray(c.customSkillKeys)
      ? c.customSkillKeys.filter((x) => typeof x === 'string')
      : [],
  };
}

function sanitizeWorkbench(raw: unknown): Workbench | null {
  if (!raw || typeof raw !== 'object') return null;
  const w = raw as Partial<Workbench>;
  if (typeof w.id !== 'string' || !w.id) return null;
  return {
    id: w.id,
    name: typeof w.name === 'string' && w.name.trim() ? w.name : '未命名工作台',
    emoji: typeof w.emoji === 'string' && w.emoji ? w.emoji : '🧩',
    config: sanitizeConfig(w.config),
    sessionIds: Array.isArray(w.sessionIds) ? w.sessionIds.filter((x) => typeof x === 'string') : [],
    createdAt: typeof w.createdAt === 'string' ? w.createdAt : new Date().toISOString(),
  };
}

function sanitizeSessionMeta(raw: unknown): Record<string, SessionMeta> | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const out: Record<string, SessionMeta> = {};
  for (const [id, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!id || !value || typeof value !== 'object') continue;
    const m = value as Partial<SessionMeta>;
    const meta: SessionMeta = {};
    if (typeof m.name === 'string' && m.name.trim()) meta.name = m.name.trim().slice(0, 80);
    if (typeof m.pinnedAt === 'string' && m.pinnedAt) meta.pinnedAt = m.pinnedAt;
    if (typeof m.hiddenAt === 'string' && m.hiddenAt) meta.hiddenAt = m.hiddenAt;
    if (Object.keys(meta).length) out[id] = meta;
  }
  return Object.keys(out).length ? out : undefined;
}

/** 解析持久化 JSON：容错、校验、去重；失败时回退到默认工作台。 */
export function parseState(raw: string | null): WorkbenchState {
  if (!raw) return makeDefaultState();
  try {
    const obj = JSON.parse(raw) as Partial<WorkbenchState>;
    const list = Array.isArray(obj.workbenches)
      ? obj.workbenches.map(sanitizeWorkbench).filter((w): w is Workbench => Boolean(w))
      : [];
    if (!list.length) return makeDefaultState();
    const active =
      typeof obj.activeWorkbenchId === 'string' && list.some((w) => w.id === obj.activeWorkbenchId)
        ? obj.activeWorkbenchId
        : list[0]!.id;
    return {
      version: 1,
      workbenches: list,
      activeWorkbenchId: active,
      sessionMeta: sanitizeSessionMeta(obj.sessionMeta),
    };
  } catch {
    return makeDefaultState();
  }
}

const STORAGE_KEY = ['bluejay', 'workbenches', 'v1'].join('.');

export function loadState(): WorkbenchState {
  try {
    return parseState(window.localStorage.getItem(STORAGE_KEY));
  } catch {
    return makeDefaultState();
  }
}

export function saveState(state: WorkbenchState): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    /* 存储不可用时静默降级 */
  }
}

export function findWorkbench(state: WorkbenchState, id: string): Workbench | undefined {
  return state.workbenches.find((w) => w.id === id);
}

export function setActiveWorkbench(state: WorkbenchState, id: string): WorkbenchState {
  return state.workbenches.some((w) => w.id === id) ? { ...state, activeWorkbenchId: id } : state;
}

export function addWorkbench(state: WorkbenchState, wb: Workbench): WorkbenchState {
  return { ...state, workbenches: [...state.workbenches, wb], activeWorkbenchId: wb.id };
}

/** 删除工作台；至少保留一个（删除最后一个时回退到新默认工作台）。 */
export function removeWorkbench(state: WorkbenchState, id: string): WorkbenchState {
  const rest = state.workbenches.filter((w) => w.id !== id);
  if (!rest.length) return makeDefaultState();
  const activeId = state.activeWorkbenchId === id ? rest[0]!.id : state.activeWorkbenchId;
  return { ...state, workbenches: rest, activeWorkbenchId: activeId };
}

export function updateConfig(
  state: WorkbenchState,
  id: string,
  patch: Partial<WorkbenchConfig>,
): WorkbenchState {
  return {
    ...state,
    workbenches: state.workbenches.map((w) =>
      w.id === id ? { ...w, config: sanitizeConfig({ ...w.config, ...patch }) } : w,
    ),
  };
}

export function renameWorkbench(state: WorkbenchState, id: string, name: string): WorkbenchState {
  const clean = name.trim() || '未命名工作台';
  return {
    ...state,
    workbenches: state.workbenches.map((w) => (w.id === id ? { ...w, name: clean } : w)),
  };
}

/** 把会话（taskId）挂到工作台，幂等去重并置为活动工作台。 */
export function addSession(state: WorkbenchState, workbenchId: string, taskId: string): WorkbenchState {
  const meta = state.sessionMeta?.[taskId];
  return {
    ...state,
    activeWorkbenchId: workbenchId,
    sessionMeta:
      meta?.hiddenAt
        ? {
            ...state.sessionMeta,
            [taskId]: { ...meta, hiddenAt: undefined },
          }
        : state.sessionMeta,
    workbenches: state.workbenches.map((w) =>
      w.id === workbenchId && !w.sessionIds.includes(taskId)
        ? { ...w, sessionIds: [...w.sessionIds, taskId] }
        : w,
    ),
  };
}

/** 把未归属任何工作台的既有任务迁移进首个工作台（升级兼容）。 */
export function adoptOrphanSessions(state: WorkbenchState, taskIds: string[]): WorkbenchState {
  const known = new Set(state.workbenches.flatMap((w) => w.sessionIds));
  const orphans = taskIds.filter(
    (id) => !known.has(id) && !state.sessionMeta?.[id]?.hiddenAt,
  );
  if (!orphans.length) return state;
  const target = state.workbenches.find((w) => w.id === state.activeWorkbenchId) ?? state.workbenches[0];
  if (!target) return state;
  return {
    ...state,
    workbenches: state.workbenches.map((w) =>
      w.id === target.id ? { ...w, sessionIds: [...orphans, ...w.sessionIds] } : w,
    ),
  };
}

function patchSessionMeta(
  state: WorkbenchState,
  taskId: string,
  patch: SessionMeta | null,
): WorkbenchState {
  const current = state.sessionMeta ?? {};
  if (!patch) {
    if (!current[taskId]) return state;
    const next = { ...current };
    delete next[taskId];
    return { ...state, sessionMeta: Object.keys(next).length ? next : undefined };
  }
  const merged: SessionMeta = { ...current[taskId], ...patch };
  for (const key of Object.keys(merged) as Array<keyof SessionMeta>) {
    if (!merged[key]) delete merged[key];
  }
  if (!Object.keys(merged).length) {
    if (!current[taskId]) return state;
    const next = { ...current };
    delete next[taskId];
    return { ...state, sessionMeta: Object.keys(next).length ? next : undefined };
  }
  return { ...state, sessionMeta: { ...current, [taskId]: merged } };
}

/** 重命名会话；空名称恢复为员工默认标题。 */
export function renameSession(state: WorkbenchState, taskId: string, name: string): WorkbenchState {
  const clean = name.trim().slice(0, 80);
  return patchSessionMeta(state, taskId, clean ? { name: clean } : null);
}

/** 置顶 / 取消置顶会话。 */
export function togglePinSession(state: WorkbenchState, taskId: string): WorkbenchState {
  const pinned = Boolean(state.sessionMeta?.[taskId]?.pinnedAt);
  return patchSessionMeta(state, taskId, pinned ? { pinnedAt: undefined } : { pinnedAt: new Date().toISOString() });
}

/**
 * 从工作台移除会话：仅解除挂载并记录 hiddenAt，不删除任务与审计数据。
 * hiddenAt 同时阻止升级兼容逻辑把该任务再次自动迁回。
 */
export function hideSession(
  state: WorkbenchState,
  workbenchId: string,
  taskId: string,
): WorkbenchState {
  const next = patchSessionMeta(state, taskId, { hiddenAt: new Date().toISOString() });
  return {
    ...next,
    workbenches: next.workbenches.map((w) =>
      w.id === workbenchId ? { ...w, sessionIds: w.sessionIds.filter((id) => id !== taskId) } : w,
    ),
  };
}

export function isSessionHidden(state: WorkbenchState, taskId: string): boolean {
  return Boolean(state.sessionMeta?.[taskId]?.hiddenAt);
}

/** 会话展示标题：自定义名优先，否则回退到 AI 员工名。 */
export function sessionTitle(meta: SessionMeta | undefined, fallback: string): string {
  return meta?.name?.trim() || fallback;
}
