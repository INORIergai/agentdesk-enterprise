/**
 * 任务计划（纯逻辑）：让主 Agent 先判断「这是什么任务、要几步、每步产什么」，
 * 再由循环逐步执行。解析失败时退化为单步执行，绝不因为模型格式问题卡死任务。
 */

export type PlanType = 'chat' | 'build' | 'sop';
export type ProduceKind = 'markdown' | 'html';

export interface PlanStep {
  title: string;
  instruction: string;
  produce: ProduceKind;
  /** 需要落文件时的文件名（html 必填，markdown 可选） */
  filename?: string;
}

export interface TaskPlan {
  type: PlanType;
  /** chat 类型直接回复的内容 */
  reply?: string;
  steps: PlanStep[];
  /** 计划来源：llm=模型给出，fallback=解析失败退化 */
  source: 'llm' | 'fallback';
}

export const MAX_PLAN_STEPS = 8;

function coerceProduce(v: unknown): ProduceKind {
  return v === 'html' ? 'html' : 'markdown';
}

function coerceStep(raw: unknown, index: number): PlanStep | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;
  const title = typeof o.title === 'string' && o.title.trim() ? o.title.trim() : `步骤 ${index + 1}`;
  const instruction =
    typeof o.instruction === 'string' && o.instruction.trim()
      ? o.instruction.trim()
      : typeof o.instruction === 'string'
        ? o.instruction
        : title;
  const produce = coerceProduce(o.produce);
  const filename =
    typeof o.filename === 'string' && o.filename.trim()
      ? o.filename.trim().replace(/[\\/:*?"<>|]/g, '-').slice(0, 120)
      : undefined;
  return { title: title.slice(0, 120), instruction, produce, ...(filename ? { filename } : {}) };
}

/** 从模型输出中解析计划：容忍 ```json 包裹、前后寒暄，取第一个完整 JSON 对象。 */
export function parseTaskPlan(raw: string, maxSteps = MAX_PLAN_STEPS): TaskPlan {
  const fallback = (): TaskPlan => ({
    type: 'sop',
    steps: [{ title: '执行任务', instruction: '', produce: 'markdown' }],
    source: 'fallback',
  });
  if (!raw) return fallback();
  const start = raw.indexOf('{');
  const end = raw.lastIndexOf('}');
  if (start < 0 || end <= start) return fallback();
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw.slice(start, end + 1));
  } catch {
    return fallback();
  }
  if (!parsed || typeof parsed !== 'object') return fallback();
  const o = parsed as Record<string, unknown>;
  const type: PlanType = o.type === 'chat' || o.type === 'build' || o.type === 'sop' ? o.type : 'sop';
  const reply = typeof o.reply === 'string' && o.reply.trim() ? o.reply.trim() : undefined;
  const rawSteps = Array.isArray(o.steps) ? o.steps : [];
  const steps = rawSteps
    .slice(0, maxSteps)
    .map((s, i) => coerceStep(s, i))
    .filter((s): s is PlanStep => Boolean(s));
  if (type === 'chat' && !reply && !steps.length) return fallback();
  if (!steps.length && type !== 'chat') return fallback();
  return { type, ...(reply ? { reply } : {}), steps, source: 'llm' };
}

/** 计划可执行步数 = min(计划步数, 运行时循环上限)；chat 类型也要占一次调用。 */
export function planBudget(plan: TaskPlan, loopCap: number): number {
  const steps = plan.type === 'chat' ? 1 : plan.steps.length;
  return Math.max(1, Math.min(steps, loopCap));
}
