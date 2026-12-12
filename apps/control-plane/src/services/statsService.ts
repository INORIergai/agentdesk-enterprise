import type {
  AuditLogEntry,
  DepartmentQuota,
  McpToolRecord,
  OverviewStats,
  Page,
  Role,
  UserProfile,
} from '@agentdesk/shared-types';
import { badRequest, conflict, notFound } from '../lib/errors.js';
import { generatePassword, hashPassword } from '../lib/password.js';
import { hasRole } from '../lib/jwt.js';
import type { AppConfig } from '../config.js';
import type { DbPool } from '../db/pool.js';
import { writeAudit } from '../db/audit.js';

interface AuditRow {
  id: string;
  source: 'admin' | 'session';
  actor_name: string | null;
  action: string;
  target_type: string | null;
  target_id: string | null;
  risk_level: 'low' | 'medium' | 'high';
  detail: Record<string, unknown>;
  created_at: Date;
  total?: string;
}

export interface OverviewInputs {
  onlineClients: number;
}

export class StatsService {
  constructor(
    private readonly pool: DbPool,
    private readonly config: AppConfig,
  ) {}

  private mockFor(toolKey: string): boolean {
    if (toolKey === 'dify-workflow') return !this.config.difyBaseUrl;
    if (toolKey === 'teams') return !this.config.teamsConfigured;
    return false;
  }

  async connectors(): Promise<McpToolRecord[]> {
    const res = await this.pool.query<{
      id: string;
      tool_key: string;
      name: string;
      transport_type: 'cloud_http' | 'local_stdio';
      risk_level: 'low' | 'medium' | 'high';
      status: 'active' | 'deprecated' | 'disabled';
      endpoint_or_cmd: string;
    }>('SELECT * FROM mcp_tools ORDER BY tool_key');
    return res.rows.map((row) => ({
      id: row.id,
      toolKey: row.tool_key,
      name: row.name,
      transportType: row.transport_type,
      riskLevel: row.risk_level,
      status: row.status,
      endpointOrCmd: row.endpoint_or_cmd,
      mock: this.mockFor(row.tool_key),
    }));
  }

  async overview(input: OverviewInputs): Promise<OverviewStats> {
    const [
      clients,
      pendingAssets,
      openBugs,
      crashAccounts,
      totalAccounts,
      policyVersion,
      release,
      tasks24h,
      active7d,
    ] = await Promise.all([
      this.pool.query<{ total: string }>('SELECT COUNT(*)::text AS total FROM client_devices'),
      this.pool.query<{ total: string }>(
        `SELECT COUNT(*)::text AS total FROM asset_reviews WHERE status='pending'`,
      ),
      this.pool.query<{ total: string }>(
        `SELECT COUNT(*)::text AS total FROM bug_reports
         WHERE status IN ('open','triaging') AND severity IN ('P0','P1')`,
      ),
      this.pool.query<{ total: string }>(
        `SELECT COUNT(DISTINCT account_id)::text AS total FROM bug_reports
         WHERE account_id IS NOT NULL AND severity IN ('P0','P1')
           AND created_at > NOW() - INTERVAL '7 days'`,
      ),
      this.pool.query<{ total: string }>(`SELECT COUNT(*)::text AS total FROM accounts WHERE status='active'`),
      this.pool.query<{ version: string }>(
        `SELECT version FROM managed_policies
         WHERE scope_type='company' AND is_published=TRUE ORDER BY version DESC LIMIT 1`,
      ),
      this.pool.query<{ version: string }>(
        `SELECT version FROM ota_releases
         WHERE status IN ('published','rolling_out') ORDER BY published_at DESC NULLS LAST, created_at DESC LIMIT 1`,
      ),
      this.pool.query<{ total: string; cost: string }>(
        `SELECT COUNT(*)::text AS total, COALESCE(SUM(total_cost_cny),0)::text AS cost
         FROM tasks WHERE created_at > NOW() - INTERVAL '24 hours'`,
      ),
      this.pool.query<{ day: string; active: string; errors: string }>(
        `SELECT to_char(created_at, 'YYYY-MM-DD') AS day,
                COUNT(DISTINCT actor_id)::text AS active,
                COUNT(*) FILTER (WHERE event_type='error')::text AS errors
         FROM session_events
         WHERE created_at > NOW() - INTERVAL '7 days'
         GROUP BY 1`,
      ),
    ]);

    const series = new Map(active7d.rows.map((r) => [r.day, r]));
    const activeTerminals7d: OverviewStats['activeTerminals7d'] = [];
    for (let i = 6; i >= 0; i -= 1) {
      const d = new Date();
      d.setUTCDate(d.getUTCDate() - i);
      const day = d.toISOString().slice(0, 10);
      const row = series.get(day);
      activeTerminals7d.push({
        day,
        active: row ? Number(row.active) : 0,
        errors: row ? Number(row.errors) : 0,
      });
    }

    const total = Number(totalAccounts.rows[0]?.total ?? 0);
    const crashed = Number(crashAccounts.rows[0]?.total ?? 0);
    const crashFreeRate = total === 0 ? 1 : Math.round(((total - crashed) / total) * 10000) / 10000;

    return {
      onlineClients: input.onlineClients,
      totalClients: Number(clients.rows[0]?.total ?? 0),
      crashFreeRate,
      pendingAssets: Number(pendingAssets.rows[0]?.total ?? 0),
      openP0P1Bugs: Number(openBugs.rows[0]?.total ?? 0),
      activeTerminals7d,
      policyVersion: policyVersion.rows[0] ? Number(policyVersion.rows[0].version) : 0,
      currentRelease: release.rows[0]?.version ?? null,
      tasks24h: Number(tasks24h.rows[0]?.total ?? 0),
      cost24hCny: Number(tasks24h.rows[0]?.cost ?? 0),
    };
  }

  async quotas(): Promise<DepartmentQuota[]> {
    const res = await this.pool.query<{
      id: string;
      code: string;
      name: string;
      monthly_budget_cny: string;
      used_cny: string;
      member_count: string;
    }>(
      `SELECT d.id, d.code, d.name, d.monthly_budget_cny,
              COALESCE((
                SELECT SUM(se.cost_cny) FROM session_events se
                WHERE se.department_id=d.id
                  AND se.created_at >= date_trunc('month', NOW())
              ),0)::text AS used_cny,
              (SELECT COUNT(*) FROM accounts a WHERE a.department_id=d.id AND a.status='active')::text AS member_count
       FROM departments d ORDER BY d.code`,
    );
    return res.rows.map((row) => {
      const budget = Number(row.monthly_budget_cny);
      const used = Math.round(Number(row.used_cny) * 10000) / 10000;
      return {
        id: row.id,
        code: row.code,
        name: row.name,
        monthlyBudgetCny: budget,
        usedCny: used,
        memberCount: Number(row.member_count),
        degraded: budget > 0 && used >= budget,
      };
    });
  }

  async updateQuota(
    deptId: string,
    monthlyBudgetCny: number,
    actor: UserProfile,
    ip?: string,
  ): Promise<DepartmentQuota> {
    if (!Number.isFinite(monthlyBudgetCny) || monthlyBudgetCny < 0) {
      throw badRequest('BUDGET_INVALID', 'monthlyBudgetCny 必须为非负数');
    }
    const res = await this.pool.query(
      'UPDATE departments SET monthly_budget_cny=$2 WHERE id=$1 RETURNING id',
      [deptId, monthlyBudgetCny],
    );
    if (!res.rows[0]) throw notFound('部门不存在');
    await writeAudit(this.pool, {
      actorId: actor.id,
      actorName: actor.name,
      action: 'quota.update',
      targetType: 'department',
      targetId: deptId,
      riskLevel: 'medium',
      detail: { monthlyBudgetCny },
      ipAddress: ip,
    });
    const all = await this.quotas();
    return all.find((q) => q.id === deptId)!;
  }

  async audit(params: {
    source?: 'admin' | 'session';
    action?: string;
    from?: string;
    to?: string;
    limit: number;
    offset: number;
  }): Promise<Page<AuditLogEntry>> {
    const limit = Math.min(500, Math.max(1, params.limit));
    const offset = Math.max(0, params.offset);
    const sql = `
      WITH combined AS (
        SELECT al.id, 'admin'::text AS source, al.actor_name, al.action,
               al.target_type, al.target_id::text AS target_id, al.risk_level,
               al.detail, al.created_at
        FROM admin_audit_logs al
        UNION ALL
        SELECT se.id, 'session'::text AS source,
               COALESCE(a.name, se.actor_id) AS actor_name,
               se.event_type AS action, 'task'::text AS target_type,
               se.task_id::text AS target_id,
               CASE WHEN se.event_type IN ('guard_blocked','error') THEN 'high'
                    WHEN se.event_type IN ('approval_requested','approval_decided') THEN 'medium'
                    ELSE 'low' END AS risk_level,
               se.payload AS detail, se.created_at
        FROM session_events se
        LEFT JOIN accounts a ON a.id::text = se.actor_id
      )
      SELECT *, COUNT(*) OVER() AS total
      FROM combined
      WHERE ($1::text IS NULL OR source=$1)
        AND ($2::text IS NULL OR action=$2)
        AND ($3::timestamptz IS NULL OR created_at >= $3::timestamptz)
        AND ($4::timestamptz IS NULL OR created_at <= $4::timestamptz)
      ORDER BY created_at DESC, source ASC, id DESC
      LIMIT $5 OFFSET $6
    `;
    const res = await this.pool.query<AuditRow>(sql, [
      params.source ?? null,
      params.action ?? null,
      params.from ?? null,
      params.to ?? null,
      limit,
      offset,
    ]);
    const total = res.rows[0]?.total ? Number(res.rows[0].total) : 0;
    const items: AuditLogEntry[] = res.rows.map((row) => ({
      id: Number(row.id),
      source: row.source,
      actorName: row.actor_name,
      action: row.action,
      targetType: row.target_type,
      targetId: row.target_id,
      riskLevel: row.risk_level,
      detail: row.detail ?? {},
      createdAt: new Date(row.created_at).toISOString(),
    }));
    return { items, total };
  }

  async usageStats(user: UserProfile): Promise<{
    heatmap: Array<{ date: string; count: number; costCny: number }>;
    trend: Array<{ date: string; tasks: number; costCny: number }>;
    totals: { tasks: number; tokens: number; costCny: number };
  }> {
    const res = await this.pool.query<{
      day: string;
      tasks: string;
      tokens: string;
      cost: string;
    }>(
      `SELECT to_char(created_at,'YYYY-MM-DD') AS day,
              COUNT(*)::text AS tasks,
              COALESCE(SUM(total_tokens),0)::text AS tokens,
              COALESCE(SUM(total_cost_cny),0)::text AS cost
       FROM tasks
       WHERE initiator_id=$1 AND created_at > NOW() - INTERVAL '30 days'
       GROUP BY 1`,
      [user.id],
    );
    const byDay = new Map(res.rows.map((r) => [r.day, r]));
    const heatmap: Array<{ date: string; count: number; costCny: number }> = [];
    const trend: Array<{ date: string; tasks: number; costCny: number }> = [];
    for (let i = 29; i >= 0; i -= 1) {
      const d = new Date();
      d.setUTCDate(d.getUTCDate() - i);
      const day = d.toISOString().slice(0, 10);
      const row = byDay.get(day);
      const tasks = row ? Number(row.tasks) : 0;
      const cost = row ? Math.round(Number(row.cost) * 10000) / 10000 : 0;
      heatmap.push({ date: day, count: tasks, costCny: cost });
      trend.push({ date: day, tasks, costCny: cost });
    }
    const totals = await this.pool.query<{ tasks: string; tokens: string; cost: string }>(
      `SELECT COUNT(*)::text AS tasks, COALESCE(SUM(total_tokens),0)::text AS tokens,
              COALESCE(SUM(total_cost_cny),0)::text AS cost
       FROM tasks WHERE initiator_id=$1`,
      [user.id],
    );
    return {
      heatmap,
      trend,
      totals: {
        tasks: Number(totals.rows[0]?.tasks ?? 0),
        tokens: Number(totals.rows[0]?.tokens ?? 0),
        costCny: Math.round(Number(totals.rows[0]?.cost ?? 0) * 10000) / 10000,
      },
    };
  }

  async listAccounts(user: UserProfile): Promise<Array<Record<string, unknown>>> {
    if (!hasRole(user.role, 'dept_admin')) throw badRequest('FORBIDDEN', '无权限');
    const params: unknown[] = [];
    let where = '';
    if (user.role === 'dept_admin') {
      where = 'WHERE a.department_id=$1';
      params.push(user.departmentId);
    }
    const res = await this.pool.query(
      `SELECT a.id, a.email, a.name, a.role, a.status, a.employee_no,
              a.department_id, a.approver_id, d.name AS department_name, a.created_at
       FROM accounts a JOIN departments d ON d.id=a.department_id
       ${where}
       ORDER BY a.created_at`,
      params,
    );
    return res.rows.map((r) => ({
      id: r.id,
      email: r.email,
      name: r.name,
      role: r.role,
      status: r.status,
      employeeNo: r.employee_no,
      departmentId: r.department_id,
      departmentName: r.department_name,
      approverId: r.approver_id ?? null,
      createdAt: new Date(r.created_at).toISOString(),
    }));
  }

  async createAccount(
    actor: UserProfile,
    input: {
      email: string;
      name: string;
      role: Role;
      departmentId: string;
      password?: string;
      employeeNo?: string;
    },
    ip?: string,
  ): Promise<{
    account: Record<string, unknown>;
    /** 仅在既未显式指定、也无统一初始密码时（随机生成）返回，供一次性展示。 */
    initialPassword?: string;
    passwordSource: 'explicit' | 'unified' | 'generated';
  }> {
    const email = input.email.trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
      throw badRequest('EMAIL_INVALID', '邮箱格式非法');
    }
    if (!['employee', 'dept_admin', 'platform_admin'].includes(input.role)) {
      throw badRequest('ROLE_INVALID', '角色非法');
    }
    const dept = await this.pool.query('SELECT id FROM departments WHERE id=$1', [input.departmentId]);
    if (!dept.rows[0]) throw notFound('部门不存在');
    const duplicate = await this.pool.query('SELECT 1 FROM accounts WHERE lower(email)=lower($1)', [email]);
    if (duplicate.rowCount && duplicate.rowCount > 0) {
      throw conflict('EMAIL_EXISTS', '该邮箱账号已存在');
    }
    // 统一初始密码：显式指定 > INITIAL_ACCOUNT_PASSWORD（回退 SEED_ADMIN_PASSWORD）> 随机兜底。
    const explicit = input.password?.trim() || null;
    const unified = explicit ? null : this.config.initialAccountPassword;
    const generated = explicit || unified ? null : generatePassword();
    const password = explicit ?? unified ?? generated!;
    const passwordSource: 'explicit' | 'unified' | 'generated' = explicit
      ? 'explicit'
      : unified
        ? 'unified'
        : 'generated';
    const res = await this.pool.query<{ id: string }>(
      `INSERT INTO accounts (sso_sub, employee_no, name, email, password_hash, department_id, role)
       VALUES ($1,$2,$3,$4,$5,$6,$7)
       RETURNING id`,
      [
        `local:${email}`,
        input.employeeNo ?? null,
        input.name,
        email,
        hashPassword(password),
        input.departmentId,
        input.role,
      ],
    );
    await writeAudit(this.pool, {
      actorId: actor.id,
      actorName: actor.name,
      action: 'account.create',
      targetType: 'account',
      targetId: res.rows[0]!.id,
      riskLevel: input.role === 'platform_admin' ? 'high' : 'medium',
      detail: { email, role: input.role, departmentId: input.departmentId, passwordSource },
      ipAddress: ip,
    });
    const created = await this.pool.query(
      `SELECT a.id, a.email, a.name, a.role, a.status, a.employee_no,
              a.department_id, a.approver_id, d.name AS department_name, a.created_at
       FROM accounts a JOIN departments d ON d.id=a.department_id WHERE a.id=$1`,
      [res.rows[0]!.id],
    );
    const row = created.rows[0]!;
    return {
      account: {
        id: row.id,
        email: row.email,
        name: row.name,
        role: row.role,
        status: row.status,
        employeeNo: row.employee_no,
        departmentId: row.department_id,
        departmentName: row.department_name,
        approverId: row.approver_id ?? null,
        createdAt: new Date(row.created_at).toISOString(),
      },
      initialPassword: generated ?? undefined,
      passwordSource,
    };
  }

  /** 部门列表（用于账号管理下拉）。平台管理员可见全部；部门管理员仅本部门。 */
  async listDepartments(user: UserProfile): Promise<Array<{ id: string; code: string; name: string }>> {
    const res =
      user.role === 'dept_admin'
        ? await this.pool.query('SELECT id, code, name FROM departments WHERE id=$1 ORDER BY code', [user.departmentId])
        : await this.pool.query('SELECT id, code, name FROM departments ORDER BY code');
    return res.rows.map((r) => ({ id: r.id, code: r.code, name: r.name }));
  }

  private async fetchAccount(id: string): Promise<Record<string, unknown>> {
    const res = await this.pool.query(
      `SELECT a.id, a.email, a.name, a.role, a.status, a.employee_no,
              a.department_id, a.approver_id, d.name AS department_name, a.created_at
       FROM accounts a JOIN departments d ON d.id=a.department_id WHERE a.id=$1`,
      [id],
    );
    const row = res.rows[0];
    if (!row) throw notFound('账号不存在');
    return {
      id: row.id,
      email: row.email,
      name: row.name,
      role: row.role,
      status: row.status,
      employeeNo: row.employee_no,
      departmentId: row.department_id,
      departmentName: row.department_name,
      approverId: row.approver_id ?? null,
      createdAt: new Date(row.created_at).toISOString(),
    };
  }

  private async countActivePlatformAdmins(): Promise<number> {
    const res = await this.pool.query<{ c: number }>(
      "SELECT COUNT(*)::int AS c FROM accounts WHERE role='platform_admin' AND status='active'",
    );
    return Number(res.rows[0]?.c ?? 0);
  }

  /** 更新账号属性（角色 / 部门 / 状态 / 姓名 / 工号）。平台管理员操作。 */
  async updateAccount(
    actor: UserProfile,
    id: string,
    input: {
      name?: string;
      role?: Role;
      departmentId?: string;
      status?: 'active' | 'disabled';
      employeeNo?: string | null;
      approverId?: string | null;
    },
    ip?: string,
  ): Promise<Record<string, unknown>> {
    const target = await this.pool.query<{ role: Role; status: string }>(
      'SELECT role, status FROM accounts WHERE id=$1',
      [id],
    );
    const current = target.rows[0];
    if (!current) throw notFound('账号不存在');

    if (id === actor.id && input.status === 'disabled') {
      throw badRequest('SELF_DISABLE', '不能禁用自己的账号');
    }
    if (id === actor.id && input.role && input.role !== 'platform_admin') {
      throw badRequest('SELF_DEMOTE', '不能降低自己的平台管理员权限');
    }
    const removingAdmin =
      current.role === 'platform_admin' &&
      current.status === 'active' &&
      ((input.role !== undefined && input.role !== 'platform_admin') || input.status === 'disabled');
    if (removingAdmin && (await this.countActivePlatformAdmins()) <= 1) {
      throw badRequest('LAST_PLATFORM_ADMIN', '系统必须保留至少一个启用的平台管理员');
    }
    if (input.departmentId) {
      const dept = await this.pool.query('SELECT 1 FROM departments WHERE id=$1', [input.departmentId]);
      if (!dept.rows[0]) throw notFound('部门不存在');
    }
    if (input.approverId) {
      const candidate = await this.pool.query("SELECT 1 FROM accounts WHERE id=$1 AND status='active'", [
        input.approverId,
      ]);
      if (!candidate.rows[0]) throw notFound('审批人不存在或已停用');
    }

    const sets: string[] = [];
    const params: unknown[] = [];
    const push = (col: string, value: unknown) => {
      params.push(value);
      sets.push(`${col}=$${params.length}`);
    };
    if (input.name !== undefined) push('name', input.name);
    if (input.role !== undefined) push('role', input.role);
    if (input.departmentId !== undefined) push('department_id', input.departmentId);
    if (input.status !== undefined) push('status', input.status);
    if (input.employeeNo !== undefined) push('employee_no', input.employeeNo);
    if (input.approverId !== undefined) push('approver_id', input.approverId);
    if (sets.length === 0) return this.fetchAccount(id);
    params.push(id);
    await this.pool.query(`UPDATE accounts SET ${sets.join(', ')} WHERE id=$${params.length}`, params);

    await writeAudit(this.pool, {
      actorId: actor.id,
      actorName: actor.name,
      action: 'account.update',
      targetType: 'account',
      targetId: id,
      riskLevel: input.role !== undefined || input.status !== undefined ? 'high' : 'medium',
      detail: {
        name: input.name,
        role: input.role,
        departmentId: input.departmentId,
        status: input.status,
        employeeNo: input.employeeNo,
        approverId: input.approverId,
      },
      ipAddress: ip,
    });
    return this.fetchAccount(id);
  }

  /** 重置账号密码：未提供密码时回落到统一初始密码（无统一口令则随机生成并一次性返回）。 */
  async resetAccountPassword(
    actor: UserProfile,
    id: string,
    password?: string,
    ip?: string,
  ): Promise<{
    id: string;
    initialPassword?: string;
    passwordSource: 'explicit' | 'unified' | 'generated';
  }> {
    const target = await this.pool.query('SELECT 1 FROM accounts WHERE id=$1', [id]);
    if (!target.rows[0]) throw notFound('账号不存在');
    const explicit = password?.trim() || null;
    const unified = explicit ? null : this.config.initialAccountPassword;
    const generated = explicit || unified ? null : generatePassword();
    const pwd = explicit ?? unified ?? generated!;
    const passwordSource: 'explicit' | 'unified' | 'generated' = explicit
      ? 'explicit'
      : unified
        ? 'unified'
        : 'generated';
    await this.pool.query('UPDATE accounts SET password_hash=$1 WHERE id=$2', [hashPassword(pwd), id]);
    await writeAudit(this.pool, {
      actorId: actor.id,
      actorName: actor.name,
      action: 'account.reset_password',
      targetType: 'account',
      targetId: id,
      riskLevel: 'high',
      detail: { passwordSource },
      ipAddress: ip,
    });
    return { id, initialPassword: generated ?? undefined, passwordSource };
  }

  /** 删除（软删除：置为 disabled）。审计与引用完整性优先，不做物理删除。 */
  async deleteAccount(
    actor: UserProfile,
    id: string,
    ip?: string,
  ): Promise<{ id: string; status: 'disabled' }> {
    if (id === actor.id) throw badRequest('SELF_DELETE', '不能删除自己的账号');
    const target = await this.pool.query<{ role: Role; status: string }>(
      'SELECT role, status FROM accounts WHERE id=$1',
      [id],
    );
    const current = target.rows[0];
    if (!current) throw notFound('账号不存在');
    if (
      current.role === 'platform_admin' &&
      current.status === 'active' &&
      (await this.countActivePlatformAdmins()) <= 1
    ) {
      throw badRequest('LAST_PLATFORM_ADMIN', '系统必须保留至少一个启用的平台管理员');
    }
    await this.pool.query("UPDATE accounts SET status='disabled' WHERE id=$1", [id]);
    await writeAudit(this.pool, {
      actorId: actor.id,
      actorName: actor.name,
      action: 'account.delete',
      targetType: 'account',
      targetId: id,
      riskLevel: 'high',
      detail: { mode: 'soft_delete' },
      ipAddress: ip,
    });
    return { id, status: 'disabled' };
  }
}
