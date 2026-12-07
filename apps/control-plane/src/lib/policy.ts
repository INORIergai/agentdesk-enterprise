import type { EffectivePolicy, PolicyPayload } from '@agentdesk/shared-types';

export interface PolicyLayer {
  version: number;
  policy: PolicyPayload;
  lockedFields: string[];
}

export interface MergeInput {
  company?: PolicyLayer | null;
  department?: PolicyLayer | null;
  userPrefs?: PolicyPayload | null;
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function clonePolicy(p: PolicyPayload | undefined | null): PolicyPayload {
  if (!p || !isPlainObject(p)) return {};
  return structuredClone(p);
}

/**
 * 三层托管策略合并（AGENTS.md §3）：
 * 公司强制 locked_fields > 部门默认 > 员工本地偏好。
 * 公司值始终覆盖部门与用户；部门锁定字段覆盖用户偏好。
 */
export function mergePolicies(input: MergeInput): EffectivePolicy {
  const company = input.company ?? null;
  const department = input.department ?? null;
  const user = clonePolicy(input.userPrefs ?? null);

  const policy: PolicyPayload = {};
  const sources: EffectivePolicy['sources'] = {};

  for (const [key, value] of Object.entries(user)) {
    if (value === undefined) continue;
    policy[key] = value;
    sources[key] = 'user';
  }
  if (department) {
    for (const [key, value] of Object.entries(clonePolicy(department.policy))) {
      if (value === undefined) continue;
      policy[key] = value;
      sources[key] = 'department';
    }
  }
  if (company) {
    for (const [key, value] of Object.entries(clonePolicy(company.policy))) {
      if (value === undefined) continue;
      policy[key] = value;
      sources[key] = 'company';
    }
  }

  const companyLocked = new Set(company?.lockedFields ?? []);
  const deptLocked = new Set(
    (department?.lockedFields ?? []).filter((field) => !companyLocked.has(field)),
  );

  // Locks are enforced after merging so that neither department defaults nor
  // user preferences can override a locked field.
  for (const field of companyLocked) {
    if (company && Object.prototype.hasOwnProperty.call(company.policy, field)) {
      policy[field] = structuredClone(company.policy[field]);
      sources[field] = 'company';
    } else {
      delete policy[field];
      delete sources[field];
    }
  }
  for (const field of deptLocked) {
    if (department && Object.prototype.hasOwnProperty.call(department.policy, field)) {
      policy[field] = structuredClone(department.policy[field]);
      sources[field] = 'department';
    } else {
      delete policy[field];
      delete sources[field];
    }
  }

  const lockedFields = [...new Set([...companyLocked, ...deptLocked])].sort();
  const versions = [company?.version ?? 0, department?.version ?? 0].filter((v) => v > 0);
  const version = versions.length ? Math.max(...versions) : 0;

  return { version, policy, lockedFields, sources };
}
