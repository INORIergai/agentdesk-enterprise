import { createHash } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { parse as parseYaml } from 'yaml';
import { generatePassword, hashPassword } from '../lib/password.js';
import type { DbPool } from './pool.js';
import type { AppConfig } from '../config.js';

export interface SeedResult {
  generatedPassword: string | null;
}

export interface SeedSkill {
  key: string;
  version: string;
  name: string;
  description: string;
  requiredMcpKeys: string[];
  riskLevel: 'low' | 'medium' | 'high';
  license: string;
}

export const SEED_SKILLS: SeedSkill[] = [
  {
    key: 'local-doc-extract',
    version: '1.1.0',
    name: '本地文档解析',
    description: '经 Local MCP Host 在授权目录内读取 PPT/Word/Excel，并抽取文本与预算表结构。',
    requiredMcpKeys: ['local-filesystem'],
    riskLevel: 'medium',
    license: 'Proprietary',
  },
  {
    key: 'sfdx-duplicate-and-align',
    version: '1.0.2',
    name: '历史查重与路线图匹配',
    description: '检索 DX 历史课题库与公司 DX 路线图，输出重复度与匹配度。未配置 Dify 时使用内置桩。',
    requiredMcpKeys: ['dify-workflow'],
    riskLevel: 'medium',
    license: 'Proprietary',
  },
  {
    key: 'sfdx-roi-sanity-check',
    version: '1.0.0',
    name: 'ROI 合理性校验',
    description: '确定性代码校验投资额、年收益、ROI 与静态回收期，不依赖 LLM。',
    requiredMcpKeys: [],
    riskLevel: 'low',
    license: 'Proprietary',
  },
  {
    key: 'sfdx-review-report-gen',
    version: '1.0.1',
    name: '初审意见书生成',
    description: '基于前置步骤产出结构化 Markdown 初审意见书与人工复核清单。',
    requiredMcpKeys: ['dify-workflow'],
    riskLevel: 'low',
    license: 'Proprietary',
  },
];

interface SeedAccount {
  email: string;
  name: string;
  role: 'employee' | 'dept_admin' | 'platform_admin';
  deptCode: string;
  employeeNo: string;
}

const SEED_ACCOUNTS: SeedAccount[] = [
  { email: 'admin@agentdesk.local', name: '平台管理员', role: 'platform_admin', deptCode: 'IT', employeeNo: 'ADM-001' },
  { email: 'dept@agentdesk.local', name: '数字化推进部管理员', role: 'dept_admin', deptCode: 'DX', employeeNo: 'DX-001' },
  { email: 'wangwu@agentdesk.local', name: '王五', role: 'employee', deptCode: 'DX', employeeNo: 'DX-1024' },
];

const DEPARTMENTS = [
  { code: 'DX', name: '数字化推进部', budget: 8000 },
  { code: 'MFG', name: '智能制造部', budget: 6000 },
  { code: 'IT', name: '信息技术部', budget: 5000 },
];

export async function seedDemoData(
  pool: DbPool,
  config: AppConfig,
  appLog?: { info: (obj: unknown, msg?: string) => void },
): Promise<SeedResult> {
  const deptIds = new Map<string, string>();
  for (const dept of DEPARTMENTS) {
    const inserted = await pool.query(
      `INSERT INTO departments (code, name, monthly_budget_cny)
       VALUES ($1, $2, $3)
       ON CONFLICT (code) DO NOTHING
       RETURNING id`,
      [dept.code, dept.name, dept.budget],
    );
    if (inserted.rows[0]) {
      deptIds.set(dept.code, inserted.rows[0].id as string);
    } else {
      const existing = await pool.query('SELECT id FROM departments WHERE code = $1', [dept.code]);
      deptIds.set(dept.code, existing.rows[0].id as string);
    }
  }

  let generatedPassword: string | null = null;
  const password = config.seedAdminPassword ?? (generatedPassword = generatePassword());
  let insertedAccounts = 0;
  const accountIds = new Map<string, string>();
  for (const account of SEED_ACCOUNTS) {
    const deptId = deptIds.get(account.deptCode)!;
    const inserted = await pool.query(
      `INSERT INTO accounts (sso_sub, employee_no, name, email, password_hash, department_id, role)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT (email) DO NOTHING
       RETURNING id`,
      [
        `local:${account.email}`,
        account.employeeNo,
        account.name,
        account.email,
        hashPassword(password),
        deptId,
        account.role,
      ],
    );
    if (inserted.rows[0]) {
      insertedAccounts += 1;
      accountIds.set(account.email, inserted.rows[0].id as string);
    } else {
      const existing = await pool.query('SELECT id FROM accounts WHERE email = $1', [account.email]);
      accountIds.set(account.email, existing.rows[0].id as string);
    }
  }
  if (insertedAccounts === 0) {
    generatedPassword = null;
  } else if (generatedPassword && appLog) {
    appLog.info(
      { event: 'seed_initial_password', accounts: SEED_ACCOUNTS.map((a) => a.email) },
      `SEED_ADMIN_PASSWORD 未设置，已为演示账号生成一次性初始密码（仅打印本次）：${generatedPassword}`,
    );
  }

  const adminId = accountIds.get('admin@agentdesk.local')!;
  const wangwuId = accountIds.get('wangwu@agentdesk.local')!;
  const dxDeptId = deptIds.get('DX')!;

  // Skills + on-disk package text used by the static scanner.
  mkdirSync(config.skillsDataDir, { recursive: true });
  for (const skill of SEED_SKILLS) {
    const fileName = `${skill.key}-${skill.version}.md`;
    const packageText = [
      `# ${skill.name} (${skill.key}@${skill.version})`,
      '',
      skill.description,
      '',
      '## SOP',
      '1. 仅在员工显式授权的目录内运行。',
      '2. 不执行任意 Shell，不访问外部公网。',
      '',
    ].join('\n');
    const absolute = path.join(config.skillsDataDir, fileName);
    try {
      writeFileSync(absolute, packageText, { flag: 'wx' });
    } catch {
      /* already exists */
    }
    const sha512 = createHash('sha512').update(readFileSync(absolute)).digest('hex');
    await pool.query(
      `INSERT INTO skills (
         skill_key, version, name, visibility, status, owner_id, department_id,
         manifest_frontmatter, package_object_key, package_sha512, required_mcp_keys,
         risk_level, security_scan_status, security_scan_report, source_license
       ) VALUES ($1,$2,$3,'department','certified',$4,$5,$6,$7,$8,$9,$10,'passed',$11,$12)
       ON CONFLICT (skill_key, version) DO NOTHING`,
      [
        skill.key,
        skill.version,
        skill.name,
        wangwuId,
        dxDeptId,
        JSON.stringify({ description: skill.description, skillKey: skill.key, version: skill.version }),
        `skills/${fileName}`,
        sha512,
        skill.requiredMcpKeys,
        skill.riskLevel,
        JSON.stringify({ passed: true, ruleVersion: '1.0.0', findings: [] }),
        skill.license,
      ],
    );
  }

  // AI employees loaded from every canonical spec YAML (single source of truth).
  // Adding a new default agent = dropping a *.manifest.yaml into specs/ai-employees/.
  const employeesDir = path.join(config.specsDir, 'ai-employees');
  const manifestFiles = readdirSync(employeesDir)
    .filter((file) => file.endsWith('.manifest.yaml'))
    .sort();

  for (const file of manifestFiles) {
    const manifestYaml = readFileSync(path.join(employeesDir, file), 'utf8');
    const manifest = parseYaml(manifestYaml) as {
      id: string;
      name: string;
      version: string;
      visibility: 'private' | 'department' | 'company';
      status: 'draft' | 'reviewing' | 'certified' | 'retired';
      eval?: { accept_mode?: 'off' | 'observe' | 'auto'; golden_dataset_id?: string };
    };
    if (!manifest?.id || !manifest.version) continue;

    await pool.query(
      `INSERT INTO ai_employees (
         employee_key, version, name, visibility, status, accept_mode, owner_id,
         department_id, manifest_yaml, manifest_json, golden_dataset_id, is_active_release
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,TRUE)
       ON CONFLICT (employee_key, version) DO NOTHING`,
      [
        manifest.id,
        manifest.version,
        manifest.name,
        manifest.visibility,
        manifest.status,
        manifest.eval?.accept_mode ?? 'observe',
        wangwuId,
        dxDeptId,
        manifestYaml,
        JSON.stringify(manifest),
        manifest.eval?.golden_dataset_id ?? null,
      ],
    );
    await pool.query(
      `UPDATE ai_employees e SET is_active_release = TRUE
       WHERE e.employee_key = $1 AND e.version = $2
         AND NOT EXISTS (
           SELECT 1 FROM ai_employees a WHERE a.employee_key = $1 AND a.is_active_release = TRUE
         )`,
      [manifest.id, manifest.version],
    );
  }

  // Default company managed policy (only when none has ever been published).
  const companyPolicy = await pool.query(
    `SELECT 1 FROM managed_policies WHERE scope_type = 'company' AND is_published = TRUE LIMIT 1`,
  );
  if (companyPolicy.rowCount === 0) {
    const defaultPolicy = {
      'llm.gatewayUrl': process.env.DEFAULT_LLM_GATEWAY_URL ?? 'http://litellm.agentdesk.internal/v1',
      'llm.defaultModel': 'internal-fast',
      'cli.allowShell': false,
      'cli.allowlist': ['python3', 'node'],
      'browser.domainAllowlist': ['*.company.internal', '*.internal'],
      'bug.autoReport': true,
      'bug.autoRedact': true,
      'workspace.requireOutputDir': true,
      'update.channel': 'stable',
    };
    await pool.query(
      `INSERT INTO managed_policies
         (scope_type, department_id, policy_json, locked_fields, is_published, published_by, published_at)
       VALUES ('company', NULL, $1, $2, TRUE, $3, NOW())`,
      [
        JSON.stringify(defaultPolicy),
        ['llm.gatewayUrl', 'cli.allowShell', 'browser.domainAllowlist', 'bug.autoRedact'],
        adminId,
      ],
    );
  }

  // MCP tool registry (mock flags are computed at read time from env config).
  const tools = [
    {
      key: 'local-filesystem',
      name: '本地文件沙箱',
      transport: 'local_stdio',
      endpoint: 'builtin:local-filesystem-mcp',
      risk: 'medium',
      auth: 'obo',
    },
    {
      key: 'dify-workflow',
      name: 'Dify 工作流 / 企业 RAG',
      transport: 'cloud_http',
      endpoint: config.difyBaseUrl ?? 'mock://dify-workflow',
      risk: 'medium',
      auth: 'obo',
    },
    {
      key: 'local-playwright',
      name: '本地浏览器沙箱',
      transport: 'local_stdio',
      endpoint: 'builtin:local-playwright-mcp',
      risk: 'medium',
      auth: 'obo',
    },
    {
      key: 'local-cli',
      name: '本地 CLI（白名单）',
      transport: 'local_stdio',
      endpoint: 'builtin:local-cli-mcp',
      risk: 'high',
      auth: 'obo',
    },
    {
      key: 'teams',
      name: 'Microsoft Teams 审批/通知',
      transport: 'cloud_http',
      endpoint: config.teamsConfigured ? 'https://teams.company.internal/bot' : 'mock://teams',
      risk: 'medium',
      auth: 'service_account',
    },
  ];
  for (const tool of tools) {
    await pool.query(
      `INSERT INTO mcp_tools
         (tool_key, name, description, transport_type, endpoint_or_cmd, auth_mode, risk_level, owner_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
       ON CONFLICT (tool_key) DO NOTHING`,
      [tool.key, tool.name, `${tool.name}（内网连接器）`, tool.transport, tool.endpoint, tool.auth, tool.risk, adminId],
    );
  }

  return { generatedPassword };
}
