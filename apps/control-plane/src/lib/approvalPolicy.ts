/**
 * 审批边界判定（确定性）：
 * 只有「企业系统上的写入/删除/外发」才需要人工审批；
 * 沙箱内的文件与产物操作直接放行（仍受 Guard 白名单与写策略约束）。
 * 网络访问类动作由域名白名单拦截，也不再占用人工审批。
 */
import type { RoleManifest } from '@agentdesk/shared-types';

export type ActionScope = 'sandbox' | 'enterprise' | 'policy';

export interface ClassifyInput {
  action: string;
  toolRef?: string | null;
  writePolicy?: RoleManifest['boundaries']['write_policy'];
}

export interface ClassifyResult {
  scope: ActionScope;
  requiresApproval: boolean;
  reason: string;
}

/** 企业内部系统的写入 / 删除 / 覆盖：这些是真正需要“人点头”的动作。 */
const ENTERPRISE_PATTERNS: RegExp[] = [
  /(回写|写回|写入|删除|覆盖|注销).{0,8}(系统|平台|库|台账|工单|OA|ERP|MES|CRM|WMS|PLM|课题库)/i,
  /(系统|平台|台账|工单|课题库).{0,10}(回写|写回|写入|删除|覆盖|注销|推送|同步|归档)/i,
  /(推送|同步|提交|发布|上传|导入).{0,10}(系统|平台|服务器|远程|仓库|群|频道|门户|官网)/i,
  /(发送|广播|外发|对外发送|通知)/,
  /writeback|force\s*push|git\s*push/i,
];

/** 沙箱内动作：产物、草稿、授权目录、临时文件——不需要审批。 */
const SANDBOX_PATTERNS: RegExp[] = [
  /(产物|草稿|本地文件|本地目录|工作目录|工作区|沙箱|授权目录|_agent_output|预览|临时文件)/,
  /(读取|解析|提取).{0,8}(本地|授权目录|附件|材料)/,
];

/** 越出沙箱（工作区之外、未授权路径）：仍必须审批，这是防逃逸而不是防日常写入。 */
const ESCAPE_PATTERN = /(之外|以外|未授权|非授权|目录外|系统目录|系统盘)/;

/** 网络访问类：由浏览器/CLI 白名单拦截，不占人工审批。 */
const POLICY_PATTERNS: RegExp[] = [/(访问|浏览|抓取|爬取).{0,10}(站点|网站|网页|外部)/];

export function classifyAction(input: ClassifyInput): ClassifyResult {
  const text = `${input.action ?? ''} ${input.toolRef ?? ''}`.trim();
  if (!text) {
    return { scope: 'enterprise', requiresApproval: true, reason: '未声明动作内容，按保守策略保留审批' };
  }
  if (ENTERPRISE_PATTERNS.some((re) => re.test(text))) {
    return {
      scope: 'enterprise',
      requiresApproval: true,
      reason: '涉及企业系统的写入/删除/外发，需要人工审批',
    };
  }
  if (POLICY_PATTERNS.some((re) => re.test(text))) {
    return {
      scope: 'policy',
      requiresApproval: false,
      reason: '网络访问类动作由域名白名单/Guard 拦截，不走人工审批',
    };
  }
  if (ESCAPE_PATTERN.test(text)) {
    return { scope: 'enterprise', requiresApproval: true, reason: '动作越出授权沙箱范围，需要人工审批' };
  }
  if (input.writePolicy === 'none') {
    return { scope: 'enterprise', requiresApproval: true, reason: '写策略为 none，任何写操作都需要审批' };
  }
  if (SANDBOX_PATTERNS.some((re) => re.test(text))) {
    return {
      scope: 'sandbox',
      requiresApproval: false,
      reason: '仅涉及沙箱内的文件与产物，不需要人工审批',
    };
  }
  return { scope: 'enterprise', requiresApproval: true, reason: '无法判定动作范围，按保守策略保留审批' };
}

/** 从 Manifest 的 high_risk 里挑出真正需要审批的企业写入动作（保持声明顺序）。 */
export function gatedActions(
  highRisk: readonly string[] | undefined | null,
  writePolicy?: RoleManifest['boundaries']['write_policy'],
): Array<{ action: string; reason: string }> {
  return (highRisk ?? [])
    .map((action) => ({ action, ...classifyAction({ action, writePolicy }) }))
    .filter((x) => x.requiresApproval)
    .map((x) => ({ action: x.action, reason: x.reason }));
}

/** 被边界判定为「无需审批」的声明，用于审计里说明为什么没弹审批。 */
export function skippedActions(
  highRisk: readonly string[] | undefined | null,
  writePolicy?: RoleManifest['boundaries']['write_policy'],
): Array<{ action: string; scope: ActionScope; reason: string }> {
  return (highRisk ?? [])
    .map((action) => ({ action, ...classifyAction({ action, writePolicy }) }))
    .filter((x) => !x.requiresApproval)
    .map((x) => ({ action: x.action, scope: x.scope, reason: x.reason }));
}
