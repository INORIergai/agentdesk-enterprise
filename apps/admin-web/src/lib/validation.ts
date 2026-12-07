import type { NoticeDisplay } from '@agentdesk/shared-types';

/** 表单校验：集中纯函数，便于单测与页面复用。 */

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function validateEmail(email: string): string | null {
  const v = email.trim();
  if (!v) return '请输入企业邮箱';
  if (v.length > 120) return '邮箱过长';
  if (!EMAIL_RE.test(v)) return '邮箱格式不正确，例如 admin@corp.local';
  return null;
}

export interface LoginForm {
  email: string;
  password: string;
}

export function validateLogin(form: LoginForm): Record<string, string> {
  const errors: Record<string, string> = {};
  const emailError = validateEmail(form.email);
  if (emailError) errors.email = emailError;
  if (!form.password) {
    errors.password = '请输入密码';
  } else if (form.password.length < 6) {
    errors.password = '密码至少 6 位';
  } else if (form.password.length > 128) {
    errors.password = '密码过长';
  }
  return errors;
}

export interface NoticeForm {
  title: string;
  content: string;
  displayType: NoticeDisplay;
  severity: 'info' | 'warning' | 'critical';
  targetScope: 'all' | 'departments';
  targetDeptIds: string[];
  expiresAt: string;
}

export function validateNotice(form: NoticeForm, now: number = Date.now()): Record<string, string> {
  const errors: Record<string, string> = {};
  const title = form.title.trim();
  const content = form.content.trim();

  if (!title) {
    errors.title = '请填写通知标题';
  } else if (title.length > 60) {
    errors.title = '标题不得超过 60 个字';
  }
  if (!content) {
    errors.content = '请填写通知正文';
  } else if (content.length > 500) {
    errors.content = '正文不得超过 500 个字';
  }
  if (!['banner', 'modal', 'tray'].includes(form.displayType)) {
    errors.displayType = '展示形式不合法';
  }
  if (!['info', 'warning', 'critical'].includes(form.severity)) {
    errors.severity = '重要级别不合法';
  }
  if (form.targetScope === 'departments' && form.targetDeptIds.length === 0) {
    errors.targetDeptIds = '请至少选择一个目标部门';
  }
  if (form.expiresAt) {
    const ts = new Date(form.expiresAt).getTime();
    if (Number.isNaN(ts)) {
      errors.expiresAt = '过期时间格式不正确';
    } else if (ts <= now) {
      errors.expiresAt = '过期时间必须晚于当前时间';
    }
  }
  return errors;
}

export function validateDecision(decision: 'approved' | 'rejected', comment: string): string | null {
  if (decision === 'rejected' && !comment.trim()) {
    return '驳回时必须填写审核意见';
  }
  if (comment.length > 500) {
    return '审核意见不得超过 500 字';
  }
  return null;
}

export function validateQuotaBudget(raw: string | number): string | null {
  const text = typeof raw === 'number' ? String(raw) : raw.trim();
  if (!text) return '请输入月度预算';
  const n = Number(text);
  if (!Number.isFinite(n)) return '预算必须为数字';
  if (n <= 0) return '预算必须大于 0';
  if (n > 1_000_000) return '单部门月度预算不得超过 ¥1,000,000';
  if (!/^\d+(\.\d{1,2})?$/.test(text)) return '预算最多保留两位小数';
  return null;
}

export function datetimeLocalValue(iso: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function toIsoOrNull(localValue: string): string | null {
  if (!localValue) return null;
  const d = new Date(localValue);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}
