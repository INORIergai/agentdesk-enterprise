import type { ManagedPolicyRecord, PolicyPayload } from '@agentdesk/shared-types';

export type PolicyFieldKind = 'text' | 'boolean' | 'list' | 'select';

export interface PolicyFieldDef {
  key: string;
  label: string;
  description: string;
  group: string;
  kind: PolicyFieldKind;
  placeholder?: string;
  options?: Array<{ value: string; label: string }>;
  /** 布尔字段的语义反转：开关“开”对应 true 时直接绑定；展示「禁止 X」时用 invert */
  invert?: boolean;
}

export const POLICY_FIELDS: PolicyFieldDef[] = [
  {
    key: 'llm.gatewayUrl',
    label: 'LiteLLM 内网网关地址',
    description: '客户端所有模型调用的唯一出口；必须是内网地址，禁止直连公网模型服务。',
    group: '模型接入',
    kind: 'text',
    placeholder: 'https://litellm.corp.internal/v1',
  },
  {
    key: 'llm.defaultModel',
    label: '默认模型别名',
    description: '员工端新任务默认使用的网关模型别名，由平台统一维护。',
    group: '模型接入',
    kind: 'select',
    options: [
      { value: 'enterprise-reasoner', label: 'enterprise-reasoner（深度推理）' },
      { value: 'enterprise-balanced', label: 'enterprise-balanced（日常办公）' },
      { value: 'enterprise-fast', label: 'enterprise-fast（低延迟）' },
    ],
  },
  {
    key: 'cli.allowShell',
    label: '禁止裸 Shell / CMD / PowerShell 执行',
    description: '关闭后仅允许内置受控沙箱脚本，杜绝任意系统命令注入。',
    group: '本地执行安全',
    kind: 'boolean',
    invert: true,
  },
  {
    key: 'cli.allowlist',
    label: '受控命令白名单',
    description: '仅在允许受限 Shell 时生效，逗号分隔；命令通过 spawn 数组传参执行。',
    group: '本地执行安全',
    kind: 'list',
    placeholder: 'git, node, pnpm',
  },
  {
    key: 'workspace.requireOutputDir',
    label: '本地文件仅限授权工作目录',
    description:
      '强制路径归一化校验，拦截 ../ 穿越与符号链接逃逸，写入隔离至 _agent_output/。',
    group: '本地执行安全',
    kind: 'boolean',
  },
  {
    key: 'browser.domainAllowlist',
    label: 'Playwright 内网域名白名单',
    description: '严禁复用本机 Chrome Profile / Cookie，仅允许访问白名单内网域名。',
    group: '浏览器隔离',
    kind: 'list',
    placeholder: '*.corp.local, sfdx-intranet.corp.local',
  },
  {
    key: 'bug.autoReport',
    label: '客户端异常自动脱敏上报',
    description: '捕获未处理异常与 MCP 崩溃时静默上报堆栈、breadcrumbs 与系统环境。',
    group: '数据与更新',
    kind: 'boolean',
  },
  {
    key: 'bug.autoRedact',
    label: '本地强制脱敏（Token / 路径 / 业务正文）',
    description: '上报前在主进程剥离凭证、员工本地真实路径与业务正文，不可关闭。',
    group: '数据与更新',
    kind: 'boolean',
  },
  {
    key: 'update.channel',
    label: '客户端更新通道',
    description: '稳定版员工默认走 stable；beta 仅用于授权测试组。',
    group: '数据与更新',
    kind: 'select',
    options: [
      { value: 'stable', label: 'stable · 稳定通道' },
      { value: 'beta', label: 'beta · 灰度通道' },
    ],
  },
];

export const POLICY_GROUPS = ['模型接入', '本地执行安全', '浏览器隔离', '数据与更新'] as const;

export const POLICY_DEFAULTS: PolicyPayload = {
  'llm.gatewayUrl': 'https://litellm.corp.internal/v1',
  'llm.defaultModel': 'enterprise-balanced',
  'cli.allowShell': false,
  'cli.allowlist': ['git', 'node'],
  'workspace.requireOutputDir': true,
  'browser.domainAllowlist': ['*.corp.local', 'sfdx-intranet.corp.local', 'dify.corp.local'],
  'bug.autoReport': true,
  'bug.autoRedact': true,
  'update.channel': 'stable',
};

export function parseListText(text: string): string[] {
  return text
    .split(/[,，\n]/)
    .map((s) => s.trim())
    .filter(Boolean);
}

export function listToText(value: unknown): string {
  if (Array.isArray(value)) return value.map((v) => String(v)).join(', ');
  if (typeof value === 'string') return value;
  return '';
}

export function toggleLock(lockedFields: string[], key: string): string[] {
  return lockedFields.includes(key)
    ? lockedFields.filter((f) => f !== key)
    : [...lockedFields, key];
}

export function isLocked(lockedFields: string[], key: string): boolean {
  return lockedFields.includes(key);
}

const DOMAIN_RE = /^(\*\.)?[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*(?::\d{1,5})?$/i;
const IP_RE = /^\d{1,3}(?:\.\d{1,3}){3}(?::\d{1,5})?$/;

export function isValidDomainPattern(value: string): boolean {
  if (!value) return false;
  if (IP_RE.test(value)) {
    const [ip, port] = value.split(':');
    const octets = ip.split('.').map(Number);
    if (octets.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return false;
    if (port && (Number(port) < 1 || Number(port) > 65535)) return false;
    return true;
  }
  if (value === '*' || value.includes('://') || value.includes('/') || /\s/.test(value)) return false;
  return DOMAIN_RE.test(value);
}

export function validatePolicy(policy: PolicyPayload): Record<string, string> {
  const errors: Record<string, string> = {};

  const gateway = String(policy['llm.gatewayUrl'] ?? '').trim();
  if (!gateway) {
    errors['llm.gatewayUrl'] = '请填写内网 LLM 网关地址';
  } else {
    try {
      const url = new URL(gateway);
      if (!/^https?:$/.test(url.protocol)) {
        errors['llm.gatewayUrl'] = '网关地址必须以 http:// 或 https:// 开头';
      } else if (!url.hostname) {
        errors['llm.gatewayUrl'] = '网关地址缺少主机名';
      }
    } catch {
      errors['llm.gatewayUrl'] = '网关地址不是合法的 URL';
    }
  }

  const model = String(policy['llm.defaultModel'] ?? '').trim();
  if (!model) errors['llm.defaultModel'] = '请选择默认模型别名';

  const allowlist = Array.isArray(policy['cli.allowlist'])
    ? (policy['cli.allowlist'] as unknown[]).map(String)
    : [];
  if (allowlist.length > 32) {
    errors['cli.allowlist'] = '白名单最多 32 条命令';
  } else if (allowlist.some((cmd) => cmd.length > 120)) {
    errors['cli.allowlist'] = '单条命令不得超过 120 个字符';
  } else if (allowlist.some((cmd) => /[;&|<>`$]/.test(cmd))) {
    errors['cli.allowlist'] = '白名单仅允许可执行文件名与固定参数，禁止管道与命令拼接符';
  }

  const domains = Array.isArray(policy['browser.domainAllowlist'])
    ? (policy['browser.domainAllowlist'] as unknown[]).map(String)
    : [];
  if (domains.length === 0) {
    errors['browser.domainAllowlist'] = '至少配置一个内网域名，否则浏览器工具不可用';
  } else {
    const bad = domains.find((d) => !isValidDomainPattern(d));
    if (bad) errors['browser.domainAllowlist'] = `域名格式不合法：${bad}`;
  }

  const channel = policy['update.channel'];
  if (channel !== 'stable' && channel !== 'beta') {
    errors['update.channel'] = '更新通道必须为 stable 或 beta';
  }

  return errors;
}

function latestRecord(records: ManagedPolicyRecord[]): ManagedPolicyRecord | undefined {
  return [...records].sort((a, b) => b.version - a.version)[0];
}

export function findScopeRecord(
  records: ManagedPolicyRecord[],
  scopeType: 'company' | 'department',
  departmentId: string | null,
): ManagedPolicyRecord | undefined {
  return latestRecord(
    records.filter(
      (r) =>
        r.scopeType === scopeType &&
        (scopeType === 'company' || r.departmentId === departmentId),
    ),
  );
}

export interface ScopeDraft {
  policy: PolicyPayload;
  lockedFields: string[];
  version: number | null;
  publishedAt: string | null;
  isPublished: boolean;
}

export function buildScopeDraft(
  records: ManagedPolicyRecord[],
  scopeType: 'company' | 'department',
  departmentId: string | null,
): ScopeDraft {
  const record = findScopeRecord(records, scopeType, departmentId);
  if (!record) {
    return {
      policy: { ...POLICY_DEFAULTS },
      lockedFields: [],
      version: null,
      publishedAt: null,
      isPublished: false,
    };
  }
  return {
    policy: { ...POLICY_DEFAULTS, ...record.policy },
    lockedFields: [...record.lockedFields],
    version: record.version,
    publishedAt: record.publishedAt,
    isPublished: record.isPublished,
  };
}

export function companyLockedFields(records: ManagedPolicyRecord[]): string[] {
  return findScopeRecord(records, 'company', null)?.lockedFields ?? [];
}

/**
 * 部门草稿：公司强制锁定的字段在 UI 上只读，并强制取公司值；
 * 部门自身的 lockedFields 去掉与公司重复的部分（公司优先）。
 */
export function withCompanyLocks(
  records: ManagedPolicyRecord[],
  draft: ScopeDraft,
): ScopeDraft {
  const company = findScopeRecord(records, 'company', null);
  if (!company || company.lockedFields.length === 0) return draft;
  const policy: PolicyPayload = { ...draft.policy };
  company.lockedFields.forEach((key) => {
    policy[key] = company.policy[key];
  });
  return {
    ...draft,
    policy,
    lockedFields: draft.lockedFields.filter((key) => !company.lockedFields.includes(key)),
  };
}

/** 部门层级中，被公司强制锁定的字段不可编辑、不可由部门覆盖。 */
export function isFieldDisabled(
  scopeType: 'company' | 'department',
  key: string,
  companyLocks: string[],
): boolean {
  return scopeType === 'department' && companyLocks.includes(key);
}

export interface MergedPolicy {
  version: number;
  policy: PolicyPayload;
  lockedFields: string[];
  sources: Record<string, 'company' | 'department' | 'user'>;
}

/**
 * 三层优先级合并：公司锁定 > 部门默认 > 员工偏好。
 * 仅用于 mock 与「生效预览」的本地校验；真实环境以服务端 /policies/effective 为准。
 */
export function mergeEffectivePolicy(
  company: ManagedPolicyRecord | undefined,
  department: ManagedPolicyRecord | undefined,
): MergedPolicy {
  const policy: PolicyPayload = { ...POLICY_DEFAULTS };
  const sources: Record<string, 'company' | 'department' | 'user'> = {};

  if (company) {
    Object.assign(policy, company.policy);
    Object.keys(company.policy).forEach((k) => {
      sources[k] = 'company';
    });
  }
  if (department) {
    Object.entries(department.policy).forEach(([k, v]) => {
      if (!company || !company.lockedFields.includes(k)) {
        policy[k] = v;
        sources[k] = 'department';
      }
    });
  }
  const lockedFields = [
    ...new Set([...(company?.lockedFields ?? []), ...(department?.lockedFields ?? [])]),
  ];
  lockedFields.forEach((k) => {
    if (company?.lockedFields.includes(k)) {
      policy[k] = company.policy[k];
      sources[k] = 'company';
    } else if (department) {
      sources[k] = 'department';
    }
  });

  return {
    version: Math.max(company?.version ?? 0, department?.version ?? 0),
    policy,
    lockedFields,
    sources,
  };
}

export function diffPolicyKeys(a: PolicyPayload, b: PolicyPayload): string[] {
  return POLICY_FIELDS.map((f) => f.key).filter(
    (key) => JSON.stringify(a[key]) !== JSON.stringify(b[key]),
  );
}

export function isDirty(
  draft: PolicyPayload,
  baseline: PolicyPayload,
  draftLocks: string[],
  baselineLocks: string[],
): boolean {
  return (
    diffPolicyKeys(draft, baseline).length > 0 ||
    JSON.stringify([...draftLocks].sort()) !== JSON.stringify([...baselineLocks].sort())
  );
}

/** 将表单中的逗号分隔文本写回数组字段，供输入框即时编辑。 */
export function withListField(policy: PolicyPayload, key: string, text: string): PolicyPayload {
  return { ...policy, [key]: parseListText(text) };
}
