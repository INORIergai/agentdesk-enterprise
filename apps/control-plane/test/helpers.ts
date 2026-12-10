import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import pg from 'pg';
import type { FastifyInstance } from 'fastify';
import { loadConfig, type AppConfig } from '../src/config.js';
import { buildApp } from '../src/app.js';

export interface TestEnv {
  app: FastifyInstance;
  config: AppConfig;
  schema: string;
  otaDir: string;
  password: string;
  login(email: string): Promise<string>;
  api(
    method: string,
    url: string,
    opts?: { token?: string; body?: unknown; headers?: Record<string, string> },
  ): Promise<{ status: number; body: any; headers: Record<string, any>; raw: string }>;
  cleanup(): Promise<void>;
}

/** Boots the full app against an isolated Postgres schema on the local database. */
export async function createTestEnv(overrides: Partial<AppConfig> = {}): Promise<TestEnv> {
  const schema = `test_${randomBytes(6).toString('hex')}`;
  const password = `T-${randomBytes(12).toString('base64url')}`;
  const otaDir = mkdtempSync(path.join(tmpdir(), 'agentdesk-ota-'));
  const skillsDir = mkdtempSync(path.join(tmpdir(), 'agentdesk-skills-'));

  const base = loadConfig({
    jwtSecret: randomBytes(32).toString('hex'),
    mandateHmacSecret: randomBytes(32).toString('hex'),
  } as Partial<AppConfig>);

  const admin = new pg.Client({ connectionString: base.databaseUrl });
  await admin.connect();
  await admin.query(`CREATE SCHEMA "${schema}"`);
  await admin.end();

  const config: AppConfig = {
    ...base,
    nodeEnv: process.env.TEST_LOG === '1' ? 'development' : 'test',
    logLevel: process.env.TEST_LOG === '1' ? 'error' : 'silent',
    dbSchema: schema,
    jwtSecret: randomBytes(32).toString('hex'),
    mandateHmacSecret: randomBytes(32).toString('hex'),
    seedAdminPassword: password,
    otaStorageDir: otaDir,
    skillsDataDir: skillsDir,
    localToolTimeoutMs: 200,
    llmBaseUrl: null,
    difyBaseUrl: null,
    oidcEnabled: false,
    loginRateLimitMax: 1000,
    corsOrigins: ['http://admin.test'],
    ...overrides,
  };
  const app = await buildApp({ config });
  await app.ready();

  // 产品默认「关闭人工审核」；集成用例仍要覆盖审批门，因此测试库里显式切到 enterprise。
  const seeder = new pg.Client({ connectionString: base.databaseUrl });
  await seeder.connect();
  try {
    await seeder.query(`SET search_path TO "${schema}"`);
    await seeder.query(
      `INSERT INTO ai_employee_runtime (employee_key, approval_mode)
         SELECT employee_key, 'enterprise' FROM ai_employees WHERE is_active_release = TRUE
       ON CONFLICT (employee_key) DO UPDATE SET approval_mode = 'enterprise'`,
    );
  } finally {
    await seeder.end();
  }

  const api: TestEnv['api'] = async (method, url, opts = {}) => {
    const headers: Record<string, string> = { ...(opts.headers ?? {}) };
    if (opts.token) headers.authorization = `Bearer ${opts.token}`;
    let payload: string | Buffer | undefined;
    if (opts.body !== undefined) {
      if (Buffer.isBuffer(opts.body) || typeof opts.body === 'string') {
        payload = opts.body as string | Buffer;
      } else {
        payload = JSON.stringify(opts.body);
        headers['content-type'] ??= 'application/json';
      }
    }
    const res = await app.inject({ method: method as 'GET', url, headers, payload });
    let body: any = res.body;
    try {
      body = res.body ? JSON.parse(res.body) : null;
    } catch {
      /* keep raw */
    }
    return { status: res.statusCode, body, headers: res.headers, raw: res.body };
  };

  const login = async (email: string) => {
    const r = await api('POST', '/api/auth/login', { body: { email, password } });
    if (r.status !== 200) throw new Error(`login failed for ${email}: ${r.status}`);
    return r.body.accessToken as string;
  };

  return {
    app,
    config,
    schema,
    otaDir,
    password,
    login,
    api,
    async cleanup() {
      await app.close();
      const dropper = new pg.Client({ connectionString: base.databaseUrl });
      await dropper.connect();
      await dropper.query(`DROP SCHEMA "${schema}" CASCADE`);
      await dropper.end();
      rmSync(otaDir, { recursive: true, force: true });
      rmSync(skillsDir, { recursive: true, force: true });
    },
  };
}

export async function waitFor<T>(
  fn: () => Promise<T | null | undefined | false>,
  timeoutMs = 15_000,
  intervalMs = 100,
): Promise<T> {
  const start = Date.now();
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() - start > timeoutMs) throw new Error('waitFor timeout');
    await new Promise((r) => setTimeout(r, intervalMs));
  }
}
