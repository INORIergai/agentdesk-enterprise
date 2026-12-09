import type {
  EffectivePolicy,
  ManagedPolicyRecord,
  PolicyPayload,
} from '@agentdesk/shared-types';
import { badRequest, notFound } from '../lib/errors.js';
import { mergePolicies, type PolicyLayer } from '../lib/policy.js';
import type { DbPool } from '../db/pool.js';
import { writeAudit } from '../db/audit.js';

interface PolicyRow {
  id: string;
  version: string;
  scope_type: 'company' | 'department';
  department_id: string | null;
  policy_json: PolicyPayload;
  locked_fields: string[];
  is_published: boolean;
  published_at: Date | null;
  published_by_name: string | null;
}

function mapRecord(row: PolicyRow): ManagedPolicyRecord {
  return {
    id: row.id,
    version: Number(row.version),
    scopeType: row.scope_type,
    departmentId: row.department_id,
    policy: row.policy_json ?? {},
    lockedFields: row.locked_fields ?? [],
    isPublished: row.is_published,
    publishedAt: row.published_at ? new Date(row.published_at).toISOString() : null,
    publishedByName: row.published_by_name ?? undefined,
  };
}

export interface RuntimeLlmConfig {
  source: 'database' | 'env' | 'none';
  baseUrl: string | null;
  model: string;
}

export class PolicyService {
  constructor(
    private readonly pool: DbPool,
    /**
     * 运行期模型网关配置（唯一事实源：管理端「模型网关配置」写入的 app_settings）。
     * 策略里的 llm.gatewayUrl 仅作为默认值；一旦管理端配置了数据库值，以数据库为准，
     * 避免“管理端改了网关、客户端策略仍是旧地址”的双源不一致。
     */
    private readonly runtimeLlm?: () => Promise<RuntimeLlmConfig>,
  ) {}

  private async publishedLayer(
    scopeType: 'company' | 'department',
    departmentId?: string | null,
  ): Promise<PolicyLayer | null> {
    const res = await this.pool.query<PolicyRow>(
      `SELECT p.*, a.name AS published_by_name
       FROM managed_policies p
       LEFT JOIN accounts a ON a.id = p.published_by
       WHERE p.scope_type = $1
         AND p.is_published = TRUE
         AND ($1 = 'company' OR p.department_id = $2)
       ORDER BY p.version DESC LIMIT 1`,
      [scopeType, departmentId ?? null],
    );
    const row = res.rows[0];
    if (!row) return null;
    return {
      version: Number(row.version),
      policy: row.policy_json ?? {},
      lockedFields: row.locked_fields ?? [],
    };
  }

  async getEffective(
    departmentId: string | null,
    userPrefs?: PolicyPayload | null,
  ): Promise<EffectivePolicy> {
    const [company, department] = await Promise.all([
      this.publishedLayer('company'),
      departmentId ? this.publishedLayer('department', departmentId) : Promise.resolve(null),
    ]);
    const effective = mergePolicies({ company, department, userPrefs });
    if (this.runtimeLlm) {
      try {
        const llm = await this.runtimeLlm();
        if (llm.source === 'database') {
          if (llm.baseUrl) effective.policy['llm.gatewayUrl'] = llm.baseUrl;
          if (llm.model) effective.policy['llm.defaultModel'] = llm.model;
          effective.sources['llm.gatewayUrl'] = 'company';
          effective.sources['llm.defaultModel'] = 'company';
        }
      } catch {
        // 运行期配置不可用时回退到策略默认值，不能阻断策略下发。
      }
    }
    return effective;
  }

  async list(): Promise<ManagedPolicyRecord[]> {
    const res = await this.pool.query<PolicyRow>(
      `SELECT p.*, a.name AS published_by_name
       FROM managed_policies p
       LEFT JOIN accounts a ON a.id = p.published_by
       ORDER BY p.version DESC`,
    );
    const rows = res.rows.map(mapRecord);
    const latestPublished = new Map<string, ManagedPolicyRecord>();
    const drafts: ManagedPolicyRecord[] = [];
    for (const record of rows) {
      if (!record.isPublished) {
        drafts.push(record);
        continue;
      }
      const key = `${record.scopeType}:${record.departmentId ?? 'all'}`;
      if (!latestPublished.has(key)) latestPublished.set(key, record);
    }
    return [...latestPublished.values(), ...drafts];
  }

  async publish(input: {
    scopeType: 'company' | 'department';
    departmentId?: string | null;
    policy: PolicyPayload;
    lockedFields: string[];
    actorId: string;
    actorName: string;
    ip?: string;
  }): Promise<ManagedPolicyRecord> {
    if (input.scopeType === 'department' && !input.departmentId) {
      throw badRequest('DEPARTMENT_REQUIRED', '部门策略必须提供 departmentId');
    }
    if (input.scopeType === 'company' && input.departmentId) {
      throw badRequest('DEPARTMENT_NOT_ALLOWED', '公司策略不能指定 departmentId');
    }
    if (typeof input.policy !== 'object' || input.policy === null || Array.isArray(input.policy)) {
      throw badRequest('POLICY_INVALID', 'policy 必须是对象');
    }
    const lockedFields = [...new Set(input.lockedFields ?? [])];
    const res = await this.pool.query<{ id: string; version: string; published_at: Date }>(
      `INSERT INTO managed_policies
         (scope_type, department_id, policy_json, locked_fields, is_published, published_by, published_at)
       VALUES ($1,$2,$3,$4,TRUE,$5,NOW())
       RETURNING id, version, published_at`,
      [
        input.scopeType,
        input.scopeType === 'department' ? input.departmentId : null,
        JSON.stringify(input.policy),
        lockedFields,
        input.actorId,
      ],
    );
    const row = res.rows[0]!;
    await writeAudit(this.pool, {
      actorId: input.actorId,
      actorName: input.actorName,
      action: 'policy.publish',
      targetType: 'managed_policy',
      targetId: row.id,
      riskLevel: 'medium',
      detail: {
        scopeType: input.scopeType,
        departmentId: input.departmentId ?? null,
        version: Number(row.version),
        lockedFields,
      },
      ipAddress: input.ip,
    });
    return {
      id: row.id,
      version: Number(row.version),
      scopeType: input.scopeType,
      departmentId: input.departmentId ?? null,
      policy: input.policy,
      lockedFields,
      isPublished: true,
      publishedAt: new Date(row.published_at).toISOString(),
      publishedByName: input.actorName,
    };
  }

  async latestCompanyVersion(): Promise<number> {
    const res = await this.pool.query<{ version: string }>(
      `SELECT version FROM managed_policies
       WHERE scope_type='company' AND is_published=TRUE ORDER BY version DESC LIMIT 1`,
    );
    return res.rows[0] ? Number(res.rows[0].version) : 0;
  }

  async requireDepartment(departmentId: string): Promise<void> {
    const res = await this.pool.query('SELECT 1 FROM departments WHERE id = $1', [departmentId]);
    if (res.rowCount === 0) throw notFound('部门不存在');
  }
}
