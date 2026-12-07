import type { AssetReview } from '@agentdesk/shared-types';

export interface PromotionGate {
  allowed: boolean;
  reasons: string[];
  checks: Array<{ label: string; passed: boolean; detail: string }>;
}

export const EVAL_PASS_THRESHOLD = 0.85;

/**
 * 晋升公司认证的门禁：评测通过率 ≥ 85% 且安全扫描 passed。
 * 部门共享不做评测门禁（但仍展示指标）。服务端会二次校验并返回 409。
 */
export function evaluatePromotionGate(review: AssetReview): PromotionGate {
  const checks: PromotionGate['checks'] = [];

  const rate = review.evalPassRate;
  const rateOk = rate !== null && rate >= EVAL_PASS_THRESHOLD;
  checks.push({
    label: '黄金评测集通过率',
    passed: rateOk,
    detail:
      rate === null
        ? '尚未完成评测'
        : `${(rate * 100).toFixed(1)}%（要求 ≥ ${(EVAL_PASS_THRESHOLD * 100).toFixed(0)}%）`,
  });

  const scanOk = review.securityScanStatus === 'passed';
  checks.push({
    label: '静态安全扫描',
    passed: scanOk,
    detail:
      review.securityScanStatus === 'passed'
        ? 'passed'
        : review.securityScanStatus === 'failed'
          ? 'failed · 存在风险项'
          : review.securityScanStatus === 'pending'
            ? 'pending · 扫描未完成'
            : '未提供扫描结果',
  });

  const gateApplies = review.targetVisibility === 'company';
  const reasons = gateApplies
    ? checks.filter((c) => !c.passed).map((c) => `${c.label}不满足：${c.detail}`)
    : [];

  return {
    allowed: !gateApplies || reasons.length === 0,
    reasons,
    checks,
  };
}
