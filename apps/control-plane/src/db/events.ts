import type {
  Deliverable,
  Evidence,
  SessionEventDto,
  SessionEventType,
  StreamEvent,
  TaskStatus,
} from '@agentdesk/shared-types';
import { withTransaction, type DbPool } from './pool.js';

export interface SessionEventRow {
  id: string;
  task_id: string;
  seq_no: number;
  event_type: SessionEventType;
  actor_type: 'agent' | 'user' | 'guard' | 'system';
  actor_id: string | null;
  ai_employee_version: string | null;
  skill_ref: string | null;
  payload: Record<string, unknown>;
  model_name: string | null;
  prompt_tokens: number;
  completion_tokens: number;
  cost_cny: string;
  department_id: string;
  created_at: Date;
}

export interface AppendEventInput {
  taskId: string;
  eventType: SessionEventType;
  actorType: 'agent' | 'user' | 'guard' | 'system';
  actorId?: string | null;
  aiEmployeeVersion?: string | null;
  skillRef?: string | null;
  payload?: Record<string, unknown>;
  modelName?: string | null;
  promptTokens?: number;
  completionTokens?: number;
  costCny?: number;
  departmentId: string;
}

/**
 * Append a session event with a strictly monotonic per-task seq_no.
 * session_events is an only-append truth source; this function never updates
 * or deletes rows. An advisory xact lock serialises concurrent appends.
 */
export async function appendSessionEvent(pool: DbPool, input: AppendEventInput): Promise<SessionEventRow> {
  return withTransaction(pool, async (client) => {
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [input.taskId]);
    const seq = await client.query(
      'SELECT COALESCE(MAX(seq_no), 0) + 1 AS next FROM session_events WHERE task_id = $1',
      [input.taskId],
    );
    const next = Number(seq.rows[0]?.next ?? 1);
    const inserted = await client.query<SessionEventRow>(
      `INSERT INTO session_events (
         task_id, seq_no, event_type, actor_type, actor_id, ai_employee_version,
         skill_ref, payload, model_name, prompt_tokens, completion_tokens, cost_cny, department_id
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
       RETURNING *`,
      [
        input.taskId,
        next,
        input.eventType,
        input.actorType,
        input.actorId ?? null,
        input.aiEmployeeVersion ?? null,
        input.skillRef ?? null,
        JSON.stringify(input.payload ?? {}),
        input.modelName ?? null,
        input.promptTokens ?? 0,
        input.completionTokens ?? 0,
        input.costCny ?? 0,
        input.departmentId,
      ],
    );
    return inserted.rows[0]!;
  });
}

export function toSessionEventDto(row: SessionEventRow): SessionEventDto {
  return {
    seqNo: row.seq_no,
    eventType: row.event_type,
    actorType: row.actor_type,
    skillRef: row.skill_ref,
    payload: row.payload,
    promptTokens: row.prompt_tokens,
    completionTokens: row.completion_tokens,
    costCny: Number(row.cost_cny),
    createdAt: new Date(row.created_at).toISOString(),
  };
}

/** Map a persisted session event to the SSE StreamEvent contract. */
export function toStreamEvent(row: SessionEventRow): StreamEvent {
  const seqNo = row.seq_no;
  const p = row.payload ?? {};
  switch (row.event_type) {
    case 'skill_invoked': {
      if (p.deliverable) {
        return { type: 'deliverable', seqNo, deliverable: p.deliverable as Deliverable };
      }
      return {
        type: 'step',
        seqNo,
        skillRef: row.skill_ref ?? 'unknown',
        title: String(p.title ?? row.skill_ref ?? 'skill'),
        status: (p.status as 'running' | 'success' | 'blocked' | 'failed') ?? 'success',
        durationMs: typeof p.durationMs === 'number' ? p.durationMs : undefined,
        costCny: Number(row.cost_cny) || undefined,
        detail: typeof p.detail === 'string' ? p.detail : undefined,
        evidence: (p.evidence as Evidence | undefined) ?? undefined,
      };
    }
    case 'tool_called':
      return {
        type: 'step',
        seqNo,
        skillRef: row.skill_ref ?? String(p.tool ?? 'tool'),
        title: String(p.title ?? p.tool ?? 'tool'),
        status: p.status === 'blocked' ? 'blocked' : p.status === 'failed' ? 'failed' : 'success',
        detail: typeof p.detail === 'string' ? p.detail : undefined,
      };
    case 'guard_blocked':
      return {
        type: 'step',
        seqNo,
        skillRef: row.skill_ref ?? 'guard',
        title: 'Guard 拦截',
        status: 'blocked',
        detail: String(p.reason ?? p.message ?? '执行被安全边界拦截'),
      };
    case 'approval_requested':
      return {
        type: 'approval',
        seqNo,
        approval: p.approval as never,
      };
    case 'approval_decided': {
      if (p.approval) return { type: 'approval', seqNo, approval: p.approval as never };
      return {
        type: 'status',
        seqNo,
        status: (p.taskStatus as TaskStatus) ?? 'RESUMING',
      };
    }
    case 'elicitation_requested':
      return { type: 'elicitation', seqNo, elicitation: p.elicitation as never };
    case 'elicitation_answered':
      return { type: 'status', seqNo, status: 'RUNNING' };
    case 'task_started':
      return { type: 'turn', seqNo, turn: Number(p.turn ?? 1) || 1 };
    case 'task_completed':
      return { type: 'status', seqNo, status: (p.status as TaskStatus) ?? 'COMPLETED' };
    case 'error':
      return {
        type: 'step',
        seqNo,
        skillRef: row.skill_ref ?? 'error',
        title: '执行失败',
        status: 'failed',
        detail: String(p.message ?? '未知错误'),
      };
    case 'observe_feedback':
      return {
        type: 'step',
        seqNo,
        skillRef: 'observe',
        title: '人工反馈已入库',
        status: 'success',
        detail: String(p.verdict ?? ''),
      };
    default:
      return {
        type: 'step',
        seqNo,
        skillRef: row.skill_ref ?? 'event',
        title: row.event_type,
        status: 'success',
      };
  }
}
