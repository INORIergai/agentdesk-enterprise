/**
 * 澄清追问的判定口径（确定性，不依赖 LLM）：
 * 查重结果落在灰区、或前两名过于接近时，系统不该替用户拍板“是不是重复立项”，
 * 于是挂起一次结构化追问，把口径决定权交回业务侧，并留痕。
 */
import type { ElicitationKind, ElicitationOption } from '@agentdesk/shared-types';

export interface DuplicateCandidate {
  projectCode: string;
  title: string;
  department: string;
  year: number;
  /** 0..1 的相似度 */
  score: number;
}

export interface ClarifyPlan {
  needed: boolean;
  reason: string;
  /** 未生成 id/taskId/createdAt：由引擎在落库时补齐 */
  elicitation?: {
    kind: ElicitationKind;
    title: string;
    prompt: string;
    source: string;
    options: ElicitationOption[];
    allowOther: boolean;
  };
}

/** 相似度灰区：低于下界视为不相似，高于上界视为明确重复。 */
export const GRAY_ZONE_LOW = 0.6;
export const GRAY_ZONE_HIGH = 0.9;
/** 前两名差距小于 5 个百分点时，判定为“技术上分不开”。 */
export const TOP_GAP = 0.05;
/** 桩查重的最低实质重合度：低于它连“疑似重复”都谈不上，不必打扰用户。 */
export const STUB_MIN_SCORE = 0.15;

export const CLARIFY_SOURCE = 'mcp:dify-workflow:sfdx-kb-search';

function pct(score: number): number {
  return Math.round(score * 100);
}

export const CLARIFY_OPTIONS: ElicitationOption[] = [
  {
    value: 'treat-new',
    label: '视为新课题',
    description: '按新立项继续初审，查重结论写进意见书',
    recommended: true,
  },
  {
    value: 'confirm-duplicate',
    label: '认定为重复立项',
    description: '按重复备案处理，不给立项建议',
  },
  {
    value: 'manual-review',
    label: '标注需人工复核',
    description: '照常出意见书，把查重结论列为人工复核项',
  },
];

export function decideDuplicateClarification(
  matches: readonly DuplicateCandidate[],
  opts: { alreadyAnswered?: boolean; stubUnverified?: boolean } = {},
): ClarifyPlan {
  if (opts.alreadyAnswered) return { needed: false, reason: '本轮口径已澄清' };
  const top = matches[0];
  if (!top) return { needed: false, reason: '历史课题库无相似项目，无需澄清' };
  const second = matches[1];
  const nearTie = second !== undefined && top.score - second.score < TOP_GAP && top.score >= GRAY_ZONE_LOW;
  const grayZone = top.score >= GRAY_ZONE_LOW && top.score < GRAY_ZONE_HIGH;
  // 桩查重（未接入企业知识库）不足以直接定性重复立项：有实质重合时也要请业务确认口径。
  const stubUnverified = Boolean(opts.stubUnverified) && top.score >= STUB_MIN_SCORE;
  if (!nearTie && !grayZone && !stubUnverified) return { needed: false, reason: '相似度判定明确' };

  const head = `「${top.projectCode} ${top.title}」相似度 ${pct(top.score)}%`;
  const secondLine = second
    ? `，另有「${second.projectCode} ${second.title}」${pct(second.score)}%`
    : '';
  return {
    needed: true,
    reason: nearTie
      ? `前两名相似度差距仅 ${pct(top.score - second!.score)} 个百分点`
      : grayZone
        ? `最高相似度 ${pct(top.score)}% 落在灰区（${pct(GRAY_ZONE_LOW)}%–${pct(GRAY_ZONE_HIGH)}%）`
        : '查重连接器未配置，当前为内置桩结果，需确认口径',
    elicitation: {
      kind: 'single',
      title: '查重口径需要确认',
      prompt: `历史课题库中${head}${secondLine}${opts.stubUnverified ? '（当前为内置桩结果，尚未接入企业知识库）' : ''}。请确认本次申报的查重口径，确认后会沿用同一轮 SOP 继续出意见书。`,
      source: CLARIFY_SOURCE,
      options: CLARIFY_OPTIONS,
      allowOther: true,
    },
  };
}

/** 把用户口径折算成一句话，注入报告生成的上下文（审计与可解释都需要）。 */
export function clarificationContext(answer?: { value?: string; text?: string } | null): string {
  if (!answer) return '';
  const picked = CLARIFY_OPTIONS.find((o) => o.value === answer.value);
  const parts = [picked ? `查重口径：${picked.label}` : answer.value ? `查重口径：${answer.value}` : '', answer.text ?? '']
    .filter(Boolean)
    .join('｜');
  return parts ? `澄清回答：${parts}` : '';
}
