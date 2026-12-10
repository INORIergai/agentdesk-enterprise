import type { RoleManifest } from '@agentdesk/shared-types';
import { badRequest, notFound } from '../lib/errors.js';
import { writeAudit } from '../db/audit.js';
import type { DbPool } from '../db/pool.js';

export type ApprovalMode = 'off' | 'enterprise' | 'all';

export interface AgentRuntimeSettings {
  employeeKey: string;
  name: string;
  version: string;
  enabled: boolean;
  approvalMode: ApprovalMode;
  /** null 表示沿用 Manifest 声明 */
  maxLoops: number | null;
  budgetCny: number | null;
  toolsAllow: string[] | null;
  toolsDeny: string[] | null;
  promptAppend: string;
  manifestDefaults: {
    maxLoops: number;
    budgetCny: number;
    toolsAllow: string[];
    toolsDeny: string[];
    highRisk: string[];
    writePolicy: RoleManifest['boundaries']['write_policy'];
  };
  updatedAt: string | null;
}

interface Row {
  employee_key: string;
  name: string;
  version: string;
  manifest_json: RoleManifest;
  enabled: boolean | null;
  approval_mode: ApprovalMode | null;
  max_loops: number | null;
  budget_cny: string | null;
  tools_allow: string[] | null;
  tools_deny: string[] | null;
  prompt_append: string | null;
  updated_at: Date | null;
}

function mapRow(r: Row): AgentRuntimeSettings {
  const b = r.manifest_json?.boundaries;
  return {
    employeeKey: r.employee_key,
    name: r.name,
    version: r.version,
    enabled: r.enabled ?? true,
    approvalMode: r.approval_mode ?? 'off',
    maxLoops: r.max_loops == null ? null : Number(r.max_loops),
    budgetCny: r.budget_cny == null ? null : Number(r.budget_cny),
    toolsAllow: r.tools_allow ?? null,
    toolsDeny: r.tools_deny ?? null,
    promptAppend: r.prompt_append ?? '',
    manifestDefaults: {
      maxLoops: b?.max_loops ?? 8,
      budgetCny: Number(b?.budget_per_task_cny ?? 3),
      toolsAllow: r.manifest_json?.tools?.allow ?? [],
      toolsDeny: r.manifest_json?.tools?.deny ?? [],
      highRisk: b?.approval?.high_risk ?? [],
      writePolicy: b?.write_policy ?? 'workspace_output_only',
    },
    updatedAt: r.updated_at ? new Date(r.updated_at).toISOString() : null,
  };
}

/**
 * 逐 Agent 运行配置：管理员在这里调审批模式、循环上限、预算、工具白名单与提示词追加，
 * 引擎以「运行配置 > Manifest 默认」生效，并把快照写进任务，保证同任务内口径一致。
 */
export class AgentRuntimeService {
  constructor(private readonly pool: DbPool) {}

  private async query(where = '', params: unknown[] = []): Promise<Row[]> {
    const res = await this.pool.query<Row>(
      `SELECT e.employee_key, e.name, e.version, e.manifest_json,
              r.enabled, r.approval_mode, r.max_loops, r.budget_cny,
              r.tools_allow, r.tools_deny, r.prompt_append, r.updated_at
         FROM ai_employees e
         LEFT JOIN ai_employee_runtime r ON r.employee_key = e.employee_key
        WHERE e.is_active_release = TRUE ${where}
        ORDER BY e.name`,
      params,
    );
    return res.rows;
  }

  async list(): Promise<AgentRuntimeSettings[]> {
    return (await this.query()).map(mapRow);
  }

  async get(employeeKey: string): Promise<AgentRuntimeSettings | null> {
    const rows = await this.query('AND e.employee_key = $1', [employeeKey]);
    return rows[0] ? mapRow(rows[0]) : null;
  }

  async save(
    actor: { id: string; name: string },
    employeeKey: string,
    patch: {
      enabled?: boolean;
      approvalMode?: ApprovalMode;
      maxLoops?: number | null;
      budgetCny?: number | null;
      toolsAllow?: string[] | null;
      toolsDeny?: string[] | null;
      promptAppend?: string;
    },
    ip?: string,
  ): Promise<AgentRuntimeSettings> {
    const employee = await this.pool.query<{ id: string }>(
      'SELECT id FROM ai_employees WHERE employee_key=$1 AND is_active_release=TRUE',
      [employeeKey],
    );
    if (!employee.rows[0]) throw notFound('AI 员工不存在或未上架');
    if (patch.approvalMode && !['off', 'enterprise', 'all'].includes(patch.approvalMode)) {
      throw badRequest('APPROVAL_MODE_INVALID', 'approvalMode 只能是 off / enterprise / all');
    }
    if (patch.maxLoops != null && (patch.maxLoops < 1 || patch.maxLoops > 50)) {
      throw badRequest('MAX_LOOPS_INVALID', '循环上限需在 1-50 之间');
    }
    if (patch.budgetCny != null && (patch.budgetCny < 0 || patch.budgetCny > 500)) {
      throw badRequest('BUDGET_INVALID', '单任务预算需在 0-500 元之间');
    }

    await this.pool.query(
      `INSERT INTO ai_employee_runtime
         (employee_key, enabled, approval_mode, max_loops, budget_cny, tools_allow, tools_deny, prompt_append, updated_by, updated_at)
       VALUES ($1, COALESCE($2, TRUE), COALESCE($3, 'off'), $4, $5, $6, $7, COALESCE($8, ''), $9, NOW())
       ON CONFLICT (employee_key) DO UPDATE SET
         enabled       = COALESCE($2, ai_employee_runtime.enabled),
         approval_mode = COALESCE($3, ai_employee_runtime.approval_mode),
         max_loops     = CASE WHEN $10 THEN $4 ELSE ai_employee_runtime.max_loops END,
         budget_cny    = CASE WHEN $11 THEN $5 ELSE ai_employee_runtime.budget_cny END,
         tools_allow   = CASE WHEN $12 THEN $6 ELSE ai_employee_runtime.tools_allow END,
         tools_deny    = CASE WHEN $13 THEN $7 ELSE ai_employee_runtime.tools_deny END,
         prompt_append = COALESCE($8, ai_employee_runtime.prompt_append),
         updated_by    = $9,
         updated_at    = NOW()`,
      [
        employeeKey,
        patch.enabled ?? null,
        patch.approvalMode ?? null,
        patch.maxLoops ?? null,
        patch.budgetCny ?? null,
        patch.toolsAllow ?? null,
        patch.toolsDeny ?? null,
        patch.promptAppend ?? null,
        actor.id,
        Object.prototype.hasOwnProperty.call(patch, 'maxLoops'),
        Object.prototype.hasOwnProperty.call(patch, 'budgetCny'),
        Object.prototype.hasOwnProperty.call(patch, 'toolsAllow'),
        Object.prototype.hasOwnProperty.call(patch, 'toolsDeny'),
      ],
    );

    await writeAudit(this.pool, {
      actorId: actor.id,
      actorName: actor.name,
      action: 'agent.runtime.update',
      targetType: 'ai_employee',
      targetId: employeeKey,
      riskLevel: 'high',
      detail: { ...patch },
      ipAddress: ip,
    });

    const saved = await this.get(employeeKey);
    if (!saved) throw notFound('AI 员工不存在或未上架');
    return saved;
  }
}
