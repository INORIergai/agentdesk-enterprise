import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const moduleDir = path.dirname(fileURLToPath(import.meta.url));

/** Repo root when running from src/ or dist/ (both are 3 levels below the root). */
export function detectRepoRoot(): string {
  return path.resolve(moduleDir, '../../..');
}

function parseDotEnv(file: string): Record<string, string> {
  const out: Record<string, string> = {};
  if (!existsSync(file)) return out;
  const raw = readFileSync(file, 'utf8');
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue;
    let value = trimmed.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    out[key] = value;
  }
  return out;
}

export interface AppConfig {
  nodeEnv: string;
  port: number;
  logLevel: string;
  databaseUrl: string;
  dbSchema: string | null;
  jwtSecret: string;
  jwtTtlSeconds: number;
  mandateHmacSecret: string;
  seedAdminPassword: string | null;
  /**
   * 新建账号 / 重置密码时使用的统一初始密码。
   * 企业内网统一口径：不再逐个下发随机临时口令；缺省回退 SEED_ADMIN_PASSWORD，
   * 由用户首次登录后自行修改（管理端只存 scrypt 哈希）。
   */
  initialAccountPassword: string | null;
  otaStorageDir: string;
  otaGithubRepo: string | null;
  githubToken: string | null;
  otaGithubAutoSync: boolean;
  otaGithubAutoPublish: boolean;
  otaGithubSyncHours: number;
  corsOrigins: string[];
  bodyLimitBytes: number;
  loginRateLimitMax: number;
  loginRateLimitWindow: string;
  oidcEnabled: boolean;
  oidcIssuer: string | null;
  oidcClientId: string | null;
  oidcClientSecret: string | null;
  oidcRedirectUri: string | null;
  llmBaseUrl: string | null;
  llmApiKey: string | null;
  llmModel: string;
  /** 单次模型调用超时（毫秒）；长文意见书常超过 30s */
  llmTimeoutMs: number;
  llmCostPer1kPromptCny: number;
  llmCostPer1kCompletionCny: number;
  difyBaseUrl: string | null;
  difyApiKey: string | null;
  teamsConfigured: boolean;
  /** 托管策略握手：为 true 时，含锁定字段的公司策略要求客户端已加载同版本 */
  policyHandshakeRequired: boolean;
  /** 桩查重（Dify 未配置）时是否仍请用户确认查重口径；默认 true，避免把桩结果当定性证据 */
  clarifyOnStubMatch: boolean;
  localToolTimeoutMs: number;
  /** DSH 内核（M1）：默认关闭；开启后通用岗位的对话走 DSH agent loop 而非规划循环 */
  dshKernelEnabled: boolean;
  /** dsh 的 node 入口（lib/bin.js） */
  dshBinPath: string | null;
  /** 隔离的 DSH_HOME，避免与其它运行实例串扰 */
  dshHome: string;
  /** 运行时生成的 profile patch 落盘目录（不入库） */
  dshPatchDir: string;
  /** DSH 会话工作目录（沙箱根） */
  dshWorkspaceDir: string;
  repoRoot: string;
  schemaSqlPath: string;
  specsDir: string;
  dataDir: string;
  skillsDataDir: string;
}

function bool(v: string | undefined, fallback = false): boolean {
  if (v === undefined || v === '') return fallback;
  return ['1', 'true', 'yes', 'on'].includes(v.toLowerCase());
}

function num(v: string | undefined, fallback: number): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function requireSecret(env: Record<string, string>, key: string): string {
  const v = env[key];
  if (!v || v.trim().length < 16) {
    throw new Error(
      `Missing or too-short required environment variable ${key} (min 16 chars). ` +
        'Control-plane refuses to start without strong signing secrets.',
    );
  }
  return v;
}

export function loadConfig(overrides: Partial<AppConfig> = {}): AppConfig {
  const repoRoot = overrides.repoRoot ?? detectRepoRoot();
  const fileEnv = parseDotEnv(path.resolve(repoRoot, '.env'));
  // Real environment variables take precedence over the repo-root .env file.
  const env: Record<string, string> = { ...fileEnv };
  for (const [k, v] of Object.entries(process.env)) {
    if (v !== undefined) env[k] = v;
  }

  const databaseUrl = env.DATABASE_URL ?? '';
  if (!databaseUrl) {
    throw new Error('DATABASE_URL is required.');
  }
  const jwtSecret = requireSecret(env, 'JWT_SECRET');
  const mandateHmacSecret = requireSecret(env, 'MANDATE_HMAC_SECRET');

  const corsOrigins = (env.CORS_ORIGINS ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  const config: AppConfig = {
    nodeEnv: env.NODE_ENV ?? 'development',
    port: num(env.PORT, 3001),
    logLevel: env.LOG_LEVEL ?? (env.NODE_ENV === 'test' ? 'silent' : 'info'),
    databaseUrl,
    dbSchema: env.DB_SCHEMA?.trim() || null,
    jwtSecret,
    jwtTtlSeconds: num(env.JWT_TTL_SECONDS, 8 * 60 * 60),
    mandateHmacSecret,
    seedAdminPassword: env.SEED_ADMIN_PASSWORD?.trim() || null,
    initialAccountPassword:
      env.INITIAL_ACCOUNT_PASSWORD?.trim() || env.SEED_ADMIN_PASSWORD?.trim() || null,
    otaStorageDir: path.resolve(env.OTA_STORAGE_DIR ?? path.join(repoRoot, 'data', 'ota')),
    otaGithubRepo: env.OTA_GITHUB_REPO?.trim() || null,
    githubToken: env.GITHUB_TOKEN?.trim() || null,
    otaGithubAutoSync: bool(env.OTA_GITHUB_AUTO_SYNC),
    otaGithubAutoPublish: bool(env.OTA_GITHUB_AUTO_PUBLISH),
    otaGithubSyncHours: num(env.OTA_GITHUB_SYNC_HOURS, 6),
    corsOrigins,
    bodyLimitBytes: num(env.BODY_LIMIT_BYTES, 2 * 1024 * 1024),
    loginRateLimitMax: num(env.LOGIN_RATE_LIMIT_MAX, 10),
    loginRateLimitWindow: env.LOGIN_RATE_LIMIT_WINDOW ?? '1 minute',
    oidcEnabled: bool(env.OIDC_ENABLED),
    oidcIssuer: env.SSO_OIDC_ISSUER?.trim() || null,
    oidcClientId: env.SSO_CLIENT_ID?.trim() || null,
    oidcClientSecret: env.SSO_CLIENT_SECRET?.trim() || null,
    oidcRedirectUri: env.SSO_DESKTOP_REDIRECT_URI?.trim() || null,
    llmBaseUrl: env.LLM_BASE_URL?.trim() || null,
    llmApiKey: env.LLM_API_KEY?.trim() || null,
    llmModel: env.LLM_MODEL?.trim() || 'internal-fast',
    llmTimeoutMs: num(env.LLM_TIMEOUT_MS, 120_000),
    llmCostPer1kPromptCny: num(env.LLM_COST_PER_1K_PROMPT_CNY, 0.002),
    llmCostPer1kCompletionCny: num(env.LLM_COST_PER_1K_COMPLETION_CNY, 0.006),
    difyBaseUrl: env.DIFY_BASE_URL?.trim() || null,
    difyApiKey: env.DIFY_API_KEY?.trim() || null,
    teamsConfigured: Boolean(env.TEAMS_BOT_APP_ID?.trim()),
    policyHandshakeRequired: bool(env.POLICY_HANDSHAKE_REQUIRED),
    clarifyOnStubMatch: bool(env.CLARIFY_ON_STUB_MATCH, true),
    localToolTimeoutMs: num(env.LOCAL_TOOL_TIMEOUT_MS, 3000),
    // DSH 内核默认关闭：未显式开启时行为与 v1.7 完全一致。
    dshKernelEnabled: bool(env.DSH_KERNEL_ENABLED),
    dshBinPath: env.DSH_BIN_PATH?.trim() || null,
    dshHome: path.resolve(env.DSH_HOME ?? path.join(repoRoot, 'data', 'dsh-home')),
    dshPatchDir: path.resolve(env.DSH_PATCH_DIR ?? path.join(repoRoot, 'data', 'dsh-patches')),
    dshWorkspaceDir: path.resolve(
      env.DSH_WORKSPACE_DIR ?? path.join(repoRoot, 'data', 'dsh-workspace'),
    ),
    repoRoot,
    schemaSqlPath: path.resolve(
      env.SCHEMA_SQL_PATH ?? path.join(repoRoot, 'db', 'init', '01_agentdesk_mvp_schema.sql'),
    ),
    specsDir: path.resolve(env.SPECS_DIR ?? path.join(repoRoot, 'specs')),
    dataDir: path.resolve(env.DATA_DIR ?? path.join(repoRoot, 'data')),
    skillsDataDir: path.resolve(
      env.SKILLS_STORAGE_DIR ?? path.join(repoRoot, 'data', 'skills'),
    ),
    ...overrides,
  };
  return config;
}
