import { create } from 'zustand';
import type {
  AppendTaskMessageInput,
  ApprovalDto,
  Deliverable,
  ElicitationDto,
  RoleManifest,
  SessionEventDto,
  StreamEvent,
  TaskMessage,
  TaskMessageMode,
} from '@agentdesk/shared-types';
import {
  answerElicitation as answerElicitationApi,
  appendTaskMessage,
  createTask,
  decideApproval,
  getTask,
  observe,
  streamTask,
} from './backend';
import { buildSopSteps, mergeStepEvent } from './sop';
import { isWaitingForHuman } from './run-insights';
import type { FeedbackVerdict, StepState } from '../components/workbench-parts';
import type { WorkbenchConfig } from './workbench-store';
import { customSkillContext } from './skill-store';

export const MODE_LABELS: Record<'ask' | 'auto' | 'full', string> = {
  ask: '询问（先确认计划）',
  auto: '自主（高风险前停下审批）',
  full: '完全自主（高风险仍须审批）',
};

export interface ResolvedDecision {
  approval: ApprovalDto;
  decision: 'approved' | 'rejected';
  comment: string;
}

export interface RunState {
  taskId: string;
  employeeKey: string;
  status: string;
  steps: StepState[];
  deliverables: Deliverable[];
  approval: ApprovalDto | null;
  /** MCP Elicitation：工具在歧义处暂停，等待一次结构化输入（非高风险审批） */
  elicitation: ElicitationDto | null;
  resolved: ResolvedDecision | null;
  events: SessionEventDto[];
  running: boolean;
  prompt: string;
  startedAt: string;
  error?: string;
  /** 已收到的最大 SSE seqNo，用于多轮续传时只重放新事件 */
  lastSeq: number;
  /** 当前会话轮次（从 1 开始） */
  turn: number;
  /** 已生效的用户 / 助手消息 */
  messages: TaskMessage[];
  /** 当前步骤的易失流式文本（不落库）；步骤完成或任务终止时清空 */
  streaming: { text: string; stepRef?: string; title?: string; turn: number } | null;
  /** 按交付物 id 记录已提交的反馈，避免重复提交并即时回显 */
  feedbacks: Record<string, FeedbackVerdict>;
}

export interface StartArgs {
  employeeKey: string;
  prompt: string;
  files: Array<{ name: string; path: string; text?: string }>;
  config: WorkbenchConfig;
  manifest?: RoleManifest;
  /** 已加载插件的展示名，用于把能力包写进任务上下文 */
  pluginNames?: string[];
  /** 客户端已加载的托管策略版本（握手校验用） */
  policyVersion?: number;
}

const controllers = new Map<string, AbortController>();
/** 同一任务的流式订阅代次，避免旧连接收尾时把新连接的 running 置回 false */
const streamSeq = new Map<string, number>();

function isTerminal(status: string): boolean {
  return status === 'COMPLETED' || status === 'FAILED' || status === 'REJECTED' || status === 'CANCELLED';
}

/** 把 fetch 层的 TypeError 折成可读提示：浏览器只会说 Failed to fetch，员工看不懂。 */
function describeError(err: unknown, fallback: string): string {
  const msg = err instanceof Error ? err.message : '';
  if ((err instanceof TypeError && /fetch/i.test(msg)) || /failed to fetch/i.test(msg)) {
    return '与控制面的连接被中断（跨域/网络/控制面未启动），请刷新后重试';
  }
  return msg || fallback;
}

function payloadText(e: SessionEventDto): string {
  const p = e.payload as Record<string, unknown>;
  const v = p.title ?? p.detail ?? p.summary;
  return typeof v === 'string' && v ? v : (e.skillRef ?? '');
}

/**
 * 把工作台级 agent.md / skills / 沙箱目录 / 自主度 / 自建技能注入任务 prompt，
 * 使多工作台具备不同人格与边界；插件只注入名称，实际能力仍由 Manifest 白名单决定。
 */
export function buildTaskContext(config: WorkbenchConfig, pluginNames: string[] = []): string {
  const parts: string[] = [];
  if (config.agentMd.trim()) parts.push(`# agent.md（工作台级指令）\n${config.agentMd.trim()}`);
  if (config.skillKeys.length) parts.push(`启用的 Skills：${config.skillKeys.join('、')}`);
  if (pluginNames.length) parts.push(`已加载插件（能力包）：${pluginNames.join('、')}`);
  if (config.pluginKeys?.length) {
    parts.push(`已加载插件键：${config.pluginKeys.join('、')}`);
  }
  if (config.workspaceDir) {
    parts.push(`工作目录（沙箱，读写限制在此目录内）：${config.workspaceDir}`);
  }
  const mode = config.mode ?? 'auto';
  parts.push(`自主度：${MODE_LABELS[mode]}（任何模式下高风险动作都必须人工审批）`);
  const custom = customSkillContext(config.customSkillKeys ?? []);
  if (custom) parts.push(`# 用户自建技能\n${custom}`);
  parts.push(`执行约束：循环上限 ${config.maxLoops} 次，单任务预算上限 ¥${config.budgetCny}`);
  return parts.join('\n\n');
}

interface RunsStore {
  runs: Record<string, RunState>;
  start: (args: StartArgs) => Promise<string | null>;
  /** 任务内多轮：追加追问 / 编辑上一条 / 重新生成，并按 SSE 重放重建本轮状态 */
  followUp: (
    taskId: string,
    content: string,
    files: Array<{ name: string; path: string; text?: string }>,
    mode?: TaskMessageMode,
  ) => Promise<void>;
  load: (taskId: string) => Promise<void>;
  /** 应答 MCP Elicitation：把口径写回本轮后从同一轮继续执行（不新增轮次） */
  answerElicitation: (
    taskId: string,
    elicitationId: string,
    input: { value?: string; text?: string },
  ) => Promise<void>;
  stop: (taskId: string) => void;
  decide: (taskId: string, decision: 'approved' | 'rejected', comment: string) => Promise<void>;
  feedback: (
    taskId: string,
    verdict: 'accepted' | 'corrected' | 'rejected',
    correction?: string,
    meta?: { deliverableId?: string; stepRef?: string },
  ) => Promise<void>;
  clearResolved: (taskId: string) => void;
  clearError: (taskId: string) => void;
}

export const useRunsStore = create<RunsStore>((set, get) => {
  function patch(taskId: string, p: Partial<RunState> | ((r: RunState) => Partial<RunState>)): void {
    set((s) => {
      const cur = s.runs[taskId];
      if (!cur) return s;
      const delta = typeof p === 'function' ? p(cur) : p;
      return { runs: { ...s.runs, [taskId]: { ...cur, ...delta } } };
    });
  }

  function handleEvent(taskId: string, ev: StreamEvent, ac: AbortController): void {
    patch(taskId, (r) => ({ lastSeq: Math.max(r.lastSeq, ev.seqNo) }));
    if (ev.type === 'turn') {
      // 新一轮开始：上一轮的澄清追问自然失效。
      patch(taskId, { turn: ev.turn, status: 'RUNNING', elicitation: null, streaming: null });
    } else if (ev.type === 'token') {
      // 易失增量：同一步骤累加，切换到新步骤时重开一段。
      patch(taskId, (r) => {
        const turn = ev.turn ?? r.turn;
        const same = r.streaming && r.streaming.stepRef === ev.stepRef && r.streaming.turn === turn;
        return {
          streaming: {
            text: `${same ? (r.streaming?.text ?? '') : ''}${ev.text}`,
            stepRef: ev.stepRef,
            title: ev.title,
            turn,
          },
        };
      });
    } else if (ev.type === 'step') {
      patch(taskId, (r) => {
        const steps = mergeStepEvent(r.steps, { ...ev, turn: ev.turn ?? r.turn });
        const streaming =
          r.streaming && r.streaming.stepRef === ev.skillRef && ev.status !== 'running'
            ? null
            : r.streaming;
        return { steps, streaming };
      });
    } else if (ev.type === 'deliverable') {
      patch(taskId, (r) =>
        r.deliverables.some((d) => d.id === ev.deliverable.id)
          ? {}
          : { deliverables: [...r.deliverables, ev.deliverable] },
      );
    } else if (ev.type === 'approval') {
      // 多轮重放会带回历史审批：只有 PENDING 才作为当前待办，已决审批清空。
      patch(
        taskId,
        ev.approval.status === 'PENDING'
          ? { approval: ev.approval, status: 'SUSPENDED_WAITING_APPROVAL', running: false }
          : { approval: null },
      );
    } else if (ev.type === 'elicitation') {
      // 澄清追问不是高风险审批：不写 approval，也不改任务状态，只挂一张待应答卡。
      patch(taskId, { elicitation: ev.elicitation, running: false });
    } else if (ev.type === 'status') {
      patch(taskId, { status: ev.status, ...(isTerminal(ev.status) ? { streaming: null } : {}) });
      if (isTerminal(ev.status)) ac.abort();
    }
  }

  async function attachStream(taskId: string, afterSeq?: number): Promise<void> {
    const gen = (streamSeq.get(taskId) ?? 0) + 1;
    streamSeq.set(taskId, gen);
    controllers.get(taskId)?.abort();
    const ac = new AbortController();
    controllers.set(taskId, ac);
    const lastEventId = afterSeq ?? get().runs[taskId]?.lastSeq ?? 0;
    // 等待人工介入的任务（澄清/审批）虽然会重连 SSE，但并没有在执行，
    // 不能把 running 置 true——否则决策卡会被锁成不可点。
    const waiting = isWaitingForHuman(get().runs[taskId]?.status);
    patch(taskId, { running: !waiting });
    try {
      await streamTask(
        taskId,
        (ev) => handleEvent(taskId, ev, ac),
        ac.signal,
        lastEventId,
      );
    } catch (err) {
      if ((err as Error).name !== 'AbortError') {
        patch(taskId, { error: describeError(err, '任务执行失败') });
      }
    } finally {
      if (streamSeq.get(taskId) !== gen) return;
      controllers.delete(taskId);
      patch(taskId, { running: false });
      void get().load(taskId);
    }
  }

  return {
    runs: {},

    async start(args) {
      const context = buildTaskContext(args.config, args.pluginNames);
      const prompt = args.prompt.trim();
      const task = await createTask({
        employeeKey: args.employeeKey,
        inputFiles: args.files,
        prompt,
        context,
        mode: args.config.mode ?? 'auto',
        workspace: args.config.workspaceDir,
        policyVersion: args.policyVersion,
      });
      const id = task.id;
      const startedAt = new Date().toISOString();
      set((s) => ({
        runs: {
          ...s.runs,
          [id]: {
            taskId: id,
            employeeKey: args.employeeKey,
            status: 'CREATED',
            steps: buildSopSteps(args.manifest).map((st) => ({ ...st, turn: 1 })),
            deliverables: [],
            approval: null,
            elicitation: null,
            resolved: null,
            events: [],
            running: true,
            prompt,
            startedAt,
            lastSeq: 0,
            turn: 1,
            messages: [
              {
                id: `local-${id}-1`,
                turnNo: 1,
                role: 'user',
                content: prompt,
                inputFiles: args.files,
                createdAt: startedAt,
              },
            ],
            streaming: null,
            feedbacks: {},
          },
        },
      }));
      // 先把任务交给界面（切到会话、输入框沉底），流式事件在后台继续推进；
      // 询问模式会停在计划审批上，不能等流结束后才返回 id。
      void attachStream(id);
      return id;
    },

    async followUp(taskId, content, files, mode = 'followup') {
      const current = get().runs[taskId];
      if (!current) return;
      const res = await appendTaskMessage(taskId, {
        content,
        inputFiles: files,
        mode,
      } satisfies AppendTaskMessageInput);
      const turn = res.messages.reduce((max, m) => Math.max(max, m.turnNo), 1);
      // 只保留仍出现在可见消息中的轮次；编辑/重新生成替代的旧轮次不再展示。
      const visibleTurns = new Set(res.messages.map((m) => m.turnNo));
      const keepTurn = (t: number | undefined) => !visibleTurns.size || visibleTurns.has(t ?? 1);
      patch(taskId, {
        messages: res.messages,
        turn,
        steps: current.steps.filter((s) => keepTurn(s.turn)),
        deliverables: current.deliverables.filter((d) => keepTurn(d.turn)),
        approval: null,
        elicitation: null,
        resolved: null,
        error: undefined,
        status: res.task.status,
        prompt: res.messages.filter((m) => m.role === 'user').at(-1)?.content ?? current.prompt,
        running: true,
        streaming: null,
      });
      await attachStream(taskId, current.lastSeq);
    },

    async load(taskId) {
      try {
        const d = await getTask(taskId);
        const visibleTurns = new Set((d.messages ?? []).map((m) => m.turnNo));
        const loadedSteps: StepState[] = [];
        let turn = 1;
        for (const e of d.events ?? []) {
          if (e.eventType === 'task_started') {
            turn = Number((e.payload as Record<string, unknown>).turn ?? turn + 1) || turn;
          } else if (e.eventType === 'skill_invoked') {
            // 被编辑/重新生成替代的轮次仍留在审计流里，但不再进入当前会话时间线。
            if (visibleTurns.size && !visibleTurns.has(turn)) continue;
            loadedSteps.push({
              key: `${turn}:${e.skillRef ?? String(e.seqNo)}`,
              skillRef: e.skillRef ?? '',
              title: payloadText(e) || e.skillRef || '',
              status: 'success' as const,
              turn,
              evidence: (e.payload as Record<string, unknown>).evidence as StepState['evidence'],
            });
          }
        }
        const currentTurn = (d.messages ?? []).reduce((max, m) => Math.max(max, m.turnNo), 1);
        const replaySeq = Math.max(
          get().runs[taskId]?.lastSeq ?? 0,
          (d.events ?? []).reduce((max, e) => Math.max(max, e.seqNo), 0),
        );
        // 澄清追问：从审计事件重建「尚未回答的问题」，否则重启客户端后决策卡会消失。
        let pendingElicitation: ElicitationDto | null = null;
        for (const ev of d.events ?? []) {
          if (ev.eventType === 'elicitation_requested') {
            pendingElicitation = ((ev.payload as Record<string, unknown>).elicitation as ElicitationDto) ?? null;
          } else if (ev.eventType === 'elicitation_answered' || ev.eventType === 'task_started') {
            pendingElicitation = null;
          }
        }
        set((s) => {
          const cur = s.runs[taskId];
          // 服务端事件是已发生步骤的权威来源；本地预置的 SOP 预览只在还没有任何事件时保留。
          const steps = loadedSteps.length ? loadedSteps : (cur?.steps ?? []);
          const messages = d.messages?.length ? d.messages : (cur?.messages ?? []);
          const serverDeliverables = d.deliverables ?? [];
          // 流结束后以服务端为准（编辑/重新生成会减少旧轮产物）；运行中保留更完整的本地状态。
          const deliverables =
            serverDeliverables.length >= (cur?.deliverables.length ?? 0) || !cur?.running
              ? serverDeliverables
              : cur!.deliverables;
          const next: RunState = {
            taskId,
            employeeKey: d.employeeKey,
            status: d.status,
            steps,
            deliverables,
            approval: d.pendingApproval ?? null,
            elicitation: (d.events ?? []).length ? pendingElicitation : (cur?.elicitation ?? null),
            resolved: cur?.resolved ?? null,
            events: d.events ?? [],
            running: cur?.running ?? false,
            prompt:
              cur?.prompt ??
              messages.filter((m) => m.role === 'user').at(-1)?.content ??
              '',
            startedAt: d.createdAt,
            error: cur?.error,
            lastSeq: replaySeq,
            turn: currentTurn,
            messages,
            streaming: cur?.running ? (cur.streaming ?? null) : null,
            feedbacks: cur?.feedbacks ?? {},
          };
          return { runs: { ...s.runs, [taskId]: next } };
        });
        // 断点续传：仍处于执行/等待态的会话重新接上 SSE，从已收到的最大 seqNo 续拉，
        // 避免“关掉客户端再打开后任务停在半路、界面不再更新”。
        if (
          ['CREATED', 'RUNNING', 'RESUMING', 'SUSPENDED_WAITING_INPUT'].includes(d.status) &&
          !controllers.has(taskId)
        ) {
          void attachStream(taskId, replaySeq);
        }
      } catch {
        /* 任务可能已不存在，静默 */
      }
    },

    async answerElicitation(taskId, elicitationId, input) {
      const r = get().runs[taskId];
      if (!r?.elicitation) return;
      try {
        await answerElicitationApi(taskId, elicitationId, input);
      } catch (err) {
        patch(taskId, { error: describeError(err, '应答失败') });
        return;
      }
      patch(taskId, { elicitation: null, running: true, approval: null, resolved: null, error: undefined });
      void attachStream(taskId, get().runs[taskId]?.lastSeq ?? 0);
    },

    stop(taskId) {
      controllers.get(taskId)?.abort();
      patch(taskId, { running: false });
    },

    async decide(taskId, decision, comment) {
      const r = get().runs[taskId];
      if (!r?.approval) return;
      const current = r.approval;
      try {
        await decideApproval(current.id, decision, current.version, comment);
        patch(taskId, {
          approval: null,
          resolved: { approval: current, decision, comment },
          status: decision === 'approved' ? 'RESUMING' : 'REJECTED',
        });
        window.setTimeout(() => get().clearResolved(taskId), 2800);
        void get().load(taskId);
      } catch (err) {
        patch(taskId, { error: (err as Error).message || '审批失败' });
      }
    },

    async feedback(taskId, verdict, correction, meta) {
      try {
        await observe(taskId, verdict, correction, meta);
        if (meta?.deliverableId) {
          patch(taskId, (r) => ({
            feedbacks: { ...r.feedbacks, [meta.deliverableId!]: verdict },
          }));
        }
      } catch (err) {
        patch(taskId, { error: (err as Error).message || '反馈提交失败' });
      }
    },

    clearResolved(taskId) {
      patch(taskId, { resolved: null });
    },

    clearError(taskId) {
      patch(taskId, { error: undefined });
    },
  };
});

export function useRun(taskId: string | null | undefined): RunState | undefined {
  return useRunsStore((s) => (taskId ? s.runs[taskId] : undefined));
}