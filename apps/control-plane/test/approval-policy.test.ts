import { describe, expect, it } from 'vitest';
import { classifyAction, gatedActions, skippedActions } from '../src/lib/approvalPolicy.js';
import { isApproverCandidate, resolveApproverId } from '../src/lib/approver.js';

describe('classifyAction · 审批边界', () => {
  it('沙箱内的产物/草稿不需要审批', () => {
    expect(classifyAction({ action: '把草稿保存到本地工作目录' }).requiresApproval).toBe(false);
    expect(classifyAction({ action: '导出报告到授权目录', writePolicy: 'workspace_output_only' })).toMatchObject({
      scope: 'sandbox',
      requiresApproval: false,
    });
    expect(classifyAction({ action: '读取授权目录内的附件' }).requiresApproval).toBe(false);
  });

  it('企业系统写入/删除/外发需要审批', () => {
    expect(classifyAction({ action: '向内网课题系统回写初审意见' })).toMatchObject({
      scope: 'enterprise',
      requiresApproval: true,
    });
    expect(classifyAction({ action: '发送驳回通知给申报人' }).requiresApproval).toBe(true);
    expect(classifyAction({ action: '同步到 ERP 台账' }).requiresApproval).toBe(true);
    expect(classifyAction({ action: '执行破坏性 git 操作（force push）' }).requiresApproval).toBe(true);
  });

  it('网络访问类交给白名单，不占人工审批', () => {
    expect(classifyAction({ action: '访问未授权的外部站点' })).toMatchObject({
      scope: 'policy',
      requiresApproval: false,
    });
  });

  it('无法归类时保守保留审批', () => {
    expect(classifyAction({ action: '修改授权工作区之外的文件' })).toMatchObject({
      scope: 'enterprise',
      requiresApproval: true,
    });
    expect(classifyAction({ action: '' }).requiresApproval).toBe(true);
    expect(classifyAction({ action: '未知动作', writePolicy: 'none' }).requiresApproval).toBe(true);
  });

  it('按 Manifest 声明筛出真正要审批的动作', () => {
    const declared = ['向内网课题系统回写初审意见', '把草稿保存到本地工作目录', '访问未授权的外部站点'];
    expect(gatedActions(declared)).toEqual([
      { action: '向内网课题系统回写初审意见', reason: expect.stringContaining('企业系统') },
    ]);
    expect(skippedActions(declared).map((s) => s.action)).toEqual(['把草稿保存到本地工作目录', '访问未授权的外部站点']);
    expect(gatedActions(undefined)).toEqual([]);
  });
});

describe('resolveApproverId · 选择权归用户', () => {
  it('用户自选优先，其次部门管理员，最后平台管理员', () => {
    expect(resolveApproverId({ initiatorId: 'u1', configuredId: 'a1', deptAdminId: 'd1', platformAdminId: 'p1' })).toEqual({
      approverId: 'a1',
      source: 'user_choice',
    });
    expect(resolveApproverId({ initiatorId: 'u1', configuredId: null, deptAdminId: 'd1', platformAdminId: 'p1' })).toEqual({
      approverId: 'd1',
      source: 'dept_admin',
    });
    expect(resolveApproverId({ initiatorId: 'u1', platformAdminId: 'p1' })).toEqual({
      approverId: 'p1',
      source: 'platform_admin',
    });
  });

  it('选择权归用户：自选的人（含自己）优先，只是会标记 self_approval', () => {
    expect(resolveApproverId({ initiatorId: 'u1', configuredId: 'u1', deptAdminId: 'd1', platformAdminId: 'p1' })).toEqual({
      approverId: 'u1',
      source: 'user_choice',
    });
    expect(resolveApproverId({ initiatorId: 'u1', configuredId: 'a1' })).toEqual({
      approverId: 'a1',
      source: 'user_choice',
    });
  });

  it('候选人必须是启用账号（允许选自己，由 self_approval 留痕）', () => {
    expect(isApproverCandidate({ candidateId: 'a1', candidateStatus: 'active', selfId: 'u1' })).toBe(true);
    expect(isApproverCandidate({ candidateId: 'u1', candidateStatus: 'active', selfId: 'u1' })).toBe(true);
    expect(isApproverCandidate({ candidateId: 'a1', candidateStatus: 'disabled', selfId: 'u1' })).toBe(false);
  });
});
