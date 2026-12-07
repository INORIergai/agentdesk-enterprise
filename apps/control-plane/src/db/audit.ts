import type { Db, DbPool } from './pool.js';

export interface AuditInput {
  actorId?: string | null;
  actorName?: string | null;
  action: string;
  targetType?: string | null;
  targetId?: string | null;
  riskLevel?: 'low' | 'medium' | 'high';
  detail?: Record<string, unknown>;
  ipAddress?: string | null;
}

/** admin_audit_logs is only-append; this helper only ever INSERTs. */
export async function writeAudit(pool: DbPool | Db, input: AuditInput): Promise<void> {
  await pool.query(
    `INSERT INTO admin_audit_logs
       (actor_id, actor_name, action, target_type, target_id, risk_level, detail, ip_address)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
    [
      input.actorId ?? null,
      input.actorName ?? null,
      input.action,
      input.targetType ?? null,
      input.targetId ?? null,
      input.riskLevel ?? 'low',
      JSON.stringify(input.detail ?? {}),
      input.ipAddress ?? null,
    ],
  );
}
