// 策略/资产下发自检：三层合并 + locked_fields + 资产可见性 + 唯一活跃版本 + 管理 API(HTTP)。
// PG：默认隔离测试库 bluejay-test-pg(55432)，可用 BLUEJAY_AUDIT_PG_* 覆盖。
import http from 'node:http';
import { createRequire } from 'node:module';
import { createPolicyStore } from '../policy/store.mjs';
import { createAssetStore } from '../policy/assets.mjs';
import { createMgmtApi } from '../policy/mgmtApi.mjs';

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
const query = (sql, params) => client.query(sql, params);

// schema
try { await query('create extension if not exists pgcrypto'); } catch {}
await query('create table if not exists departments(id text primary key, name text not null)');
await query('create table if not exists accounts(id text primary key, sso_sub text unique, name text, email text unique, password_hash text, status text default \'active\', department_id text, role text)');
await query('create table if not exists managed_policies(id text default gen_random_uuid()::text primary key, version bigserial unique not null, scope_type text not null, department_id text, policy_json jsonb not null, locked_fields text[] not null default \'{}\', is_published boolean not null default false, published_by text, published_at timestamptz, created_at timestamptz default now())');
await query('create table if not exists ai_employees(id text default gen_random_uuid()::text primary key, employee_key text not null, version text not null, name text not null, visibility text not null default \'private\', status text not null default \'draft\', accept_mode text default \'observe\', owner_id text, department_id text, manifest_yaml text, manifest_json jsonb, golden_dataset_id text, is_active_release boolean not null default false, created_at timestamptz default now())');

// 干净起点
await query('delete from managed_policies');
await query('delete from ai_employees');
await query("insert into departments(id,name) values('d1','研发中心'),('d2','市场部') on conflict (id) do nothing");
await query("delete from accounts where email in ('alice.policy@corp.local','bob.policy@corp.local') or id in ('a-alice','a-bob')");
await query("insert into accounts(id,sso_sub,name,email,status,department_id,role) values('a-alice','s-alice','爱丽丝','alice.policy@corp.local','active','d1','employee'),('a-bob','s-bob','鲍勃','bob.policy@corp.local','active','d2','employee') on conflict (id) do update set department_id=excluded.department_id");

const store = createPolicyStore({ query });
const assets = createAssetStore({ query });
const R = { policy: {}, assets: {}, api: {}, pinned: {} };

// ---- A. 策略三层合并 + locked ----
await store.createPolicy({ scope: 'company', policy: { ui: { theme: 'dark', fontSize: 12 }, tools: { allow: ['read'] } }, lockedFields: ['ui.theme', 'tools.allow'], publish: true });
await store.createPolicy({ scope: 'department', departmentId: 'd1', policy: { ui: { theme: 'light', fontSize: 14 }, tools: { allow: ['read', 'write'], net: false } }, publish: true });
const effAlice = await store.resolveEffective('a-alice', { ui: { theme: 'blue', fontSize: 20 } });
R.policy.companyLockedTheme = effAlice.policy.ui.theme;           // 期望 dark（公司锁）
R.policy.companyLockedTools = effAlice.policy.tools.allow;        // 期望 ['read']（公司锁）
R.policy.deptFontSize = effAlice.policy.ui.fontSize;              // 期望 14（部门 > 用户 20）
R.policy.deptExtraNet = effAlice.policy.tools.net;                // 期望 false（部门补充）
R.policy.sources = effAlice.sources;

// 部门锁：d2 部门策略锁 ui.fontSize=16，用户偏好 9 不得覆盖
await store.createPolicy({ scope: 'department', departmentId: 'd2', policy: { ui: { fontSize: 16 } }, lockedFields: ['ui.fontSize'], publish: true });
const effBob = await store.resolveEffective('a-bob', { ui: { fontSize: 9 } });
R.policy.deptLockedFontSize = effBob.policy.ui.fontSize;          // 期望 16（部门锁压过用户 9）
R.policy.bobTheme = effBob.policy.ui.theme;                        // 期望 dark（公司）
R.policy.bobTools = effBob.policy.tools.allow;                     // 期望 ['read']

// ---- B. 资产可见性 ----
const c1 = await assets.createAsset({ employeeKey: 'sfdx-reviewer', version: '1.0.0', name: 'SF/DX 初审员', visibility: 'company', departmentId: 'd1', ownerId: 'a-alice', manifestYaml: 'k: v', manifestJson: { role: 'reviewer' } });
await assets.publishAsset(c1.id);
const c2 = await assets.createAsset({ employeeKey: 'market-helper', version: '1.0.0', name: '市场助手', visibility: 'department', departmentId: 'd1', ownerId: 'a-alice', manifestYaml: 'k: v', manifestJson: {} });
await assets.publishAsset(c2.id);
const c3 = await assets.createAsset({ employeeKey: 'alice-private', version: '1.0.0', name: '爱丽丝私有', visibility: 'private', departmentId: 'd1', ownerId: 'a-alice', manifestYaml: 'k: v', manifestJson: {} });
await assets.publishAsset(c3.id);
const visAlice = (await assets.visibleAssets('a-alice')).map((a) => a.employee_key).sort();
const visBob = (await assets.visibleAssets('a-bob')).map((a) => a.employee_key).sort();
R.assets.aliceVisible = visAlice;   // 期望含 sfdx-reviewer, market-helper, alice-private
R.assets.bobVisible = visBob;       // 期望仅 sfdx-reviewer

// ---- C. 唯一活跃版本：同 employee_key 新版本发布后旧版下架 ----
const c1b = await assets.createAsset({ employeeKey: 'sfdx-reviewer', version: '1.1.0', name: 'SF/DX 初审员', visibility: 'company', departmentId: 'd1', ownerId: 'a-alice', manifestYaml: 'k: v2', manifestJson: { role: 'reviewer', v: 2 } });
await assets.publishAsset(c1b.id);
const sfActive = await query("select version from ai_employees where employee_key='sfdx-reviewer' and is_active_release=true");
R.pinned.activeVersions = sfActive.rows.map((r) => r.version);      // 期望 ['1.1.0']
R.pinned.visibleV = (await assets.visibleAssets('a-bob')).find((a) => a.employee_key === 'sfdx-reviewer')?.version;

// ---- D. 管理 API（HTTP）----
const api = createMgmtApi({ store, assets, adminToken: 'test-token', resolveAccount: async (req) => (req.headers['x-test-user'] === 'alice' ? 'a-alice' : null) });
const server = http.createServer((req, res) => { const u = new URL(req.url, 'http://x'); api(req, res, u).then((handled) => { if (!handled) { res.writeHead(404); res.end('nf'); } }); });
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const port = server.address().port;
function req(path, { method = 'GET', token = null, user = null, body = null } = {}) {
  return new Promise((resolve, reject) => {
    const headers = {};
    if (token) headers.authorization = 'Bearer ' + token;
    if (user) headers['x-test-user'] = user;
    let payload = null;
    if (body) { payload = JSON.stringify(body); headers['content-type'] = 'application/json'; headers['content-length'] = Buffer.byteLength(payload); }
    const r = http.request({ host: '127.0.0.1', port, path, method, headers }, (res) => { let b = ''; res.on('data', (d) => (b += d)); res.on('end', () => resolve({ status: res.statusCode, body: b ? JSON.parse(b) : null })); });
    r.on('error', reject); if (payload) r.write(payload); r.end();
  });
}
R.api.noToken = (await req('/mgmt/policies')).status;               // 401
R.api.listPolicies = (await req('/mgmt/policies', { token: 'test-token' })).status; // 200
const createResp = await req('/mgmt/policies', { method: 'POST', token: 'test-token', body: { scope: 'company', policy: { ui: { theme: 'x' } }, lockedFields: [], publish: false } });
R.api.createPolicy = createResp.status;                              // 201
R.api.effective = (await req('/mgmt/policies/effective?accountId=a-alice', { token: 'test-token' })).status; // 200
R.api.meNoSession = (await req('/api/me/policy')).status;            // 401
const mePolicy = await req('/api/me/policy', { user: 'alice' });
R.api.mePolicy = { status: mePolicy.status, theme: mePolicy.body?.policy?.ui?.theme };
const meAssets = await req('/api/me/assets', { user: 'alice' });
R.api.meAssets = { status: meAssets.status, count: meAssets.body?.assets?.length };
await new Promise((r) => server.close(r));
await client.end();

// ---- 判定 ----
const checks = [
  R.policy.companyLockedTheme === 'dark',
  JSON.stringify(R.policy.companyLockedTools) === JSON.stringify(['read']),
  R.policy.deptFontSize === 14,
  R.policy.deptExtraNet === false,
  R.policy.deptLockedFontSize === 16,
  R.policy.bobTheme === 'dark',
  JSON.stringify(R.policy.bobTools) === JSON.stringify(['read']),
  R.assets.aliceVisible.join(',') === 'alice-private,market-helper,sfdx-reviewer',
  R.assets.bobVisible.join(',') === 'sfdx-reviewer',
  R.pinned.activeVersions.length === 1 && R.pinned.activeVersions[0] === '1.1.0',
  R.pinned.visibleV === '1.1.0',
  R.api.noToken === 401,
  R.api.listPolicies === 200,
  R.api.createPolicy === 201,
  R.api.effective === 200,
  R.api.meNoSession === 401,
  R.api.mePolicy.status === 200 && R.api.mePolicy.theme === 'dark',
  R.api.meAssets.status === 200 && R.api.meAssets.count === 3,
];
const ok = checks.every(Boolean);
console.log(JSON.stringify({ ok, passed: checks.filter(Boolean).length, total: checks.length, ...R }, null, 2));
process.exit(ok ? 0 : 1);
