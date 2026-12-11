/**
 * DSH 内核执行路径（M1：只读对话）。
 *
 * 与 runPlanned 并列、互斥：runTask 在 genericManifest 分支上先看内核开关，
 * 命中则走这里，否则走原有规划循环（保证开关关闭时行为与 v1.7 完全一致）。
 *
 * M1 边界：
 *  - 工具白名单为空，模型只能对话，不产生任何副作用；
 *  - 沙箱固定 read-only；
 *  - 成本按 token 计数直接展示，不折算金额；
 *  - DSH 原始事件全量落 session_events，映射只作为投影视图。
 */
import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Deliverable, RoleManifest } from '@agentdesk/shared-types';
import type { AppConfig } from '../config.js';
import { buildDshPatch, findExternalHosts, M1_ALLOWED_GROUPS } from '../lib/dshProfile.js';
import { DshSession } from './dshRuntime.js';

/** 传给 DSH 的凭证环境变量名；明文只进子进程 env，不落配置文件。 */
export const DSH_API_KEY_ENV = 'INTRANET_LLM_API_KEY';

export interface DshKernelConfig {
  /** dsh 的 node 入口（lib/bin.js） */
  binPath: string;
  /** 隔离的 DSH_HOME */
  dshHome: string;
  /** patch 落盘目录（运行时生成，不入库） */
  patchDir: string;
  /** 会话工作目录（沙箱根） */
  cwd: string;
}

export interface DshBudgetRates {
  promptPer1kCny: number;
  completionPer1kCny: number;
}

export interface DshKernelInput {
  config: AppConfig;
  kernel: DshKernelConfig;
  manifest: RoleManifest;
  /** 用户本轮诉求 */
  prompt: string;
  /** 之前轮次的对话摘要 */
  conversation: string;
  /** 工作台约定 */
  workbenchContext: string;
  /** 解析后的网关配置 */
  llm: { baseUrl: string | null; apiKey: string | null; model: string };
  /** 剩余预算与折算费率；remainingCny <= 0 时调用方应直接拦截，不应进入内核 */
  budget: { remainingCny: number; rates: DshBudgetRates };
}

/** 按 token 用量与配置费率折算成本（与规划循环同一口径）。 */
export function dshUsageCostCny(
  inputTokens: number,
  outputTokens: number,
  rates: DshBudgetRates,
): number {
  const cost =
    (inputTokens / 1000) * rates.promptPer1kCny + (outputTokens / 1000) * rates.completionPer1kCny;
  return Math.round(cost * 1_000_000) / 1_000_000;
}

/**
 * 剩余预算：任务级覆盖优先，其次 manifest 默认值，最后兜底 3 元（与 runPlanned 一致）。
 * 返回负数表示已超支。
 */
export function remainingDshBudgetCny(
  overrideCny: number | null | undefined,
  manifestCapCny: number | null | undefined,
  spentCny: number,
): number {
  const cap = overrideCny ?? manifestCapCny ?? 3;
  return Math.round((cap - spentCny) * 1_000_000) / 1_000_000;
}

export interface DshKernelResult {
  ok: boolean;
  /** 面向用户的最终回复 */
  text: string;
  /** 推理过程 */
  reasoning: string;
  /** token 用量（直接展示，不折算金额） */
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  /** DSH 原始事件（供调用方全量落审计） */
  events: Array<{ type: string; data: Record<string, unknown>; raw: Record<string, unknown> }>;
  /** 是否因预算越线被中止 */
  budgetExceeded: boolean;
  /** 按 token 折算的估算成本（人民币） */
  costCny: number;
  /** 失败原因 */
  error?: string;
  /** 实际使用的模型 */
  model: string;
}

/** M1 提示词：只读对话，明确禁止声称已执行动作。 */
export function buildM1Prompt(input: DshKernelInput): string {
  const m = input.manifest;
  return [
    `# 角色\n${m.persona?.identity ?? m.name}\n沟通风格：${m.persona?.communication ?? '结论先行'}\n使命：${m.mission ?? ''}`,
    input.workbenchContext ? `# 工作台约定\n${input.workbenchContext}` : '',
    input.conversation ? `# 历史对话\n${input.conversation}` : '',
    `# 用户诉求\n${input.prompt || '（未提供）'}`,
    [
      '# 本轮边界',
      '你处于只读对话模式：没有可用的文件、命令或网络工具。',
      '请直接回答用户，不要声称已读取文件、已执行命令或已修改任何内容。',
      '信息不足时明确说明需要用户补充什么，不要编造。',
    ].join('\n'),
  ]
    .filter(Boolean)
    .join('\n\n');
}

/** 生成并落盘 profile patch，返回路径；越界主机直接拒绝。 */
export function preparePatch(input: DshKernelInput): string {
  if (!input.llm.baseUrl) {
    throw new Error('模型网关未配置，无法启动 DSH 内核');
  }
  const patch = buildDshPatch({
    baseUrl: input.llm.baseUrl,
    model: input.llm.model,
    apiKeyEnv: DSH_API_KEY_ENV,
    allowedGroups: M1_ALLOWED_GROUPS,
  });
  const external = findExternalHosts(patch);
  if (external.length) {
    throw new Error(`DSH profile 含非内网主机，拒绝启动：${external.join(', ')}`);
  }
  mkdirSync(input.kernel.patchDir, { recursive: true });
  const file = path.join(input.kernel.patchDir, `dsh-${randomUUID()}.patch.yml`);
  writeFileSync(file, patch, 'utf8');
  return file;
}

/** 跑一轮 DSH 只读对话。 */
export async function runDshKernel(input: DshKernelInput): Promise<DshKernelResult> {
  const model = input.llm.model;
  if (!input.llm.apiKey) {
    return {
      ok: false,
      text: '',
      reasoning: '',
      inputTokens: 0,
      outputTokens: 0,
      totalTokens: 0,
      events: [],
      budgetExceeded: false,
      costCny: 0,
      error: '模型网关 API Key 未配置',
      model,
    };
  }

  let patchPath: string;
  try {
    patchPath = preparePatch(input);
  } catch (err) {
    return {
      ok: false,
      text: '',
      reasoning: '',
      inputTokens: 0,
      outputTokens: 0,
      totalTokens: 0,
      events: [],
      budgetExceeded: false,
      costCny: 0,
      error: (err as Error).message,
      model,
    };
  }

  const session = new DshSession({
    binPath: input.kernel.binPath,
    patchPath,
    dshHome: input.kernel.dshHome,
    cwd: input.kernel.cwd,
    apiKeyEnv: DSH_API_KEY_ENV,
    apiKey: input.llm.apiKey,
    provider: 'intranet',
    model,
    timeoutMs: input.config.llmTimeoutMs,
    budget: {
      maxCostCny: input.budget.remainingCny,
      promptPer1kCny: input.budget.rates.promptPer1kCny,
      completionPer1kCny: input.budget.rates.completionPer1kCny,
    },
  });

  const result = await session.run(buildM1Prompt(input));
  return {
    ok: result.ok,
    text: result.text,
    reasoning: result.reasoning,
    inputTokens: result.inputTokens,
    outputTokens: result.outputTokens,
    totalTokens: result.totalTokens,
    events: result.events,
    budgetExceeded: result.budgetExceeded,
    costCny: dshUsageCostCny(result.inputTokens, result.outputTokens, input.budget.rates),
    ...(result.error ? { error: result.error } : {}),
    model,
  };
}

/** 把 DSH 回复包成交付物（与现有 deliverables 语义对齐）。 */
export function toDeliverable(text: string, turn: number): Deliverable {
  return {
    id: randomUUID(),
    kind: 'markdown',
    title: '回答',
    content: text,
    stepRef: 'dsh:agent',
    turn,
  };
}
