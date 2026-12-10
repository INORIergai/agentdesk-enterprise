/** 任务状态到中文标签 / 语义色 的统一映射，供侧栏与工作台共用。 */

export const STATUS_LABEL: Record<string, string> = {
  CREATED: '已创建',
  RUNNING: '执行中',
  SUSPENDED_WAITING_APPROVAL: '等待审批',
  SUSPENDED_WAITING_INPUT: '等待澄清',
  RESUMING: '恢复中',
  COMPLETED: '已完成',
  FAILED: '失败',
  REJECTED: '已驳回',
  CANCELLED: '已取消',
};

export type StatusTone = 'success' | 'warning' | 'danger' | 'accent' | 'muted';

export function statusLabel(status: string): string {
  return STATUS_LABEL[status] ?? status;
}

export function statusTone(status: string): StatusTone {
  if (status === 'COMPLETED') return 'success';
  if (status === 'SUSPENDED_WAITING_APPROVAL' || status === 'SUSPENDED_WAITING_INPUT') return 'warning';
  if (status === 'REJECTED' || status === 'FAILED') return 'danger';
  if (status === 'RUNNING' || status === 'RESUMING') return 'accent';
  return 'muted';
}

export function isTerminalStatus(status: string): boolean {
  return status === 'COMPLETED' || status === 'FAILED' || status === 'REJECTED' || status === 'CANCELLED';
}

/** 真正占用后台执行的状态；等待审批不算「在后台运行」。 */
export function isActiveStatus(status: string): boolean {
  return status === 'CREATED' || status === 'RUNNING' || status === 'RESUMING';
}