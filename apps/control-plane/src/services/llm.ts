import type { RoiCheckResult } from '../lib/roi.js';
import type { DuplicateResult } from './dify.js';
import type { AppConfig } from '../config.js';

export interface ReviewPromptInput {
  employeeName: string;
  personaIdentity: string;
  communication: string;
  mission: string;
  prompt: string;
  /** 之前轮次的用户/助手摘要；仅作参考，不是自由聊天上下文 */
  conversation?: string;
  /** 工作台级 agent.md / Skills / 约束 */
  workbenchContext?: string;
  extractedText: string;
  missingFiles: string[];
  duplicate: DuplicateResult;
  roi: RoiCheckResult;
}

export interface LlmReviewResult {
  content: string;
  /** 网关返回的命中缓存输入 token（无则为 0） */
  cachedTokens?: number;
  mock: boolean;
  model: string;
  promptTokens: number;
  completionTokens: number;
  costCny: number;
  note?: string;
}

function estimateTokens(text: string): number {
  return Math.max(1, Math.ceil(text.length / 4));
}

function buildPrompt(input: ReviewPromptInput): string {
  return [
    `你是${input.personaIdentity}。沟通风格：${input.communication}`,
    `岗位使命：${input.mission}`,
    '',
    ...(input.workbenchContext
      ? [`## 工作台上下文\n${input.workbenchContext.slice(0, 8000)}`, '']
      : []),
    '请基于以下材料生成结构化初审意见书（Markdown），必须包含：结论、材料完整性、ROI 合理性、历史重复度、需人工复核项。',
    '',
    ...(input.conversation
      ? [
          '## 历史会话（同一任务的前序轮次，供理解本轮修改要求）',
          '本轮是追问/修改，请在既有意见书基础上按「申报说明」调整，不要重复寒暄。',
          input.conversation.slice(0, 6000),
          '',
        ]
      : []),
    `## 申报说明\n${input.prompt}`,
    '',
    `## 申报材料文本\n${input.extractedText.slice(0, 12000)}`,
    '',
    `## 缺失材料\n${input.missingFiles.join('、') || '无'}`,
    '',
    `## 查重结果\n${JSON.stringify(input.duplicate.matches)}`,
    '',
    `## ROI 校验\n${JSON.stringify(input.roi)}`,
  ].join('\n');
}

function mockReview(input: ReviewPromptInput): string {
  const roi = input.roi;
  const dupLines =
    input.duplicate.matches.length === 0
      ? '- 未检索到相似历史课题。'
      : input.duplicate.matches
          .map(
            (m) =>
              `- ${m.projectCode}《${m.title}》（${m.department}/${m.year}）相似度 ${(
                m.score * 100
              ).toFixed(1)}%`,
          )
          .join('\n');
  const roiLines =
    roi.investmentWan === null
      ? '- 未识别到投资金额，需补充预算表。'
      : [
          `- 投资额：${roi.investmentWan} 万元`,
          `- 预期年收益：${roi.annualBenefitWan ?? '未识别'} 万元`,
          `- ROI：${roi.roiPercent ?? '未计算'}%`,
          `- 静态回收期：${roi.paybackMonths ?? '未计算'} 个月`,
        ].join('\n');
  const reviewItems = [
    ...input.missingFiles.map((m) => `- 补交材料：${m}`),
    ...roi.findings.filter((f) => f.severity !== 'info').map((f) => `- ROI：${f.message}`),
    ...input.duplicate.matches
      .filter((m) => m.score >= 0.35)
      .map((m) => `- 与 ${m.projectCode} 重复度较高，需人工确认差异化价值`),
  ];
  return [
    `# SF/DX 课题初审意见书`,
    '',
    `**结论：${roi.passed && input.missingFiles.length === 0 ? '建议进入立项评审' : '建议补充材料后复核'}**`,
    '',
    '## 一、材料完整性',
    input.missingFiles.length === 0
      ? '- 已读取全部申报材料。'
      : input.missingFiles.map((f) => `- 缺失/未读取：${f}`).join('\n'),
    '',
    '## 二、ROI 合理性',
    roiLines,
    `- 校验结论：${roi.passed ? '通过' : '未通过'}`,
    '',
    '## 三、历史重复度与路线图匹配',
    dupLines,
    '',
    '## 四、需人工复核项',
    reviewItems.length ? reviewItems.join('\n') : '- 暂无强制复核项，请评审会确认业务口径。',
    '',
    '> 本意见书由确定性 Mock 模型生成（LLM_BASE_URL 未配置），仅用于演示流程。',
  ].join('\n');
}


import { parseTaskPlan, type TaskPlan } from '../lib/agentPlan.js';

export interface StepPromptInput {
  employeeName: string;
  personaIdentity: string;
  communication: string;
  mission: string;
  step: string;
  skill: string;
  request: string;
  conversation?: string;
  workbenchContext?: string;
  /** 已抽取的材料正文（截断后传入） */
  materials?: string;
  /** 前序步骤产出的摘要 */
  prior?: string;
}

export interface StepResult {
  content: string;
  mock: boolean;
  model: string;
  promptTokens: number;
  completionTokens: number;
  costCny: number;
  /** 网关返回的命中缓存的输入 token（无则为 0） */
  cachedTokens: number;
  note?: string;
}

/** 网关失败原因的诊断文本：同时出现在正文与 note，避免静默降级。 */
function gatewayFailureHint(reason: string): string {
  const hint: string[] = [];
  if (/ECONNREFUSED|ENOTFOUND|ETIMEDOUT|EAI_AGAIN/i.test(reason)) {
    hint.push('（网络不可达：若服务运行在容器内，请确认容器能访问该地址，例如改用 host.docker.internal 或 host 网络）');
  }
  if (/\b40[13]\b/.test(reason)) hint.push('（鉴权失败：请检查网关 API Key 是否有效）');
  if (/\b404\b/.test(reason)) hint.push('（路径不存在：请确认 baseURL 以 /v1 结尾）');
  return hint.join('');
}

/** 把 fetch/Node 网络错误压成可读原因（含底层 cause 的 code），用于透出到界面。 */
function describeFetchError(err: unknown): string {
  const e = err as { message?: string; name?: string; cause?: { code?: string; message?: string } };
  const base = e?.message || String(err) || '未知错误';
  const code = e?.cause?.code || e?.cause?.message;
  const timeout = e?.name === 'TimeoutError' || /timeout/i.test(base);
  const parts = [base];
  if (code && !base.includes(code)) parts.push(code);
  if (timeout) parts.push('请求超时');
  return parts.join(' / ');
}

function mockStep(input: StepPromptInput, failure?: string): string {
  const reason = failure?.trim();
  return [
    `### ${input.step}`,
    '',
    `- 角色：${input.employeeName}（${input.personaIdentity}）`,
    `- 输入：${input.request.slice(0, 200) || '（空）'}`,
    input.prior ? `- 前序产出：\n${input.prior}` : '- 尚无前序产出',
    '',
    reason
      ? `> **模型调用失败**：${reason}${gatewayFailureHint(reason)}\n>\n> 下面是确定性占位内容，不是模型输出。修复网关后点「重新生成」。`
      : '> 模型网关未配置，本步骤输出为确定性占位；请在管理端「模型网关」配置后重新生成。',
  ].join('\n');
}

/**
 * 通用步骤生成：任何没写死专用 skill 的 SOP 步骤都走这里。
 * 这样 code-agent / office-agent / research-analyst 不再整步 skipped，而是按角色与步骤描述真正产出内容。
 */
export interface PlanPromptInput {
  employeeName: string;
  personaIdentity: string;
  mission: string;
  request: string;
  workbenchContext?: string;
  materials?: string;
  /** 之前轮次的对话历史：chat 分支直接据此回答，缺失即等于失忆 */
  conversation?: string;
  maxSteps: number;
}

export interface PlanResult {
  plan: TaskPlan;
  mock: boolean;
  model: string;
  promptTokens: number;
  completionTokens: number;
  costCny: number;
  cachedTokens: number;
  /** 降级时为真实失败原因，供界面透出 */
  note?: string;
}

/** 主 Agent 规划：判断任务类型与步骤；解析失败退化为单步，不阻断任务。 */
export async function planTask(
  config: AppConfig,
  input: PlanPromptInput,
  override?: { baseUrl: string | null; apiKey: string | null; model: string },
): Promise<PlanResult> {
  const baseUrl = override ? override.baseUrl : config.llmBaseUrl;
  const apiKey = override ? override.apiKey : config.llmApiKey;
  const model = override?.model ?? config.llmModel;
  const prompt = [
    `角色：${input.personaIdentity}`,
    `使命：${input.mission}`,
    input.workbenchContext ? `工作台约定：${input.workbenchContext}` : '',
    input.conversation ? `历史对话（用户与你的往轮原文，请据此保持记忆与口径一致）：\n${input.conversation}` : '',
    `用户诉求：${input.request}`,
    input.materials ? `材料摘录：${input.materials.slice(0, 4000)}` : '',
    '',
    '先判断任务类型，再给执行计划；只输出 JSON：',
    '{"type":"chat|build|sop","reply":"仅 chat 用","steps":[{"title":"","instruction":"","produce":"markdown|html","filename":""}]}',
    `最多 ${input.maxSteps} 步；要交付网页/HTML 时 produce=html 并给 filename。`,
  ]
    .filter(Boolean)
    .join('\n');
  if (baseUrl) {
    try {
      const res = await fetch(`${baseUrl.replace(/\/$/, '')}/chat/completions`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}),
        },
        body: JSON.stringify({
          model,
          temperature: 0,
          max_tokens: 900,
          messages: [
            { role: 'system', content: '你是任务规划器，只输出可解析的 JSON。' },
            { role: 'user', content: prompt },
          ],
        }),
        signal: AbortSignal.timeout(config.llmTimeoutMs),
      });
      if (!res.ok) throw new Error(`LLM gateway ${res.status}`);
      const json = (await res.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
        usage?: { prompt_tokens?: number; completion_tokens?: number; prompt_tokens_details?: { cached_tokens?: number } };
      };
      const text = json.choices?.[0]?.message?.content ?? '';
      const promptTokens = json.usage?.prompt_tokens ?? estimateTokens(prompt);
      const completionTokens = json.usage?.completion_tokens ?? estimateTokens(text);
      const costCny =
        (promptTokens / 1000) * config.llmCostPer1kPromptCny +
        (completionTokens / 1000) * config.llmCostPer1kCompletionCny;
      return {
        plan: parseTaskPlan(text, input.maxSteps),
        mock: false,
        model,
        promptTokens,
        completionTokens,
        costCny: Math.round(costCny * 1_000_000) / 1_000_000,
        cachedTokens: json.usage?.prompt_tokens_details?.cached_tokens ?? 0,
      };
    } catch (err) {
      // 不静默：把真实原因带到上层与日志，便于定位
      const reason = describeFetchError(err);
      console.warn(`[llm] planTask 失败，退化为单步：${reason}`);
      return {
        plan: parseTaskPlan('', input.maxSteps),
        mock: true,
        model: 'mock-deterministic-v1',
        promptTokens: 0,
        completionTokens: 0,
        costCny: 0,
        cachedTokens: 0,
        note: `规划阶段模型调用失败：${reason}`,
      };
    }
  }
  return {
    plan: parseTaskPlan('', input.maxSteps),
    mock: true,
    model: 'mock-deterministic-v1',
    promptTokens: 0,
    completionTokens: 0,
    costCny: 0,
    cachedTokens: 0,
    note: 'LLM 网关未配置（LLM_BASE_URL 为空），使用确定性占位',
  };
}

export async function generateStep(
  config: AppConfig,
  input: StepPromptInput,
  override?: { baseUrl: string | null; apiKey: string | null; model: string },
  onToken?: (text: string) => void,
): Promise<StepResult> {
  const baseUrl = override ? override.baseUrl : config.llmBaseUrl;
  const apiKey = override ? override.apiKey : config.llmApiKey;
  const model = override?.model ?? config.llmModel;
  const prompt = [
    `# 角色\n${input.personaIdentity}\n沟通风格：${input.communication}\n使命：${input.mission}`,
    `# 当前步骤\n${input.step}（技能 ${input.skill}）`,
    input.workbenchContext ? `# 工作台约定\n${input.workbenchContext}` : '',
    input.conversation ? `# 历史对话\n${input.conversation}` : '',
    `# 用户诉求\n${input.request || '（未提供）'}`,
    input.materials ? `# 材料摘录\n${input.materials}` : '',
    input.prior ? `# 前序产出\n${input.prior}` : '',
    '# 输出要求\n直接给出本步骤的可交付内容（Markdown），结论先行；不要复述指令，不要编造未提供的材料；信息不足时明确写「需人工复核」。',
  ]
    .filter(Boolean)
    .join('\n\n');
  if (baseUrl) {
    try {
      // 有订阅者时走流式，边生成边推送 token；不支持流式的网关会在下面 catch 回退 mock。
      if (onToken) {
        return await streamStep(config, baseUrl, apiKey, model, prompt, onToken);
      }
      const res = await fetch(`${baseUrl.replace(/\/$/, '')}/chat/completions`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}),
        },
        body: JSON.stringify({
          model,
          temperature: 0.2,
          max_tokens: 1800,
          messages: [
            { role: 'system', content: `你是${input.employeeName}，按步骤交付企业级文档。` },
            { role: 'user', content: prompt },
          ],
        }),
        signal: AbortSignal.timeout(config.llmTimeoutMs),
      });
      if (!res.ok) throw new Error(`LLM gateway ${res.status}`);
      const json = (await res.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
        usage?: {
          prompt_tokens?: number;
          completion_tokens?: number;
          prompt_tokens_details?: { cached_tokens?: number };
        };
      };
      const content = json.choices?.[0]?.message?.content;
      if (!content) throw new Error('LLM gateway returned empty content');
      const promptTokens = json.usage?.prompt_tokens ?? estimateTokens(prompt);
      const completionTokens = json.usage?.completion_tokens ?? estimateTokens(content);
      const cachedTokens = json.usage?.prompt_tokens_details?.cached_tokens ?? 0;
      const costCny =
        (promptTokens / 1000) * config.llmCostPer1kPromptCny +
        (completionTokens / 1000) * config.llmCostPer1kCompletionCny;
      return {
        content,
        mock: false,
        model,
        promptTokens,
        completionTokens,
        costCny: Math.round(costCny * 1_000_000) / 1_000_000,
        cachedTokens,
      };
    } catch (err) {
      const reason = describeFetchError(err);
      console.error(`[llm] generateStep 失败，回退占位：${reason}`);
      const content = mockStep(input, reason);
      onToken?.(content);
      return {
        content,
        mock: true,
        model: 'mock-deterministic-v1',
        promptTokens: estimateTokens(prompt),
        completionTokens: estimateTokens(content),
        costCny: 0,
        cachedTokens: 0,
        note: `LLM 调用失败：${reason}`,
      };
    }
  }
  const content = mockStep(input);
  onToken?.(content);
  return {
    content,
    mock: true,
    model: 'mock-deterministic-v1',
    promptTokens: 0,
    completionTokens: 0,
    costCny: 0,
    cachedTokens: 0,
    note: 'LLM 网关未配置（LLM_BASE_URL 为空），使用确定性占位',
  };
}

/** 流式步骤生成：解析 OpenAI 兼容 SSE，逐段回调；用量取末尾 usage 块，缺省按文本估算。 */
async function streamStep(
  config: AppConfig,
  baseUrl: string,
  apiKey: string | null,
  model: string,
  prompt: string,
  onToken: (text: string) => void,
): Promise<StepResult> {
  const res = await fetch(`${baseUrl.replace(/\/$/, '')}/chat/completions`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}),
    },
    body: JSON.stringify({
      model,
      temperature: 0.2,
      max_tokens: 1800,
      stream: true,
      stream_options: { include_usage: true },
      messages: [
        { role: 'system', content: '你是企业级文档生成助手，按步骤交付内容。' },
        { role: 'user', content: prompt },
      ],
    }),
    signal: AbortSignal.timeout(config.llmTimeoutMs),
  });
  if (!res.ok || !res.body) throw new Error(`LLM gateway ${res.status}`);

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let content = '';
  let usage: {
    prompt_tokens?: number;
    completion_tokens?: number;
    prompt_tokens_details?: { cached_tokens?: number };
  } = {};
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let boundary = buffer.indexOf('\n\n');
    while (boundary >= 0) {
      const block = buffer.slice(0, boundary);
      buffer = buffer.slice(boundary + 2);
      for (const line of block.split('\n')) {
        const trimmed = line.trim();
        if (!trimmed.startsWith('data:')) continue;
        const data = trimmed.slice(5).trim();
        if (!data || data === '[DONE]') continue;
        try {
          const json = JSON.parse(data) as {
            choices?: Array<{ delta?: { content?: string } }>;
            usage?: typeof usage;
          };
          const delta = json.choices?.[0]?.delta?.content;
          if (delta) {
            content += delta;
            onToken(delta);
          }
          if (json.usage) usage = json.usage;
        } catch {
          // 忽略 keep-alive / 非 JSON 片段
        }
      }
      boundary = buffer.indexOf('\n\n');
    }
  }
  if (!content) throw new Error('LLM gateway returned empty content');
  const promptTokens = usage.prompt_tokens ?? estimateTokens(prompt);
  const completionTokens = usage.completion_tokens ?? estimateTokens(content);
  const cachedTokens = usage.prompt_tokens_details?.cached_tokens ?? 0;
  const costCny =
    (promptTokens / 1000) * config.llmCostPer1kPromptCny +
    (completionTokens / 1000) * config.llmCostPer1kCompletionCny;
  return {
    content,
    mock: false,
    model,
    promptTokens,
    completionTokens,
    costCny: Math.round(costCny * 1_000_000) / 1_000_000,
    cachedTokens,
  };
}

export async function generateReview(
  config: AppConfig,
  input: ReviewPromptInput,
  override?: { baseUrl: string | null; apiKey: string | null; model: string },
): Promise<LlmReviewResult> {
  const prompt = buildPrompt(input);
  const baseUrl = override ? override.baseUrl : config.llmBaseUrl;
  const apiKey = override ? override.apiKey : config.llmApiKey;
  const model = override?.model ?? config.llmModel;
  if (baseUrl) {
    try {
      const res = await fetch(`${baseUrl.replace(/\/$/, '')}/chat/completions`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}),
        },
        body: JSON.stringify({
          model,
          temperature: 0,
          max_tokens: 1800,
          messages: [
            { role: 'system', content: '你是企业内网 SF/DX 课题初审员，输出严谨的 Markdown 意见书。' },
            { role: 'user', content: prompt },
          ],
        }),
        signal: AbortSignal.timeout(config.llmTimeoutMs),
      });
      if (!res.ok) throw new Error(`LLM gateway ${res.status}`);
      const json = (await res.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
        usage?: {
          prompt_tokens?: number;
          completion_tokens?: number;
          prompt_tokens_details?: { cached_tokens?: number };
        };
      };
      const content = json.choices?.[0]?.message?.content;
      if (!content) throw new Error('LLM gateway returned empty content');
      const promptTokens = json.usage?.prompt_tokens ?? estimateTokens(prompt);
      const completionTokens = json.usage?.completion_tokens ?? estimateTokens(content);
      const costCny =
        (promptTokens / 1000) * config.llmCostPer1kPromptCny +
        (completionTokens / 1000) * config.llmCostPer1kCompletionCny;
      return {
        content,
        mock: false,
        model,
        promptTokens,
        completionTokens,
        cachedTokens: json.usage?.prompt_tokens_details?.cached_tokens ?? 0,
        costCny: Math.round(costCny * 1_000_000) / 1_000_000,
      };
    } catch (err) {
      const content = mockReview(input);
      return {
        content,
        mock: true,
        model: 'mock-deterministic-v1',
        promptTokens: estimateTokens(prompt),
        completionTokens: estimateTokens(content),
        costCny: 0,
        note: `LLM 调用失败，回退确定性 mock：${(err as Error).message}`,
      };
    }
  }
  const content = mockReview(input);
  return {
    content,
    mock: true,
    model: 'mock-deterministic-v1',
    promptTokens: estimateTokens(prompt),
    completionTokens: estimateTokens(content),
    costCny: 0,
    note: 'LLM 网关未配置，使用确定性 mock 模型（可在管理端「模型网关」在线配置）',
  };
}
