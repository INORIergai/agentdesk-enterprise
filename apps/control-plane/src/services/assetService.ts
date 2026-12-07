import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import type {
  AiEmployeeDetail,
  AiEmployeeSummary,
  AssetReview,
  RoleManifest,
  SkillSummary,
  UserProfile,
  Visibility,
} from '@agentdesk/shared-types';
import { badRequest, conflict, forbidden, notFound } from '../lib/errors.js';
import { normalizeManifestInput } from '../lib/manifest.js';
import { scanText, type SecurityScanReport } from '../lib/scanner.js';
import { compareVersions } from '../lib/rollout.js';
import { hasRole } from '../lib/jwt.js';
import type { AppConfig } from '../config.js';
import type { DbPool } from '../db/pool.js';
import { writeAudit } from '../db/audit.js';

interface EmployeeRow {
  id: string;
  employee_key: string;
  version: string;
  name: string;
  visibility: Visibility;
  status: 'draft' | 'reviewing' | 'certified' | 'retired';
  accept_mode: 'off' | 'observe' | 'auto';
  owner_id: string;
  department_id: string;
  manifest_yaml: string;
  manifest_json: RoleManifest;
  golden_dataset_id: string | null;
  is_active_release: boolean;
  owner_name: string;
  department_name: string;
}

interface SkillRow {
  id: string;
  skill_key: string;
  version: string;
  name: string;
  visibility: Visibility;
  status: 'draft' | 'reviewing' | 'certified' | 'retired';
  risk_level: 'low' | 'medium' | 'high';
  security_scan_status: 'pending' | 'passed' | 'failed';
  source_license: string | null;
  required_mcp_keys: string[];
  owner_name: string;
  owner_id: string;
  department_id: string;
  package_object_key: string;
  manifest_frontmatter: Record<string, unknown>;
}

interface ReviewRow {
  id: string;
  asset_type: 'ai_employee' | 'skill' | 'mcp_tool';
  asset_id: string;
  target_visibility: 'department' | 'company';
  submitter_id: string;
  reviewer_id: string | null;
  status: 'pending' | 'approved' | 'rejected';
  eval_pass_rate: string | null;
  review_comment: string | null;
  created_at: Date;
  decided_at: Date | null;
  security_scan_status: string | null;
  security_scan_report: SecurityScanReport | Record<string, unknown>;
  asset_name: string | null;
  asset_version: string | null;
  submitter_name: string | null;
}

const EMPLOYEE_SELECT = `
  SELECT e.*, a.name AS owner_name, d.name AS department_name
  FROM ai_employees e
  JOIN accounts a ON a.id = e.owner_id
  JOIN departments d ON d.id = e.department_id
`;

const SKILL_SELECT = `
  SELECT s.*, a.name AS owner_name
  FROM skills s JOIN accounts a ON a.id = s.owner_id
`;

function employeeSummary(row: EmployeeRow): AiEmployeeSummary {
  return {
    id: row.id,
    employeeKey: row.employee_key,
    version: row.version,
    name: row.name,
    visibility: row.visibility,
    status: row.status,
    acceptMode: row.accept_mode,
    ownerName: row.owner_name,
    departmentName: row.department_name,
    mission: row.manifest_json?.mission ?? '',
    isActiveRelease: row.is_active_release,
  };
}

function employeeDetail(row: EmployeeRow): AiEmployeeDetail {
  return { ...employeeSummary(row), manifestYaml: row.manifest_yaml, manifest: row.manifest_json };
}

function skillSummary(row: SkillRow): SkillSummary {
  return {
    id: row.id,
    skillKey: row.skill_key,
    version: row.version,
    name: row.name,
    visibility: row.visibility,
    status: row.status,
    riskLevel: row.risk_level,
    securityScanStatus: row.security_scan_status,
    sourceLicense: row.source_license,
    requiredMcpKeys: row.required_mcp_keys ?? [],
    ownerName: row.owner_name,
  };
}

function reviewDto(row: ReviewRow): AssetReview {
  return {
    id: row.id,
    assetType: row.asset_type,
    assetId: row.asset_id,
    assetName: row.asset_name ?? '(unknown)',
    assetVersion: row.asset_version ?? '',
    targetVisibility: row.target_visibility,
    submitterName: row.submitter_name ?? '',
    status: row.status,
    evalPassRate: row.eval_pass_rate === null ? null : Number(row.eval_pass_rate),
    securityScanStatus: row.security_scan_status ?? undefined,
    reviewComment: row.review_comment,
    createdAt: new Date(row.created_at).toISOString(),
  };
}

const REVIEW_SELECT = `
  SELECT r.*,
         COALESCE(e.name, s.name, m.name) AS asset_name,
         COALESCE(e.version, s.version) AS asset_version,
         a.name AS submitter_name
  FROM asset_reviews r
  LEFT JOIN ai_employees e ON r.asset_type='ai_employee' AND e.id=r.asset_id
  LEFT JOIN skills s ON r.asset_type='skill' AND s.id=r.asset_id
  LEFT JOIN mcp_tools m ON r.asset_type='mcp_tool' AND m.id=r.asset_id
  LEFT JOIN accounts a ON a.id=r.submitter_id
`;

export class AssetService {
  constructor(
    private readonly pool: DbPool,
    private readonly config: AppConfig,
  ) {}

  private async visibleEmployees(user: UserProfile, scope?: Visibility): Promise<EmployeeRow[]> {
    const res = await this.pool.query<EmployeeRow>(
      `${EMPLOYEE_SELECT}
       WHERE (
         e.owner_id = $1
         OR (e.visibility='department' AND e.status='certified' AND e.department_id=$2)
         OR (e.visibility='company' AND e.status='certified')
       )
         AND ($3::text IS NULL OR e.visibility=$3)
       ORDER BY e.employee_key, e.is_active_release DESC, e.created_at DESC`,
      [user.id, user.departmentId, scope ?? null],
    );
    const chosen = new Map<string, EmployeeRow>();
    for (const row of res.rows) {
      const existing = chosen.get(row.employee_key);
      if (!existing) {
        chosen.set(row.employee_key, row);
        continue;
      }
      if (!existing.is_active_release && row.is_active_release) {
        chosen.set(row.employee_key, row);
      } else if (
        existing.is_active_release === row.is_active_release &&
        compareVersions(row.version, existing.version) > 0
      ) {
        chosen.set(row.employee_key, row);
      }
    }
    return [...chosen.values()];
  }

  async marketEmployees(user: UserProfile, scope?: Visibility): Promise<AiEmployeeSummary[]> {
    return (await this.visibleEmployees(user, scope)).map(employeeSummary);
  }

  async employeeDetail(user: UserProfile, key: string): Promise<AiEmployeeDetail> {
    const rows = await this.visibleEmployees(user);
    const row = rows.find((r) => r.employee_key === key);
    if (!row) throw notFound('AI 员工不存在或不可见');
    return employeeDetail(row);
  }

  private async visibleSkills(user: UserProfile, scope?: Visibility): Promise<SkillRow[]> {
    const res = await this.pool.query<SkillRow>(
      `${SKILL_SELECT}
       WHERE (
         s.owner_id = $1
         OR (s.visibility='department' AND s.status='certified' AND s.department_id=$2)
         OR (s.visibility='company' AND s.status='certified')
       )
         AND ($3::text IS NULL OR s.visibility=$3)
       ORDER BY s.skill_key, s.created_at DESC`,
      [user.id, user.departmentId, scope ?? null],
    );
    const chosen = new Map<string, SkillRow>();
    for (const row of res.rows) {
      const existing = chosen.get(row.skill_key);
      if (!existing || compareVersions(row.version, existing.version) > 0) {
        chosen.set(row.skill_key, row);
      }
    }
    return [...chosen.values()];
  }

  async marketSkills(user: UserProfile, scope?: Visibility): Promise<SkillSummary[]> {
    return (await this.visibleSkills(user, scope)).map(skillSummary);
  }

  private async employeeById(id: string): Promise<EmployeeRow> {
    const res = await this.pool.query<EmployeeRow>(`${EMPLOYEE_SELECT} WHERE e.id=$1`, [id]);
    const row = res.rows[0];
    if (!row) throw notFound('AI 员工不存在');
    return row;
  }

  async saveEmployee(
    user: UserProfile,
    body: { manifest?: unknown; manifestYaml?: string },
    ip?: string,
  ): Promise<AiEmployeeDetail> {
    const { manifest, manifestYaml } = normalizeManifestInput(body, this.config.specsDir);
    const exists = await this.pool.query(
      'SELECT 1 FROM ai_employees WHERE employee_key=$1 AND version=$2',
      [manifest.id, manifest.version],
    );
    if (exists.rowCount && exists.rowCount > 0) {
      throw conflict('VERSION_EXISTS', `AI 员工 ${manifest.id}@${manifest.version} 已存在，请使用 PUT 更新`);
    }
    const res = await this.pool.query<{ id: string }>(
      `INSERT INTO ai_employees (
         employee_key, version, name, visibility, status, accept_mode, owner_id,
         department_id, manifest_yaml, manifest_json, golden_dataset_id, is_active_release
       ) VALUES ($1,$2,$3,$4,'draft',$5,$6,$7,$8,$9,$10,FALSE)
       RETURNING id`,
      [
        manifest.id,
        manifest.version,
        manifest.name,
        manifest.visibility,
        manifest.eval?.accept_mode ?? 'observe',
        user.id,
        user.departmentId,
        manifestYaml,
        JSON.stringify(manifest),
        manifest.eval?.golden_dataset_id ?? null,
      ],
    );
    await writeAudit(this.pool, {
      actorId: user.id,
      actorName: user.name,
      action: 'asset.employee_save',
      targetType: 'ai_employee',
      targetId: res.rows[0]!.id,
      riskLevel: 'low',
      detail: { employeeKey: manifest.id, version: manifest.version },
      ipAddress: ip,
    });
    return employeeDetail(await this.employeeById(res.rows[0]!.id));
  }

  async updateEmployee(
    user: UserProfile,
    id: string,
    body: { manifest?: unknown; manifestYaml?: string },
    ip?: string,
  ): Promise<AiEmployeeDetail> {
    const existing = await this.employeeById(id);
    if (existing.owner_id !== user.id && !hasRole(user.role, 'platform_admin')) {
      throw forbidden('只能编辑自己创建的 AI 员工草稿');
    }
    if (existing.status !== 'draft') {
      throw conflict('ASSET_NOT_EDITABLE', '只有 draft 状态的资产可以编辑');
    }
    const { manifest, manifestYaml } = normalizeManifestInput(body, this.config.specsDir);
    await this.pool.query(
      `UPDATE ai_employees SET
         version=$2, name=$3, visibility=$4, accept_mode=$5,
         manifest_yaml=$6, manifest_json=$7, golden_dataset_id=$8
       WHERE id=$1`,
      [
        id,
        manifest.version,
        manifest.name,
        manifest.visibility,
        manifest.eval?.accept_mode ?? 'observe',
        manifestYaml,
        JSON.stringify(manifest),
        manifest.eval?.golden_dataset_id ?? null,
      ],
    );
    await writeAudit(this.pool, {
      actorId: user.id,
      actorName: user.name,
      action: 'asset.employee_update',
      targetType: 'ai_employee',
      targetId: id,
      riskLevel: 'low',
      detail: { employeeKey: manifest.id, version: manifest.version },
      ipAddress: ip,
    });
    return employeeDetail(await this.employeeById(id));
  }

  async evaluatePassRate(employeeKey: string, goldenDatasetId: string | null): Promise<number | null> {
    const res = await this.pool.query<{ total: string; accepted: string }>(
      `SELECT COUNT(*)::text AS total,
              COUNT(*) FILTER (WHERE human_verdict='accepted')::text AS accepted
       FROM eval_samples
       WHERE ai_employee_key=$1 AND ($2::text IS NULL OR dataset_id=$2)`,
      [employeeKey, goldenDatasetId],
    );
    const total = Number(res.rows[0]?.total ?? 0);
    if (total === 0) return null;
    return Math.round((Number(res.rows[0]!.accepted) / total) * 10000) / 10000;
  }

  private collectScanText(manifestYaml: string, manifest: RoleManifest): string {
    const parts = [manifestYaml];
    for (const step of manifest.process ?? []) {
      const [key, version] = step.skill.split('@');
      if (!key) continue;
      const file = path.join(this.config.skillsDataDir, `${key}-${version}.md`);
      if (existsSync(file)) {
        parts.push(readFileSync(file, 'utf8'));
      }
    }
    return parts.join('\n');
  }

  async submitEmployee(
    user: UserProfile,
    id: string,
    ip?: string,
  ): Promise<AssetReview> {
    const row = await this.employeeById(id);
    if (row.owner_id !== user.id && !hasRole(user.role, 'platform_admin')) {
      throw forbidden('只能提交自己创建的 AI 员工');
    }
    if (!['draft', 'reviewing'].includes(row.status)) {
      throw conflict('ASSET_NOT_SUBMITTABLE', '当前状态不可提交审核');
    }
    const target = row.manifest_json.visibility;
    if (target !== 'department' && target !== 'company') {
      throw badRequest('VISIBILITY_INVALID', '提交审核前请将 visibility 设置为 department 或 company');
    }
    const pending = await this.pool.query(
      `SELECT 1 FROM asset_reviews
       WHERE asset_type='ai_employee' AND asset_id=$1 AND status='pending'`,
      [id],
    );
    if (pending.rowCount && pending.rowCount > 0) {
      throw conflict('REVIEW_PENDING', '该资产已有待审核记录');
    }
    const evalRate = await this.evaluatePassRate(row.employee_key, row.golden_dataset_id);
    const scan = scanText(this.collectScanText(row.manifest_yaml, row.manifest_json));
    const res = await this.pool.query<ReviewRow>(
      `INSERT INTO asset_reviews
         (asset_type, asset_id, target_visibility, submitter_id, status, eval_pass_rate,
          security_scan_status, security_scan_report)
       VALUES ('ai_employee',$1,$2,$3,'pending',$4,$5,$6)
       RETURNING *`,
      [
        id,
        target,
        user.id,
        evalRate,
        scan.passed ? 'passed' : 'failed',
        JSON.stringify(scan),
      ],
    );
    await this.pool.query(`UPDATE ai_employees SET status='reviewing' WHERE id=$1`, [id]);
    await writeAudit(this.pool, {
      actorId: user.id,
      actorName: user.name,
      action: 'asset.employee_submit',
      targetType: 'asset_review',
      targetId: res.rows[0]!.id,
      riskLevel: 'medium',
      detail: {
        assetId: id,
        targetVisibility: target,
        evalPassRate: evalRate,
        securityScanStatus: scan.passed ? 'passed' : 'failed',
      },
      ipAddress: ip,
    });
    const withNames = await this.pool.query<ReviewRow>(`${REVIEW_SELECT} WHERE r.id=$1`, [
      res.rows[0]!.id,
    ]);
    return reviewDto(withNames.rows[0]!);
  }

  async listReviews(status?: 'pending' | 'approved' | 'rejected'): Promise<AssetReview[]> {
    const res = await this.pool.query<ReviewRow>(
      `${REVIEW_SELECT}
       WHERE ($1::text IS NULL OR r.status=$1)
       ORDER BY r.created_at DESC`,
      [status ?? null],
    );
    return res.rows.map(reviewDto);
  }

  async decideReview(
    user: UserProfile,
    id: string,
    input: { decision: 'approved' | 'rejected'; comment: string },
    ip?: string,
  ): Promise<AssetReview> {
    const reviewRes = await this.pool.query<ReviewRow>(`${REVIEW_SELECT} WHERE r.id=$1`, [id]);
    const review = reviewRes.rows[0];
    if (!review) throw notFound('审核记录不存在');
    if (review.status !== 'pending') {
      throw conflict('REVIEW_ALREADY_DECIDED', '该审核记录已处理');
    }

    if (input.decision === 'approved' && review.target_visibility === 'company') {
      const evalRate = review.eval_pass_rate === null ? null : Number(review.eval_pass_rate);
      const scanStatus = review.security_scan_status;
      if (evalRate === null || evalRate < 0.85 || scanStatus !== 'passed') {
        throw conflict('PROMOTION_GATE_FAILED', '晋升公司级需要黄金评测通过率 ≥ 85% 且静态扫描通过', {
          evalPassRate: evalRate,
          securityScanStatus: scanStatus,
          required: { evalPassRate: 0.85, securityScanStatus: 'passed' },
        });
      }
    }

    const updated = await this.pool.query<ReviewRow>(
      `UPDATE asset_reviews
       SET status=$2, reviewer_id=$3, review_comment=$4, decided_at=NOW()
       WHERE id=$1 AND status='pending'
       RETURNING *`,
      [id, input.decision, user.id, input.comment ?? ''],
    );
    if (!updated.rows[0]) throw conflict('REVIEW_ALREADY_DECIDED', '该审核记录已处理');

    if (input.decision === 'approved') {
      if (review.asset_type === 'ai_employee') {
        await this.pool.query(
          `UPDATE ai_employees SET visibility=$2, status='certified' WHERE id=$1`,
          [review.asset_id, review.target_visibility],
        );
      } else if (review.asset_type === 'skill') {
        await this.pool.query(
          `UPDATE skills SET visibility=$2, status='certified' WHERE id=$1`,
          [review.asset_id, review.target_visibility],
        );
      }
    } else if (review.asset_type === 'ai_employee') {
      await this.pool.query(`UPDATE ai_employees SET status='draft' WHERE id=$1`, [review.asset_id]);
    } else if (review.asset_type === 'skill') {
      await this.pool.query(`UPDATE skills SET status='draft' WHERE id=$1`, [review.asset_id]);
    }

    await writeAudit(this.pool, {
      actorId: user.id,
      actorName: user.name,
      action: 'asset.review_decide',
      targetType: 'asset_review',
      targetId: id,
      riskLevel: 'high',
      detail: {
        decision: input.decision,
        assetType: review.asset_type,
        assetId: review.asset_id,
        targetVisibility: review.target_visibility,
        evalPassRate: review.eval_pass_rate,
        securityScanStatus: review.security_scan_status,
      },
      ipAddress: ip,
    });
    const fresh = await this.pool.query<ReviewRow>(`${REVIEW_SELECT} WHERE r.id=$1`, [id]);
    return reviewDto(fresh.rows[0]!);
  }
}
