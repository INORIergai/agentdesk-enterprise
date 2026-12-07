import type { BroadcastNotice } from '@agentdesk/shared-types';

export class NoticeService {
  private items: BroadcastNotice[] = [];
  private read = new Set<string>();

  constructor(seed: BroadcastNotice[] = []) {
    this.items = [...seed].filter((notice) => notice.status === 'active');
  }

  listPending(): BroadcastNotice[] {
    return this.items.filter((notice) => !this.read.has(notice.id) && notice.status === 'active');
  }

  add(notice: BroadcastNotice): BroadcastNotice {
    this.items = [notice, ...this.items.filter((item) => item.id !== notice.id)];
    this.read.delete(notice.id);
    return notice;
  }

  recall(noticeId: string): void {
    this.items = this.items.map((item) =>
      item.id === noticeId ? { ...item, status: 'recalled' as const, recalledAt: new Date().toISOString() } : item
    );
  }

  markRead(noticeId: string): void {
    this.read.add(noticeId);
  }

  all(): BroadcastNotice[] {
    return this.items;
  }
}
