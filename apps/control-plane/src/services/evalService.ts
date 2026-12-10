import type {
  EvalQualityEmployee,
  EvalQualityReport,
  EvalQualitySkill,
  EvalQualityTotals,
  EvalQualityVersion,
} from '@agentdesk/shared-types';
import type { DbPool } from '../db/pool.js';

interface AggregateRow {
  employee_key: string;
  employee_name: string;
  employee_version: string | null;
  step_skill: string | null;
  total: number | string;
  accepted: number | string;
  corrected: number | string;
  rejected: number | string;
  last_feedback_at: Date | string | null;
}

interface MutableTotals {
  total: number;
  accepted: number;
  corrected: number;
  rejected: number;
  lastFeedbackAt: string | null;
}

const EMPTY: MutableTotals = {
  total: 0,
  accepted: 0,
  corrected: 0,
  rejected: 0,
  lastFeedbackAt: null,
};

function add(target: MutableTotals, row: AggregateRow): void {
  target.total += Number(row.total);
  target.accepted += Number(row.accepted);
  target.corrected += Number(row.corrected);
  target.rejected += Number(row.rejected);
  const at = row.last_feedback_at ? new Date(row.last_feedback_at).toISOString() : null;
  if (at && (!target.lastFeedbackAt || at > target.lastFeedbackAt)) target.lastFeedbackAt = at;
}

function ratio(part: number, total: number): number | null {
  return total > 0 ? Math.round((part / total) * 10000) / 10000 : null;
}

function totals(t: MutableTotals): EvalQualityTotals {
  return {
    total: t.total,
    accepted: t.accepted,
    corrected: t.corrected,
    rejected: t.rejected,
    acceptRate: ratio(t.accepted, t.total),
    rejectRate: ratio(t.rejected, t.total),
    correctionRate: ratio(t.corrected, t.total),
  };
}

/**
 * AI 员工输出质量聚合：只读 eval_samples，按员工、版本与 SOP 步骤聚合
 * 采纳/修正/点踩。不返回输入快照或交付物正文，避免管理端二次扩散业务数据。
 */
export class EvalService {
  constructor(private readonly pool: DbPool) {}

  async quality(options: { days?: number; employeeKey?: string } = {}): Promise<EvalQualityReport> {
    const days = Math.min(365, Math.max(1, Math.round(options.days ?? 30)));
    const employeeKey = options.employeeKey?.trim() || null;
    const res = await this.pool.query<AggregateRow>(
      `SELECT s.ai_employee_key AS employee_key,
              COALESCE(e.name, s.ai_employee_key) AS employee_name,
              COALESCE(s.employee_version, e.version) AS employee_version,
              s.step_skill,
              COUNT(*)::int AS total,
              COUNT(*) FILTER (WHERE s.human_verdict = 'accepted')::int AS accepted,
              COUNT(*) FILTER (WHERE s.human_verdict = 'corrected')::int AS corrected,
              COUNT(*) FILTER (WHERE s.human_verdict = 'rejected')::int AS rejected,
              MAX(s.created_at) AS last_feedback_at
         FROM eval_samples s
         LEFT JOIN ai_employees e
           ON e.employee_key = s.ai_employee_key AND e.is_active_release = TRUE
        WHERE s.created_at >= NOW() - make_interval(days => $1)
          AND ($2::text IS NULL OR s.ai_employee_key = $2)
        GROUP BY 1, 2, 3, 4
        ORDER BY total DESC, employee_key ASC`,
      [days, employeeKey],
    );

    const overall = { ...EMPTY };
    const byEmployee = new Map<string, MutableTotals & { name: string; version: string | null }>();
    const byVersion = new Map<string, MutableTotals & { employeeKey: string; name: string; version: string }>();
    const bySkill = new Map<string | null, MutableTotals>();

    for (const row of res.rows) {
      add(overall, row);

      const employee = byEmployee.get(row.employee_key) ?? {
        ...EMPTY,
        name: row.employee_name,
        version: row.employee_version,
      };
      add(employee, row);
      byEmployee.set(row.employee_key, employee);

      const versionKey = `${row.employee_key}@${row.employee_version ?? 'unknown'}`;
      const version = byVersion.get(versionKey) ?? {
        ...EMPTY,
        employeeKey: row.employee_key,
        name: row.employee_name,
        version: row.employee_version ?? 'unknown',
      };
      add(version, row);
      byVersion.set(versionKey, version);

      const skill = bySkill.get(row.step_skill) ?? { ...EMPTY };
      add(skill, row);
      bySkill.set(row.step_skill, skill);
    }

    const employees: EvalQualityEmployee[] = [...byEmployee.entries()]
      .map(([key, value]) => ({
        employeeKey: key,
        employeeName: value.name,
        employeeVersion: value.version,
        lastFeedbackAt: value.lastFeedbackAt,
        ...totals(value),
      }))
      .sort((a, b) => b.total - a.total || a.employeeName.localeCompare(b.employeeName));

    const versions: EvalQualityVersion[] = [...byVersion.values()]
      .map((value) => ({
        employeeKey: value.employeeKey,
        employeeName: value.name,
        employeeVersion: value.version,
        lastFeedbackAt: value.lastFeedbackAt,
        ...totals(value),
      }))
      .sort((a, b) => b.total - a.total);

    const skills: EvalQualitySkill[] = [...bySkill.entries()]
      .map(([stepSkill, value]) => ({
        stepSkill,
        lastFeedbackAt: value.lastFeedbackAt,
        ...totals(value),
      }))
      .sort((a, b) => b.total - a.total || (a.stepSkill ?? '').localeCompare(b.stepSkill ?? ''));

    return {
      generatedAt: new Date().toISOString(),
      rangeDays: days,
      totals: totals(overall),
      employees,
      versions,
      skills,
    };
  }
}
