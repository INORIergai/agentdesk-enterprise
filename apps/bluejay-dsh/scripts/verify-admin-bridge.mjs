// 管理端对接 + 策略注入自检：
//   A. admin-web 兼容层：/api/admin/policies*（扁平点路径 ↔ 嵌套、camelCase、鉴权）
//   B. 逐字段 sources 来源
//   C. 策略 → 工具面收敛（profile 补丁真实禁用/放行）
import http from 'node:http';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createPolicyStore } from '../policy/store.mjs';
import { createAssetStore } from '../policy/assets.mjs';
import { createAdminCompatApi, flatten, unflatten, sourcesFor } from '../policy/adminCompat.mjs';
import { buildBluejayPatch, policyToolGroups } from '../src/profile.mjs';
import { resolveDshBin } from '../src/config.mjs';

const require = createRequire(import.meta.url);
let pg; try { pg = require('pg'); } catch { pg = require('D:/ai program/easywork/apps/control-plane/node_modules/pg'); }
const PG = {
  host: process.env.BLUEJAY_AUDIT_PG_HOST || '127.0.0.1',
  port: Number(process.env.BLUEJAY_AUDIT_PG_PORT || 55432),
  user: process.env.BLUEJAY_AUDIT_PG_USER || 'bluejay',
  password: process.env.BLUEJAY_AUDIT_PG_PASSWORD || '',
  db: process.env.BLUEJAY_AUDIT_PG_DB || 'bluejay',
};
const client = new pg.Client({ host: PG.host, port: PG.port, user: PG.user, password: PG.password, database: PG.db });
await client.connect();
const query = (sql, p) => client.query(sql, p);

try { await query('create extension if not exists pgcrypto'); } catch {}
await query('create table if not exists departments(id text primary key, name text not null)');
await query('create table if not exists accounts(id text primary key, sso_sub text unique, name text, email text unique, password_hash text, status text default \'active\', department_id text, role text)');
await query('create table if not exists managed_policies(id text default gen_random_uuid()::text primary key, version bigserial unique not null, scope_type text not null, department_id text, policy_json jsonb not null, locked_fields text[] not null default \'{}\', is_published boolean not null default false, published_by text, published_at timestamptz, created_at timestamptz default now())');
await query('create table if not exists ai_employees(id text default gen_random_uuid()::text primary key, employee_key text not null, version text not null, name text not null, visibility text not null default \'private\', status text not null default \'draft\', accept_mode text default \'observe\', owner_id text, department_id text, manifest_yaml text, manifest_json jsonb, golden_dataset_id text, is_active_release boolean not null default false, created_at timestamptz default now())');
await query('delete from managed_policies');
await query("delete from accounts where email like '%@compat.local' or id like 'compat-%'");
await query("insert into departments(id,name) values('cd1','兼容测试部') on conflict (id) do nothing");
await query("insert into accounts(id,sso_sub,name,email,status,department_id,role) values('compat-u1','compat-s1','兼容用户','u1@compat.local','active','cd1','employee') on conflict (id) do update set department_id=excluded.department_id");

const store = createPolicyStore({ query });
const assets = createAssetStore({ query });
const TOKEN = '{{SECRET_a6yplf5e}}';
const compat = createAdminCompatApi({ store, assets, query });
const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  const m = /^Bearer\s+(.+)$/.exec(String(req.headers.authorization || ''));
  if (url.pathname.startsWith('/api/admin/policies')) {
    if (m?.[1] !== TOKEN) { res.writeHead(401, { 'content-type': 'application/json' }); return res.end('{"error":"unauthorized"}'); }
    return compat(req, res, url);
  }
  res.writeHead(404); res.end('nf');
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const port = server.address().port;
function call(path, { method = 'GET', token = TOKEN, body = null } = {}) {
  return new Promise((resolve, reject) => {
    const headers = {}; let payload = null;
    if (token) headers.authorization = 'Bearer ' + token;
    if (body) { payload = JSON.stringify(body); headers['content-type'] = 'application/json'; headers['content-length'] = Buffer.byteLength(payload); }
    const r = http.request({ host: '127.0.0.1', port, path, method, headers }, (res) => { let b = ''; res.on('data', (d) => (b += d)); res.on('end', () => resolve({ status: res.statusCode, body: b ? JSON.parse(b) : null })); });
    r.on('error', reject); if (payload) r.write(payload); r.end();
  });
}
const R = { compat: {}, sources: {}, inject: {} };

// ---- A. admin-web 兼容层 ----
R.compat.transformFlat = flatten({ llm: { gatewayUrl: 'http://gw/v1', defaultModel: 'm1' }, cli: { allowShell: false } });
R.compat.transformNested = unflatten({ 'llm.gatewayUrl': 'http://gw/v1', 'cli.allowShell': false });

R.compat.noToken = (await call('/api/admin/policies', { token: null })).status;           // 401
// 发布公司策略（admin-web 风格：camelCase + 扁平键）
const pub = await call('/api/admin/policies/publish', { method: 'POST', body: {
  scopeType: 'company',
  policy: { 'llm.gatewayUrl': 'https://litellm.corp.internal/v1', 'llm.defaultModel': 'enterprise-balanced', 'cli.allowShell': false },
  lockedFields: ['llm.gatewayUrl'],
} });
R.compat.publish = { status: pub.status, scopeType: pub.body?.scopeType, policy: pub.body?.policy, lockedFields: pub.body?.lockedFields };
// 发布部门策略
const pubD = await call('/api/admin/policies/publish', { method: 'POST', body: {
  scopeType: 'department', departmentId: 'cd1',
  policy: { 'cli.allowShell': true, 'workspace.requireOutputDir': true },
  lockedFields: ['workspace.requireOutputDir'],
} });
R.compat.publishDept = { status: pubD.status, scopeType: pubD.body?.scopeType, departmentId: pubD.body?.departmentId };
const list = await call('/api/admin/policies');
R.compat.list = { status: list.status, count: list.body?.length, firstKeys: Object.keys(list.body?.[0]?.policy || {}).sort() };
const eff = await call('/api/admin/policies/effective?departmentId=cd1');
R.compat.effective = { status: eff.status, policy: eff.body?.policy, lockedFields: eff.body?.lockedFields };

// ---- B. 逐字段 sources ----
const s = eff.body?.sources || {};
R.sources.llmGatewayUrl = s['llm.gatewayUrl'];             // company（锁）
R.sources.cliAllowShell = s['cli.allowShell'];             // department
R.sources.workspaceRequire = s['workspace.requireOutputDir'];// department（锁）

// ---- C. 策略 → 工具面收敛（真实补丁）----
const pStrict = { cli: { allowShell: false }, workspace: { allowOutputDir: true } };
const pLoose = { cli: { allowShell: true }, workspace: { allowFileTools: true } };
const pCustom = { tools: { allowedGroups: ['fs', 'web'] } };  // web 永久禁止
R.inject.strictGroups = policyToolGroups(pStrict);     // []
R.inject.looseGroups = policyToolGroups(pLoose);       // ['pwsh','fs','fs_search']
R.inject.customGroups = policyToolGroups(pCustom);     // ['fs']

const DSH_HOME = 'D:\\ai program\\easywork\\tmp\\bluejay-policy-probe';
mkdirSync(resolve(DSH_HOME, 'profiles/bluejay'), { recursive: true });
const overlay = resolve(DSH_HOME, 'p.generated.yml');
writeFileSync(overlay, buildBluejayPatch({ baseUrl: 'http://192.168.31.143:3425/v1', model: 'auto/deepseek-v4.1-flash', apiKeyEnv: 'INTRANET_LLM_API_KEY', allowedGroups: R.inject.looseGroups }));
mkdirSync(resolve(DSH_HOME, 'profiles/bluejay'), { recursive: true });
writeFileSync(resolve(DSH_HOME, 'profiles/bluejay/package.json'), JSON.stringify({ name: 'dsh-profile-bluejay', private: true, dependencies: {}, dsh: { profile: { bundles: ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app'] } } }, null, 2));
writeFileSync(resolve(DSH_HOME, 'profiles/bluejay/cordis.yml'), '[]');
const dump = spawnSync(process.execPath, [resolveDshBin(), '--profile', 'bluejay', '--patch', overlay, '--dump-config'], {
  encoding: 'utf8', maxBuffer: 128 << 20, env: { ...process.env, DSH_HOME, DSH_TELEMETRY_MODE: 'DISABLED' },
});
const state = {}; let cur = null;
for (const ln of String(dump.stdout || '').split('\n')) {
  const m = ln.match(/^- id: (.+)$/); if (m) { cur = m[1].trim(); continue; }
  const d = ln.match(/^\s+disabled:\s*(.+)$/); if (d && cur) { state[cur] = d[1].trim(); cur = null; }
}
R.inject.dumpExit = dump.status;
R.inject.pwshEnabled = state['tool-pwsh'];                                 // false（放行）
R.inject.fsEnabled = state['tool-fs'];                                  // false（放行）
R.inject.webStillDisabled = state['tool-web'];                            // true（永久禁）
R.inject.subagentStillDisabled = state['tool-subagent'];                  // true（未放行）

await new Promise((r) => server.close(r));
await client.end();

const checks = [
  R.compat.transformFlat['llm.gatewayUrl'] === 'http://gw/v1',
  R.compat.transformNested.llm?.gatewayUrl === 'http://gw/v1',
  R.compat.noToken === 401,
  R.compat.publish.status === 200 && R.compat.publish.scopeType === 'company',
  R.compat.publish.policy['llm.gatewayUrl'] === 'https://litellm.corp.internal/v1',
  JSON.stringify(R.compat.publish.lockedFields) === JSON.stringify(['llm.gatewayUrl']),
  R.compat.list.status === 200 && R.compat.list.count === 2,
  R.compat.effective.status === 200,
  R.compat.effective.policy['cli.allowShell'] === true,
  R.compat.effective.policy['workspace.requireOutputDir'] === true,
  R.sources.llmGatewayUrl === 'company',
  R.sources.cliAllowShell === 'department',
  R.sources.workspaceRequire === 'department',
  R.inject.strictGroups.length === 0,
  R.inject.looseGroups.includes('pwsh') && R.inject.looseGroups.includes('fs'),
  JSON.stringify(R.inject.customGroups) === JSON.stringify(['fs']),
  R.inject.dumpExit === 0,
  R.inject.pwshEnabled === 'false',
  R.inject.fsEnabled === 'false',
  R.inject.webStillDisabled === 'true',
  R.inject.subagentStillDisabled === 'true',
];
const ok = checks.every(Boolean);
console.log(JSON.stringify({ ok, passed: checks.filter(Boolean).length, total: checks.length, ...R }, null, 2));
process.exit(ok ? 0 : 1);
