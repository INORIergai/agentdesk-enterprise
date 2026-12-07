import { z } from 'zod';
import { validateManifest } from './schema';
import type { ManifestForm, ManifestIssue, RoleManifest, ValidationResult } from './types';
import { EMPTY_MANIFEST_FORM } from './types';
import { stringifyYaml } from './yaml';

const SKILL_RE = /^[a-z0-9-]+@\d+\.\d+\.\d+$/;

export const manifestFormSchema = z.object({
  id: z.string().regex(/^[a-z0-9-]+$/, 'id 仅允许小写字母、数字与连字符'),
  name: z.string().min(2, '名称至少 2 个字符').max(128, '名称最多 128 个字符'),
  version: z.string().regex(/^\d+\.\d+\.\d+$/, '版本号必须是 x.y.z'),
  owner: z.string().min(1, '请填写责任人'),
  visibility: z.enum(['private', 'department', 'company']),
  status: z.enum(['draft', 'reviewing', 'certified', 'retired']),
  personaIdentity: z.string().min(1, '请填写岗位身份'),
  personaCommunication: z.string().min(1, '请填写沟通风格'),
  mission: z.string().min(1, '请填写核心使命'),
  process: z
    .array(
      z.object({
        step: z.string().min(1, '步骤描述不能为空'),
        skill: z.string().regex(SKILL_RE, 'Skill 必须锁定版本，例如 local-doc-extract@1.1.0')
      })
    )
    .min(1, '至少需要一个 SOP 步骤'),
  deliverables: z.array(z.string()),
  successMetrics: z.array(z.string()),
  toolsAllow: z.array(z.string()),
  toolsDeny: z.array(z.string()),
  maxLoops: z.number().int().min(1, 'max_loops 最小为 1').max(30, 'max_loops 最大为 30'),
  budgetPerTaskCny: z.number().min(0.1, '预算最低 ¥0.1').max(100, '预算最高 ¥100'),
  dataScope: z.array(z.string()),
  writePolicy: z.enum(['none', 'workspace_output_only', 'approved_write']),
  highRisk: z.array(z.string()),
  triggers: z.array(
    z.object({
      type: z.enum(['desktop_chat', 'teams_mention', 'schedule', 'event']),
      cron: z.string().optional()
    })
  ),
  acceptMode: z.enum(['off', 'observe', 'auto']),
  goldenDatasetId: z.string()
});

export type ManifestFormInput = z.infer<typeof manifestFormSchema>;

export function validateForm(form: ManifestForm): ValidationResult {
  const result = manifestFormSchema.safeParse(form);
  if (result.success) return { valid: true, errors: [] };
  const errors: ManifestIssue[] = result.error.issues.map((issue) => ({
    message: issue.message,
    path: `/${issue.path.join('/')}`,
    source: 'form'
  }));
  return { valid: false, errors };
}

function cleanList(list: string[]): string[] {
  return list.map((item) => item.trim()).filter(Boolean);
}

/** Convert the Studio form model into a canonical manifest object (always key-ordered). */
export function formToManifest(form: ManifestForm): RoleManifest {
  const manifest: RoleManifest = {
    id: form.id.trim(),
    name: form.name.trim(),
    version: form.version.trim(),
    owner: form.owner.trim(),
    visibility: form.visibility,
    status: form.status,
    persona: {
      identity: form.personaIdentity.trim(),
      communication: form.personaCommunication.trim()
    },
    mission: form.mission.trim(),
    process: form.process.map((row) => ({ step: row.step.trim(), skill: row.skill.trim() })),
    deliverables: cleanList(form.deliverables),
    tools: {
      allow: cleanList(form.toolsAllow),
      deny: cleanList(form.toolsDeny)
    },
    boundaries: {
      max_loops: form.maxLoops,
      budget_per_task_cny: form.budgetPerTaskCny,
      data_scope: cleanList(form.dataScope),
      write_policy: form.writePolicy
    }
  };

  const metrics = cleanList(form.successMetrics);
  if (metrics.length) manifest.success_metrics = metrics;

  const highRisk = cleanList(form.highRisk);
  if (highRisk.length) manifest.boundaries.approval = { high_risk: highRisk };

  const triggers = form.triggers
    .filter((item) => Boolean(item.type))
    .map((item) => (item.cron && item.cron.trim() ? { type: item.type, cron: item.cron.trim() } : { type: item.type }));
  if (triggers.length) manifest.triggers = triggers;

  const evalConfig: NonNullable<RoleManifest['eval']> = {};
  if (form.acceptMode) evalConfig.accept_mode = form.acceptMode;
  if (form.goldenDatasetId.trim()) evalConfig.golden_dataset_id = form.goldenDatasetId.trim();
  if (Object.keys(evalConfig).length) manifest.eval = evalConfig;

  return manifest;
}

/** Validate a form *and* the manifest it produces. */
export function validateFormAsManifest(form: ManifestForm): ValidationResult {
  const formResult = validateForm(form);
  if (!formResult.valid) return formResult;
  return validateManifest(formToManifest(form));
}

/** Convert any manifest (parsed YAML or server payload) into the flat form model. */
export function manifestToForm(manifest: RoleManifest | Record<string, unknown> | null | undefined): ManifestForm {
  if (!manifest || typeof manifest !== 'object') return structuredClone(EMPTY_MANIFEST_FORM);
  const m = manifest as Partial<RoleManifest>;
  const persona = m.persona ?? { identity: '', communication: '' };
  const boundaries = m.boundaries ?? ({} as RoleManifest['boundaries']);
  const tools = m.tools ?? { allow: [], deny: [] };
  return {
    id: m.id ?? '',
    name: m.name ?? '',
    version: m.version ?? '',
    owner: m.owner ?? '',
    visibility: m.visibility ?? 'private',
    status: m.status ?? 'draft',
    personaIdentity: persona.identity ?? '',
    personaCommunication: persona.communication ?? '',
    mission: m.mission ?? '',
    process: (m.process ?? []).map((row) => ({ step: row?.step ?? '', skill: row?.skill ?? '' })),
    deliverables: m.deliverables ?? [],
    successMetrics: m.success_metrics ?? [],
    toolsAllow: tools.allow ?? [],
    toolsDeny: tools.deny ?? [],
    maxLoops: boundaries.max_loops ?? 8,
    budgetPerTaskCny: boundaries.budget_per_task_cny ?? 3,
    dataScope: boundaries.data_scope ?? [],
    writePolicy: boundaries.write_policy ?? 'workspace_output_only',
    highRisk: boundaries.approval?.high_risk ?? [],
    triggers: (m.triggers ?? []).map((t) => ({ type: t.type, ...(t.cron ? { cron: t.cron } : {}) })),
    acceptMode: m.eval?.accept_mode ?? 'observe',
    goldenDatasetId: m.eval?.golden_dataset_id ?? ''
  };
}

export function manifestToYaml(manifest: RoleManifest): string {
  return stringifyYaml(manifest);
}
