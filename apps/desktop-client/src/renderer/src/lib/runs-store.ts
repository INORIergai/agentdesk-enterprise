import { create } from 'zustand';
import type {
  ApprovalDto,
  Deliverable,
  RoleManifest,
  SessionEventDto,
  StreamEvent,
} from '@agentdesk/shared-types';
import { createTask, decideApproval, getTask, observe, streamTask } from './backend';
import { buildSopSteps, mergeStepEvent } from './sop';
import type { FeedbackVerdict, StepState } from '../components/workbench-parts';
import type { WorkbenchConfig } from './workbench-store';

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
  resolved: ResolvedDecision | null;
  events: SessionEventDto[];
  running: boolean;
  prompt: string;
  startedAt: string;
  error?: string;
  /** 按交付物 id 记录已提交的反馈，避免重复提交并即时回显 */
  feedbacks: Record<string, FeedbackVerdict>;
}

export interface StartArgs {
  employeeKey: string;
  prompt: string;
  files: Array<{ name: string; path: string; text?: string }>;
  config: WorkbenchConfig;
  manifest?: RoleManifest;
}

const controllers = new Map<string, AbortController>();

function isTerminal(status: string): boolean {
  return status === 'COMPLETED' || status === 'FAILED' || status === 'REJECTED' || status === 'CANCELLED';
}

function payloadText(e: SessionEventDto): string {
  const p = e.payload as Record<string, unknown>;
  const v = p.title ?? p.detail ?? p.summary;
  return typeof v === 'string' && v ? v : (e.skillRef ?? '');
}

/** 把工作台级 agent.md / skills / 约束注入任务 prompt，使多工作台具备不同人格与边界。 */
export function buildTaskContext(config: WorkbenchConfig): string {
  const parts: string[] = [];
  if (config.agentMd.trim()) parts.push(`# agent.md（工作台级指令）\n${config.agentMd.trim()}`);
  if (config.skillKeys.length) parts.push(`启用的 Skills：${config.skillKeys.join('、')}`);
  parts.push(`执行约束：循环上限 ${config.maxLoops} 次，单任务预算上限 ¥${config.budgetCny}`);
  return parts.join('\n\n');
}

interface RunsStore {
  runs: Record<string, RunState>;
  start: (args: StartArgs) => Promise<string | null>;
  load: (taskId: string) => Promise<void>;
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
    if (ev.type === 'step') {
      patch(taskId, (r) => ({ steps: mergeStepEvent(r.steps, ev) }));
    } else if (ev.type === 'deliverable') {
      patch(taskId, (r) =>
        r.deliverables.some((d) => d.id === ev.deliverable.id)
          ? {}
          : { deliverables: [...r.deliverables, ev.deliverable] },
      );
    } else if (ev.type === 'approval') {
      patch(taskId, { approval: ev.approval, status: 'SUSPENDED_WAITING_APPROVAL' });
    } else if (ev.type === 'status') {
      patch(taskId, { status: ev.status });
      if (isTerminal(ev.status)) ac.abort();
    }
  }

  async function attachStream(taskId: string): Promise<void> {
    const ac = new AbortController();
    controllers.set(taskId, ac);
    patch(taskId, { running: true });
    try {
      await streamTask(
        taskId,
        (ev) => handleEvent(taskId, ev, ac),
        ac.signal,
      );
    } catch (err) {
      if ((err as Error).name !== 'AbortError') {
        patch(taskId, { error: (err as Error).message || '任务执行失败' });
      }
    } finally {
      controllers.delete(taskId);
      patch(taskId, { running: false });
      void get().load(taskId);
    }
  }

  return {
    runs: {},

    async start(args) {
      const context = buildTaskContext(args.config);
      const prompt = args.prompt.trim();
      const fullPrompt = context ? `${context}\n\n---\n\n${prompt}` : prompt;
      const task = await createTask({
        employeeKey: args.employeeKey,
        inputFiles: args.files,
        prompt: fullPrompt,
      });
      const id = task.id;
      set((s) => ({
        runs: {
          ...s.runs,
          [id]: {
            taskId: id,
            employeeKey: args.employeeKey,
            status: 'CREATED',
            steps: buildSopSteps(args.manifest),
            deliverables: [],
            approval: null,
            resolved: null,
            events: [],
            running: true,
            prompt,
            startedAt: new Date().toISOString(),
            feedbacks: {},
          },
        },
      }));
      await attachStream(id);
      return id;
    },

    async load(taskId) {
      try {
        const d = await getTask(taskId);
        const stepEvents = (d.events ?? []).filter((e) => e.eventType === 'skill_invoked');
        const loadedSteps: StepState[] = stepEvents.map((e) => ({
          key: e.skillRef ?? String(e.seqNo),
          skillRef: e.skillRef ?? '',
          title: payloadText(e) || e.skillRef || '',
          status: 'success' as const,
          evidence: (e.payload as Record<string, unknown>).evidence as StepState['evidence'],
        }));
        set((s) => {
          const cur = s.runs[taskId];
          const steps = cur && cur.steps.length ? cur.steps : loadedSteps;
          const next: RunState = {
            taskId,
            employeeKey: d.employeeKey,
            status: d.status,
            steps,
            deliverables: cur?.deliverables.length ? cur.deliverables : (d.deliverables ?? []),
            approval: d.pendingApproval ?? cur?.approval ?? null,
            resolved: cur?.resolved ?? null,
            events: d.events ?? [],
            running: cur?.running ?? false,
            prompt: cur?.prompt ?? '',
            startedAt: d.createdAt,
            error: cur?.error,
            feedbacks: cur?.feedbacks ?? {},
          };
          return { runs: { ...s.runs, [taskId]: next } };
        });
      } catch {
        /* 任务可能已不存在，静默 */
      }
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