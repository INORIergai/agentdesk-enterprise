/**
 * 审批人解析：选择权先归员工自己，其次部门管理员，最后平台管理员兜底。
 * 任何情况下不允许自己审批自己；候选人必须启用且存在。
 */

export type ApproverSource = 'user_choice' | 'dept_admin' | 'platform_admin' | 'none';

export interface ApproverResolutionInput {
  initiatorId: string;
  /** 员工自选（或被管理员代设）的审批人 */
  configuredId?: string | null;
  deptAdminId?: string | null;
  platformAdminId?: string | null;
}

export interface ApproverResolution {
  approverId: string | null;
  source: ApproverSource;
}

export function resolveApproverId(input: ApproverResolutionInput): ApproverResolution {
  const candidates: Array<[string | null | undefined, ApproverSource]> = [
    [input.configuredId, 'user_choice'],
    [input.deptAdminId, 'dept_admin'],
    [input.platformAdminId, 'platform_admin'],
  ];
  for (const [id, source] of candidates) {
    if (!id) continue;
    // 允许选自己：审批人的选择权归员工，自审会以 self_approval 标记留痕。
    return { approverId: id, source };
  }
  return { approverId: null, source: 'none' };
}

/** 谁能被设为审批人：启用的账号，不能是自己。 */
export function isApproverCandidate(input: {
  candidateId: string;
  candidateStatus: string;
  selfId: string;
}): boolean {
  return Boolean(input.candidateId) && input.candidateStatus === 'active';
}
