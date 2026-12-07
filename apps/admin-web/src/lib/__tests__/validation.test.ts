import { describe, expect, it } from 'vitest';
import type { AssetReview } from '@agentdesk/shared-types';
import {
  validateDecision,
  validateLogin,
  validateNotice,
  validateQuotaBudget,
  toIsoOrNull,
  type NoticeForm,
} from '../validation';
import { evaluatePromotionGate } from '../asset-gate';

const notice: NoticeForm = {
  title: '维护通知',
  content: '本周六凌晨升级网关',
  displayType: 'banner',
  severity: 'warning',
  targetScope: 'all',
  targetDeptIds: [],
  expiresAt: '',
};

describe('表单校验', () => {
  it('登录表单校验邮箱与密码长度', () => {
    expect(validateLogin({ email: '', password: '' })).toEqual({
      email: '请输入企业邮箱',
      password: '请输入密码',
    });
    expect(validateLogin({ email: 'bad', password: '123' })).toEqual({
      email: '邮箱格式不正确，例如 admin@corp.local',
      password: '密码至少 6 位',
    });
    expect(validateLogin({ email: 'admin@corp.local', password: 'abcdef' })).toEqual({});
  });

  it('通知表单校验标题、正文、目标部门与过期时间', () => {
    expect(validateNotice(notice)).toEqual({});
    expect(
      validateNotice({ ...notice, title: '', content: '', targetScope: 'departments' }),
    ).toMatchObject({
      title: '请填写通知标题',
      content: '请填写通知正文',
      targetDeptIds: '请至少选择一个目标部门',
    });
    expect(validateNotice({ ...notice, title: 'x'.repeat(61) }).title).toContain('60');
    expect(
      validateNotice({ ...notice, expiresAt: '2020-01-01T00:00' }, Date.now()).expiresAt,
    ).toContain('晚于当前时间');
    expect(toIsoOrNull('')).toBeNull();
    expect(toIsoOrNull('2026-12-31T10:00')).toMatch(/Z$/);
  });

  it('驳回必须填写意见，预算必须为合法正数', () => {
    expect(validateDecision('rejected', '')).toContain('必须填写审核意见');
    expect(validateDecision('rejected', '扫描未通过')).toBeNull();
    expect(validateDecision('approved', '')).toBeNull();

    expect(validateQuotaBudget('')).toContain('请输入');
    expect(validateQuotaBudget('0')).toContain('大于 0');
    expect(validateQuotaBudget('-5')).toContain('大于 0');
    expect(validateQuotaBudget('12.345')).toContain('两位小数');
    expect(validateQuotaBudget('2000')).toBeNull();
  });
});

function review(overrides: Partial<AssetReview>): AssetReview {
  return {
    id: 'r1',
    assetType: 'ai_employee',
    assetId: 'e1',
    assetName: '测试资产',
    assetVersion: '1.0.0',
    targetVisibility: 'company',
    submitterName: '测试人',
    status: 'pending',
    evalPassRate: 0.9,
    securityScanStatus: 'passed',
    reviewComment: null,
    createdAt: '2026-12-01T00:00:00.000Z',
    ...overrides,
  };
}

describe('资产晋升门禁', () => {
  it('公司认证需同时满足评测 ≥85% 与扫描 passed', () => {
    expect(evaluatePromotionGate(review({})).allowed).toBe(true);

    const lowEval = evaluatePromotionGate(review({ evalPassRate: 0.72, securityScanStatus: 'pending' }));
    expect(lowEval.allowed).toBe(false);
    expect(lowEval.reasons).toHaveLength(2);
    expect(lowEval.reasons[0]).toContain('72.0%');

    expect(evaluatePromotionGate(review({ evalPassRate: null })).allowed).toBe(false);
    expect(evaluatePromotionGate(review({ securityScanStatus: 'failed' })).allowed).toBe(false);
  });

  it('部门共享不校验公司认证门禁', () => {
    const gate = evaluatePromotionGate(
      review({ targetVisibility: 'department', evalPassRate: 0.1, securityScanStatus: 'failed' }),
    );
    expect(gate.allowed).toBe(true);
    expect(gate.reasons).toEqual([]);
  });
});
