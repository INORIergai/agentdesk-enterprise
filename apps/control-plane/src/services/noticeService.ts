import type { BroadcastNotice } from '@agentdesk/shared-types';
import { notFound } from '../lib/errors.js';
import type { DbPool } from '../db/pool.js';
import { writeAudit } from '../db/audit.js';

interface NoticeRow {
  id: string;
  title: string;
  content: string;
  display_type: 'banner' | 'modal' | 'tray';
  severity: 'info' | 'warning' | 'critical';
  target_scope: 'all' | 'departments';
  target_dept_ids: string[];
  status: 'active' | 'recalled' | 'expired';
  published_at: Date;
  recalled_at: Date | null;
  expires_at: Date | null;
  delivered_count?: string;
  read_count?: string;
  target_count?: string;
}

function mapNotice(row: NoticeRow): BroadcastNotice {
  const expired = row.status === 'active' && row.expires_at && new Date(row.expires_at) < new Date();
  return {
    id: row.id,
    title: row.title,
    content: row.content,
    displayType: row.display_type,
    severity: row.severity,
    targetScope: row.target_scope,
    targetDeptIds: row.target_dept_ids,
    status: expired ? 'expired' : row.status,
    publishedAt: new Date(row.published_at).toISOString(),
    recalledAt: row.recalled_at ? new Date(row.recalled_at).toISOString() : null,
    expiresAt: row.expires_at ? new Date(row.expires_at).toISOString() : null,
    deliveredCount: row.delivered_count !== undefined ? Number(row.delivered_count) : undefined,
    readCount: row.read_count !== undefined ? Number(row.read_count) : undefined,
    targetCount: row.target_count !== undefined ? Number(row.target_count) : undefined,
  };
}

const SELECT_WITH_COUNTS = `
  SELECT n.*,
    (SELECT COUNT(*) FROM notification_receipts r WHERE r.notification_id = n.id) AS delivered_count,
    (SELECT COUNT(*) FROM notification_receipts r WHERE r.notification_id = n.id AND r.read_at IS NOT NULL) AS read_count,
    (SELECT COUNT(*) FROM accounts a
      WHERE a.status = 'active'
        AND (n.target_scope = 'all' OR a.department_id = ANY(n.target_dept_ids))) AS target_count
  FROM broadcast_notifications n
`;

export interface CreateNoticeInput {
  title: string;
  content: string;
  displayType: 'banner' | 'modal' | 'tray';
  severity: 'info' | 'warning' | 'critical';
  targetScope: 'all' | 'departments';
  targetDeptIds: string[];
  expiresAt?: string | null;
}

export class NoticeService {
  constructor(private readonly pool: DbPool) {}

  private async targetAccountIds(input: {
    targetScope: 'all' | 'departments';
    targetDeptIds: string[];
  }): Promise<string[]> {
    if (input.targetScope === 'all') {
      const res = await this.pool.query<{ id: string }>(
        `SELECT id FROM accounts WHERE status='active'`,
      );
      return res.rows.map((r) => r.id);
    }
    if (!input.targetDeptIds.length) return [];
    const res = await this.pool.query<{ id: string }>(
      `SELECT id FROM accounts WHERE status='active' AND department_id = ANY($1::uuid[])`,
      [input.targetDeptIds],
    );
    return res.rows.map((r) => r.id);
  }

  async create(
    input: CreateNoticeInput,
    actor: { id: string; name: string },
    ip?: string,
  ): Promise<{ notice: BroadcastNotice; accountIds: string[] }> {
    if (input.targetScope === 'departments' && input.targetDeptIds.length === 0) {
      throw new Error('targetDeptIds required');
    }
    const res = await this.pool.query<NoticeRow>(
      `INSERT INTO broadcast_notifications
         (title, content, display_type, severity, target_scope, target_dept_ids, created_by, expires_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
       RETURNING *`,
      [
        input.title,
        input.content,
        input.displayType,
        input.severity,
        input.targetScope,
        input.targetDeptIds,
        actor.id,
        input.expiresAt ?? null,
      ],
    );
    const noticeId = res.rows[0]!.id;
    const accountIds = await this.targetAccountIds(input);
    if (accountIds.length) {
      await this.pool.query(
        `INSERT INTO notification_receipts (notification_id, account_id)
         SELECT $1, unnest($2::uuid[])
         ON CONFLICT DO NOTHING`,
        [noticeId, accountIds],
      );
    }
    await writeAudit(this.pool, {
      actorId: actor.id,
      actorName: actor.name,
      action: 'notice.publish',
      targetType: 'notice',
      targetId: noticeId,
      riskLevel: input.severity === 'critical' ? 'high' : 'low',
      detail: {
        title: input.title,
        displayType: input.displayType,
        targetScope: input.targetScope,
        targetDeptIds: input.targetDeptIds,
        targetCount: accountIds.length,
      },
      ipAddress: ip,
    });
    const full = await this.pool.query<NoticeRow>(`${SELECT_WITH_COUNTS} WHERE n.id=$1`, [noticeId]);
    return { notice: mapNotice(full.rows[0]!), accountIds };
  }

  async list(): Promise<BroadcastNotice[]> {
    const res = await this.pool.query<NoticeRow>(`${SELECT_WITH_COUNTS} ORDER BY n.published_at DESC`);
    return res.rows.map(mapNotice);
  }

  async recall(id: string, actor: { id: string; name: string }, ip?: string): Promise<{ notice: BroadcastNotice; accountIds: string[] }> {
    const res = await this.pool.query<NoticeRow>(
      `UPDATE broadcast_notifications
       SET status='recalled', recalled_at=NOW()
       WHERE id=$1 AND status='active'
       RETURNING *`,
      [id],
    );
    const row = res.rows[0];
    if (!row) {
      const exists = await this.pool.query<NoticeRow>('SELECT * FROM broadcast_notifications WHERE id=$1', [id]);
      if (!exists.rows[0]) throw notFound('通知不存在');
      const full = await this.pool.query<NoticeRow>(`${SELECT_WITH_COUNTS} WHERE n.id=$1`, [id]);
      return { notice: mapNotice(full.rows[0]!), accountIds: [] };
    }
    const receipts = await this.pool.query<{ account_id: string }>(
      'SELECT account_id FROM notification_receipts WHERE notification_id=$1',
      [id],
    );
    await writeAudit(this.pool, {
      actorId: actor.id,
      actorName: actor.name,
      action: 'notice.recall',
      targetType: 'notice',
      targetId: id,
      riskLevel: 'medium',
      detail: { title: row.title },
      ipAddress: ip,
    });
    const full = await this.pool.query<NoticeRow>(`${SELECT_WITH_COUNTS} WHERE n.id=$1`, [id]);
    return {
      notice: mapNotice(full.rows[0]!),
      accountIds: receipts.rows.map((r) => r.account_id),
    };
  }

  async pendingFor(accountId: string, departmentId: string): Promise<BroadcastNotice[]> {
    // Materialise receipts for notices published while the client was offline.
    await this.pool.query(
      `INSERT INTO notification_receipts (notification_id, account_id)
       SELECT n.id, $1 FROM broadcast_notifications n
       WHERE n.status='active'
         AND (n.expires_at IS NULL OR n.expires_at > NOW())
         AND (n.target_scope='all' OR $2 = ANY(n.target_dept_ids))
       ON CONFLICT DO NOTHING`,
      [accountId, departmentId],
    );
    const res = await this.pool.query<NoticeRow>(
      `${SELECT_WITH_COUNTS}
       WHERE n.status='active'
         AND (n.expires_at IS NULL OR n.expires_at > NOW())
         AND (n.target_scope='all' OR $2 = ANY(n.target_dept_ids))
         AND n.id IN (
           SELECT notification_id FROM notification_receipts
           WHERE account_id=$1 AND read_at IS NULL
         )
       ORDER BY n.published_at DESC`,
      [accountId, departmentId],
    );
    return res.rows.map(mapNotice);
  }

  async markRead(id: string, accountId: string, departmentId: string): Promise<{ ok: true }> {
    const notice = await this.pool.query<NoticeRow>(
      `SELECT * FROM broadcast_notifications WHERE id=$1`,
      [id],
    );
    const row = notice.rows[0];
    if (!row) throw notFound('通知不存在');
    const target = row.target_scope === 'all' || row.target_dept_ids.includes(departmentId);
    if (!target) throw notFound('通知不存在');
    await this.pool.query(
      `INSERT INTO notification_receipts (notification_id, account_id, read_at)
       VALUES ($1,$2,NOW())
       ON CONFLICT (notification_id, account_id)
       DO UPDATE SET read_at = COALESCE(notification_receipts.read_at, NOW())`,
      [id, accountId],
    );
    return { ok: true };
  }
}
