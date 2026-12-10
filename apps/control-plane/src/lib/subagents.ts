/**
 * 子 Agent 模板与委派契约（纯逻辑，可单测）。
 *
 * v1 只开放只读角色 explore / verifier：
 *  - 独立上下文：子 Agent 只拿到「目标 + 物料投影」，拿不到父任务完整对话与原始文件正文；
 *  - 只读工具：allowlist 之外一律拒绝（尤其是任何写/CLI/网络工具）；
 *  - 只回传结构化结论：摘要 + 依据 + 缺口，原始日志不进父会话。
 */

export type SubagentTemplate = 'explore' | 'worker' | 'verifier';
export type ReadOnlyTemplate = 'explore' | 'verifier';

export interface SubagentSpec {
  id: SubagentTemplate;
  name: string;
  readOnly: boolean;
  allowTools: string[];
  maxLoops: number;
  budgetCny: number;
}

export const SUBAGENT_SPECS: Record<ReadOnlyTemplate, SubagentSpec> = {
  explore: {
    id: 'explore',
    name: '探测员（只读）',
    readOnly: true,
    allowTools: ['filesystem.read', 'grep', 'glob', 'kb.search'],
    maxLoops: 6,
    budgetCny: 1,
  },
  verifier: {
    id: 'verifier',
    name: '验收员（只读）',
    readOnly: true,
    allowTools: ['filesystem.read', 'grep', 'tests.run'],
    maxLoops: 5,
    budgetCny: 1,
  },
};

/** 只读委派只接受这两个模板；worker 需要父任务显式授权，v1 直接拒绝。 */
export function assertDelegatable(template: string): ReadOnlyTemplate {
  if (template === 'explore' || template === 'verifier') return template;
  throw new Error(`子 Agent 模板 ${template} 当前不允许委派（v1 仅支持 explore / verifier 只读委派）`);
}

/** 子 Agent 的工具调用必须落在模板 allowlist 内，且不允许任何写/CLI 能力。 */
export function assertToolAllowedForSubagent(
  template: ReadOnlyTemplate,
  toolRef: string,
): { allowed: boolean; reason: string } {
  const spec = SUBAGENT_SPECS[template];
  if (/write|delete|exec|shell|spawn/i.test(toolRef)) {
    return { allowed: false, reason: `子 Agent ${template} 为只读，禁止写/执行类工具 ${toolRef}` };
  }
  const allowed = spec.allowTools.some((t) => toolRef === t || toolRef.startsWith(`${t}.`));
  return allowed
    ? { allowed: true, reason: '在模板 allowlist 内' }
    : { allowed: false, reason: `工具 ${toolRef} 不在子 Agent ${template} 的 allowlist 内` };
}

export interface ExploreProjection {
  /** 只给文件名，不给路径与正文 */
  fileNames: string[];
  missingFileNames: string[];
  /** 查重只给 top3 的「编号 + 标题 + 相似度」，不给完整摘要 */
  matches: Array<{ projectCode: string; title: string; score: number }>;
  alignment: string[];
}

export interface ExplorePack {
  summary: string;
  basis: string[];
  gaps: string[];
}

/** 把父任务物料压缩成证据包：父会话只看到这一段，看不到子 Agent 的原始读取轨迹。 */
export function explore(input: ExploreProjection): ExplorePack {
  const basis: string[] = [];
  const gaps: string[] = [];
  if (input.fileNames.length) basis.push(`已读取 ${input.fileNames.length} 份材料：${input.fileNames.join('、')}`);
  else gaps.push('没有任何材料被读取');
  if (input.missingFileNames.length) gaps.push(`材料缺失 ${input.missingFileNames.length} 份：${input.missingFileNames.join('、')}`);
  if (input.matches.length) {
    const top = input.matches[0]!;
    basis.push(`最相似历史课题 ${top.projectCode}《${top.title}》${Math.round(top.score * 100)}%`);
    if (input.matches.length > 1) {
      basis.push(
        `其余候选：${input.matches
          .slice(1)
          .map((m) => `${m.projectCode} ${Math.round(m.score * 100)}%`)
          .join('、')}`,
      );
    }
  } else {
    basis.push('历史课题库未命中相似项目');
  }
  if (input.alignment.length) basis.push(...input.alignment.slice(0, 2));
  const summary = input.fileNames.length
    ? `已从 ${input.fileNames.length} 份材料中定位 ${basis.length} 条证据，${gaps.length ? `存在 ${gaps.length} 处缺口` : '材料齐备'}`
    : '未取得任何材料，证据不足';
  return { summary, basis, gaps };
}

export interface VerifyInput {
  deliverable: { title: string; length: number; citations: number } | null;
  roiPassed: boolean;
  duplicateCount: number;
  missingCount: number;
  approvalGated: boolean;
  approved: boolean;
}

export interface VerifyResult {
  passed: boolean;
  reasons: string[];
}

/** 验收规则（确定性）：交付物必须有正文；风险项要被承认；需审批而未批准不得判通过。 */
export function verify(input: VerifyInput): VerifyResult {
  const reasons: string[] = [];
  if (!input.deliverable || input.deliverable.length < 80) {
    reasons.push('交付物缺失或正文过短（< 80 字符）');
  }
  if (!input.roiPassed) reasons.push('ROI 校验未通过，需在意见书中显式标注');
  if (input.duplicateCount > 0) reasons.push(`存在 ${input.duplicateCount} 条历史相似课题，需列入依据`);
  if (input.missingCount > 0) reasons.push(`有 ${input.missingCount} 份材料缺失，需列入人工复核`);
  if (input.approvalGated && !input.approved) reasons.push('企业写入尚未获得审批，不得判定完成');
  const blocking = reasons.filter((r) => r.includes('过短') || r.includes('尚未获得审批'));
  return { passed: blocking.length === 0, reasons };
}
