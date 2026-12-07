import type {
  BugDetail,
  BugGroup,
  BugReportInput,
  BugSeverity,
  BugStatus,
} from '@agentdesk/shared-types';
import { notFound } from '../lib/errors.js';
import { computeFingerprint } from '../lib/fingerprint.js';
import { redactBreadcrumbs, redactText } from '../lib/redact.js';
import type { DbPool } from '../db/pool.js';
import { writeAudit } from '../db/audit.js';

interface GroupRow {
  fingerprint: string;
  sample_id: string;
  error_code: string;
  source_process: string;
  severity: BugSeverity;
  status: BugStatus;
  error_message: string;
  occurrences: number;
  affected_users: number;
  last_seen: Date;
  versions: string[];
}

interface ReportRow {
  id: string;
  error_code: string;
  fingerprint: string;
  source_process: string;
  severity: BugSeverity;
  app_version: string;
  os_version: string | null;
  account_id: string | null;
  task_id: string | null;
  error_message: string;
  stack_trace: string | null;
  sanitized_breadcrumbs: Array<{ ts: string; type: string; message: string }>;
  status: BugStatus;
  created_at: Date;
}

function mapGroup(row: GroupRow): BugGroup {
  return {
    fingerprint: row.fingerprint,
    errorCode: row.error_code,
    sourceProcess: row.source_process,
    severity: row.severity,
    status: row.status,
    occurrences: Number(row.occurrences),
    affectedUsers: Number(row.affected_users),
    lastSeenAt: new Date(row.last_seen).toISOString(),
    appVersions: row.versions ?? [],
    sampleId: row.sample_id,
    errorMessage: row.error_message,
  };
}

const GROUP_QUERY = `
  WITH latest AS (
    SELECT DISTINCT ON (fingerprint) *
    FROM bug_reports ORDER BY fingerprint, created_at DESC
  ), agg AS (
    SELECT fingerprint,
      COUNT(*)::int AS occurrences,
      COUNT(DISTINCT account_id)::int AS affected_users,
      MAX(created_at) AS last_seen,
      ARRAY_AGG(DISTINCT app_version) AS versions
    FROM bug_reports GROUP BY fingerprint
  )
  SELECT l.fingerprint, l.id AS sample_id, l.error_code, l.source_process, l.severity,
         l.status, l.error_message, a.occurrences, a.affected_users, a.last_seen, a.versions
  FROM latest l JOIN agg a USING (fingerprint)
  WHERE ($1::text IS NULL OR l.status = $1)
  ORDER BY a.last_seen DESC
`;

function fence(text: string): string {
  return text.replace(/```/g, '``​`');
}

export function githubIssueMarkdown(detail: Omit<BugDetail, 'githubIssueMarkdown'>): string {
  const crumbLines = detail.breadcrumbs
    .map((b) => `- \`${b.ts}\` [${b.type}] ${b.message}`)
    .join('\n');
  return [
    `# [${detail.severity}] ${detail.errorCode}: ${fence(detail.errorMessage).slice(0, 180)}`,
    '',
    `- **Fingerprint**: \`${detail.fingerprint}\``,
    `- **Source process**: ${detail.sourceProcess}`,
    `- **Affected users**: ${detail.affectedUsers}`,
    `- **Occurrences**: ${detail.occurrences}`,
    `- **App versions**: ${detail.appVersions.join(', ') || 'unknown'}`,
    `- **OS**: ${detail.osVersion ?? 'unknown'}`,
    '',
    '## Stack trace',
    '```text',
    fence(detail.stackTrace ?? '(no stack trace)'),
    '```',
    '',
    '## Breadcrumbs (already sanitized)',
    crumbLines || '_none_',
    '',
    '## Notes',
    '- 本 Issue 由 AgentDesk 控制面自动生成，内容已执行服务端二次脱敏。',
  ].join('\n');
}

export class BugService {
  private onNewBug: ((group: BugGroup) => void) | null = null;

  constructor(private readonly pool: DbPool) {}

  setNewBugHook(hook: (group: BugGroup) => void): void {
    this.onNewBug = hook;
  }

  async report(
    input: BugReportInput,
    user: { id: string; departmentId: string },
  ): Promise<{ id: string; fingerprint: string; status: BugStatus }> {
    const message = redactText(input.errorMessage);
    const stack = redactText(input.stackTrace ?? '');
    const crumbs = redactBreadcrumbs(input.breadcrumbs);
    const applied = [...new Set([...message.applied, ...stack.applied, ...crumbs.applied])];
    if (applied.length) {
      crumbs.items.push({
        ts: new Date().toISOString(),
        type: 'redaction',
        message: `server-side redaction applied: ${applied.join(', ')}`,
      });
    }
    const fingerprint = computeFingerprint(input.errorCode, stack.text);
    let taskId: string | null = null;
    if (input.taskId && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(input.taskId)) {
      taskId = input.taskId;
    }
    const res = await this.pool.query<{ id: string; status: BugStatus }>(
      `INSERT INTO bug_reports (
         error_code, fingerprint, source_process, severity, app_version, os_version,
         account_id, task_id, error_message, stack_trace, sanitized_breadcrumbs, status
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'open')
       RETURNING id, status`,
      [
        input.errorCode,
        fingerprint,
        input.sourceProcess,
        input.severity ?? 'P2',
        input.appVersion,
        input.osVersion ?? null,
        user.id,
        taskId,
        message.text,
        stack.text || null,
        JSON.stringify(crumbs.items),
      ],
    );
    const row = res.rows[0]!;
    const group = await this.group(fingerprint);
    if (group && this.onNewBug) this.onNewBug(group);
    return { id: row.id, fingerprint, status: row.status };
  }

  async list(status?: BugStatus): Promise<BugGroup[]> {
    const res = await this.pool.query<GroupRow>(GROUP_QUERY, [status ?? null]);
    return res.rows.map(mapGroup);
  }

  private async group(fingerprint: string): Promise<BugGroup | null> {
    const rows = await this.list();
    return rows.find((g) => g.fingerprint === fingerprint) ?? null;
  }

  async detail(fingerprint: string): Promise<BugDetail> {
    const groups = await this.pool.query<GroupRow>(GROUP_QUERY, [null]);
    const group = groups.rows.map(mapGroup).find((g) => g.fingerprint === fingerprint);
    if (!group) throw notFound('Bug 指纹不存在');
    const sample = await this.pool.query<ReportRow>(
      `SELECT * FROM bug_reports WHERE fingerprint=$1 ORDER BY created_at DESC LIMIT 1`,
      [fingerprint],
    );
    const row = sample.rows[0]!;
    const partial = {
      ...group,
      stackTrace: row.stack_trace,
      breadcrumbs: row.sanitized_breadcrumbs ?? [],
      osVersion: row.os_version,
    };
    return { ...partial, githubIssueMarkdown: githubIssueMarkdown(partial) };
  }

  async updateStatus(
    fingerprint: string,
    status: BugStatus,
    actor: { id: string; name: string },
    ip?: string,
  ): Promise<{ updated: number }> {
    const res = await this.pool.query(
      `UPDATE bug_reports SET status=$1 WHERE fingerprint=$2`,
      [status, fingerprint],
    );
    if (res.rowCount === 0) throw notFound('Bug 指纹不存在');
    await writeAudit(this.pool, {
      actorId: actor.id,
      actorName: actor.name,
      action: 'bug.status_change',
      targetType: 'bug',
      targetId: fingerprint,
      riskLevel: status === 'resolved' ? 'low' : 'medium',
      detail: { status },
      ipAddress: ip,
    });
    return { updated: res.rowCount ?? 0 };
  }

  async exportBundle(fingerprint: string): Promise<{ filename: string; bundle: unknown }> {
    const groups = await this.pool.query<GroupRow>(GROUP_QUERY, [null]);
    const group = groups.rows.map(mapGroup).find((g) => g.fingerprint === fingerprint);
    if (!group) throw notFound('Bug 指纹不存在');
    const reports = await this.pool.query<ReportRow>(
      `SELECT * FROM bug_reports WHERE fingerprint=$1 ORDER BY created_at DESC LIMIT 100`,
      [fingerprint],
    );
    const bundle = {
      generatedAt: new Date().toISOString(),
      fingerprint,
      summary: group,
      reports: reports.rows.map((r) => ({
        id: r.id,
        errorCode: r.error_code,
        sourceProcess: r.source_process,
        severity: r.severity,
        appVersion: r.app_version,
        osVersion: r.os_version,
        status: r.status,
        createdAt: new Date(r.created_at).toISOString(),
        errorMessage: r.error_message,
        stackTrace: r.stack_trace,
        breadcrumbs: r.sanitized_breadcrumbs,
      })),
      note: '诊断包内容已在客户端与服务端双重脱敏，不含 Token / Cookie / 手机号 / 身份证 / 用户目录。',
    };
    return { filename: `diagnostic-${fingerprint.slice(0, 12)}.json`, bundle };
  }
}
