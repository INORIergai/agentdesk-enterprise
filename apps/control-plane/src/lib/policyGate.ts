/**
 * 托管策略握手校验（对齐 Claude Code 2.1.x 的 managed.require_loaded_settings 思路）：
 * 当公司下发了带锁定字段的策略时，客户端必须已加载该版本才能派发任务，
 * 否则策略只是“纸面要求”——员工仍能在旧基线上执行高风险动作。
 *
 * 默认关闭（POLICY_HANDSHAKE_REQUIRED=false），避免 POC 期旧客户端被整体锁死；
 * 开启后仅对“含锁定字段”的策略生效，普通偏好变更不会打断工作。
 */

export type PolicyGateCode =
  | 'OK'
  | 'POLICY_HANDSHAKE_DISABLED'
  | 'POLICY_NO_LOCKED_FIELDS'
  | 'POLICY_NOT_LOADED'
  | 'POLICY_STALE';

export interface PolicyGateInput {
  required: boolean;
  effectiveVersion: number;
  lockedFields: readonly string[];
  /** 客户端上报的已加载策略版本；缺省表示未上报 */
  clientVersion?: number | null;
}

export interface PolicyGateDecision {
  ok: boolean;
  code: PolicyGateCode;
  reason: string;
}

export function checkPolicyFreshness(input: PolicyGateInput): PolicyGateDecision {
  if (!input.required) {
    return { ok: true, code: 'POLICY_HANDSHAKE_DISABLED', reason: '策略握手校验未启用' };
  }
  if (!input.lockedFields.length) {
    return { ok: true, code: 'POLICY_NO_LOCKED_FIELDS', reason: '策略无锁定字段，不阻断派发' };
  }
  const client = input.clientVersion;
  if (client == null || !Number.isFinite(client) || client <= 0) {
    return {
      ok: false,
      code: 'POLICY_NOT_LOADED',
      reason: `公司策略 v${input.effectiveVersion} 含 ${input.lockedFields.length} 项锁定字段，客户端未加载，请刷新策略后重试`,
    };
  }
  if (client < input.effectiveVersion) {
    return {
      ok: false,
      code: 'POLICY_STALE',
      reason: `客户端策略 v${client} 落后于公司策略 v${input.effectiveVersion}，请刷新后再派发任务`,
    };
  }
  return { ok: true, code: 'OK', reason: '策略已加载且不低于公司版本' };
}
