import type { EffectivePolicy, PolicyPayload } from '@agentdesk/shared-types';

export interface PolicyLayer {
  policy: PolicyPayload;
  /** Only the company layer can lock fields. */
  lockedFields?: string[];
}

export interface PolicyMergeInput {
  version?: number;
  company?: PolicyLayer;
  department?: PolicyLayer;
  user?: PolicyLayer;
}

export type PolicySource = 'company' | 'department' | 'user';

/**
 * Merge order is strict: company (locked, cannot be overridden) > department > user preference.
 * Every field is replaced as a whole (arrays are never concatenated) so a locked company value
 * can never be polluted by department/user values.
 */
export function mergePolicies(input: PolicyMergeInput): EffectivePolicy {
  const company = input.company;
  const department = input.department;
  const user = input.user;
  const fields = new Set<string>([
    ...Object.keys(company?.policy ?? {}),
    ...Object.keys(department?.policy ?? {}),
    ...Object.keys(user?.policy ?? {})
  ]);

  const policy: PolicyPayload = {};
  const sources: Record<string, PolicySource> = {};
  const lockedFields = [...new Set(company?.lockedFields ?? [])].sort();

  for (const field of fields) {
    if (company && Object.prototype.hasOwnProperty.call(company.policy, field)) {
      policy[field] = company.policy[field];
      sources[field] = 'company';
    } else if (department && Object.prototype.hasOwnProperty.call(department.policy, field)) {
      policy[field] = department.policy[field];
      sources[field] = 'department';
    } else if (user && Object.prototype.hasOwnProperty.call(user.policy, field)) {
      policy[field] = user.policy[field];
      sources[field] = 'user';
    }
  }

  // Locked fields must be owned by the company layer even if no value was supplied.
  for (const field of lockedFields) {
    if (!Object.prototype.hasOwnProperty.call(policy, field) && company) {
      policy[field] = company.policy[field];
      sources[field] = 'company';
    } else if (company) {
      policy[field] = company.policy[field];
      sources[field] = 'company';
    }
  }

  return {
    version: input.version ?? 1,
    policy,
    lockedFields,
    sources
  };
}

/** A field is editable only when the company layer did not lock it. */
export function isFieldLocked(effective: EffectivePolicy | null | undefined, field: string): boolean {
  return Boolean(effective?.lockedFields.includes(field));
}

/** Apply a local user preference for one field unless that field is company-locked. */
export function applyUserPreference(
  effective: EffectivePolicy,
  field: string,
  value: unknown
): EffectivePolicy {
  if (isFieldLocked(effective, field)) return effective;
  return {
    ...effective,
    policy: { ...effective.policy, [field]: value },
    sources: { ...effective.sources, [field]: 'user' }
  };
}
