export interface GuardDecision {
  allowed: boolean;
  code: string;
  reason: string;
}

export function checkLoop(loops: number, maxLoops: number): GuardDecision {
  if (loops > maxLoops) {
    return {
      allowed: false,
      code: 'MAX_LOOPS_EXCEEDED',
      reason: `执行循环 ${loops} 超过 max_loops=${maxLoops}`,
    };
  }
  return { allowed: true, code: 'OK', reason: '' };
}

export function checkBudget(spentCny: number, budgetCny: number): GuardDecision {
  if (spentCny > budgetCny) {
    return {
      allowed: false,
      code: 'BUDGET_EXCEEDED',
      reason: `任务花费 ${spentCny.toFixed(4)} 元超过预算 ${budgetCny} 元`,
    };
  }
  return { allowed: true, code: 'OK', reason: '' };
}

/** Deny list always wins; allow list must contain an exact entry or a prefix match. */
export function checkToolAllowed(
  toolRef: string,
  allow: string[],
  deny: string[],
): GuardDecision {
  const denied = deny.some((rule) => toolRef === rule || toolRef.startsWith(`${rule}:`));
  if (denied) {
    return { allowed: false, code: 'TOOL_DENIED', reason: `工具 ${toolRef} 命中 deny 黑名单` };
  }
  const allowed = allow.some((rule) => toolRef === rule || toolRef.startsWith(rule));
  if (!allowed) {
    return { allowed: false, code: 'TOOL_NOT_ALLOWED', reason: `工具 ${toolRef} 不在 allow 白名单内` };
  }
  return { allowed: true, code: 'OK', reason: '' };
}

export function checkHighRisk(
  action: string,
  highRiskActions: string[],
  writePolicy: 'none' | 'workspace_output_only' | 'approved_write',
): { requireApproval: boolean; reason: string } {
  if (highRiskActions.includes(action)) {
    return { requireApproval: true, reason: `高风险动作需人工审批：${action}` };
  }
  if (writePolicy === 'none') {
    return { requireApproval: true, reason: '当前写策略为 none，任何写操作都需要审批' };
  }
  return { requireApproval: false, reason: '' };
}
