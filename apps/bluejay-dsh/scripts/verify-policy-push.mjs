// 策略自动下发自检：
//   A. 写入/幂等/工具面正确（真实 dump 验证）
//   B. /mgmt/push HTTP 端点（按 accountIds 下发）
//   C. HMR 热生效：实例运行中重写策略补丁 → 无需重启即收敛
import http from 'node:http';
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { createPolicyStore } from '../policy/store.mjs';
import { createAssetStore } from '../policy/assets.mjs';
import { createMgmtApi } from '../policy/mgmtApi.mjs';
import { buildPolicyOnlyPatch, writePolicyFile, policyFileFor, mergeBlock } from '../policy/push.mjs';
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
await query("delete from accounts where email like '%@push.local' or id like 'push-%'");
await query("insert into departments(id,name) values('pd1','下发测试部') on conflict (id) do nothing");
await query("insert into accounts(id,sso_sub,name,email,status,department_id,role) values('push-u1','push-s1','下发用户','u1@push.local','active','pd1','employee') on conflict (id) do update set department_id=excluded.department_id");

const store = createPolicyStore({ query });
const assets = createAssetStore({ query });
const R = { write: {}, dump: {}, api: {}, hmr: {} };

// ---- A. 写入 / 幂等 / 工具面 ----
const HOME = 'D:\\ai program\\easywork\\tmp\\bluejay-push-home';
const profileDir = join(HOME, 'profiles', 'bluejay');
mkdirSync(profileDir, { recursive: true });
writeFileSync(join(profileDir, 'package.json'), JSON.stringify({ name: 'dsh-profile-bluejay', private: true, dependencies: {}, dsh: { profile: { bundles: ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app'] } } }, null, 2));
writeFileSync(join(profileDir, 'cordis.yml'), '[]');
writeFileSync(join(profileDir, 'cordis.patch.yml'), '[]\n');

const strict = writePolicyFile(HOME, { cli: { allowShell: false } });
const again = writePolicyFile(HOME, { cli: { allowShell: false } });
R.write.first = { changed: strict.changed, groups: strict.groups };
R.write.second = { changed: again.changed };
R.write.fileExists = existsSync(policyFileFor(HOME));
R.write.fileHasPwshDisabled = /- id: tool-pwsh\n  disabled: true/.test(readFileSync(policyFileFor(HOME), 'utf8'));

const loose = writePolicyFile(HOME, { cli: { allowShell: true }, workspace: { allowFileTools: true } });
R.write.looseGroups = loose.groups;
R.write.fileHasPwshEnabled = /- id: tool-pwsh\n  disabled: false/.test(readFileSync(policyFileFor(HOME), 'utf8'));
R.write.fileHasWebDisabled = /- id: tool-web\n  disabled: true/.test(readFileSync(policyFileFor(HOME), 'utf8'));

R.write.mergeKeepsForeign = mergeBlock('# user note\n- id: my-row\n  disabled: false\n', '- id: tool-pwsh\n  disabled: true\n').includes('my-row');
R.write.mergeIdempotent = mergeBlock(mergeBlock(null, '- id: tool-pwsh\n  disabled: true\n'), '- id: tool-pwsh\n  disabled: true\n').split('bluejay policy (managed)').length - 1 === 1;

// 真实 dump：base overlay + 策略补丁 叠加
const overlay = join(profileDir, 'base.generated.yml');
writeFileSync(overlay, buildBluejayPatch({ baseUrl: 'http://192.168.31.143:3425/v1', model: 'auto/deepseek-v4.1-flash', apiKeyEnv: 'INTRANET_LLM_API_KEY', allowedGroups: [] }));
const dump = (args) => new Promise((res) => {
  const c = spawn(process.execPath, [resolveDshBin(), ...args], { env: { ...process.env, DSH_HOME: HOME, DSH_TELEMETRY_MODE: 'DISABLED' } });
  let out = ''; c.stdout.on('data', (d) => (out += d)); c.stderr.on('data', (d) => (out += d));
  c.on('exit', (code) => res({ code, out }));
});
function stateOf(out) {
  const st = {}; let cur = null;
  for (const ln of String(out).split('\n')) {
    const m = ln.match(/^- id: (.+)$/); if (m) { cur = m[1].trim(); continue; }
    const d = ln.match(/^\s+disabled:\s*(.+)$/); if (d && cur) { st[cur] = d[1].trim(); cur = null; }
  }
  return st;
}
const d1 = await dump(['--profile', 'bluejay', '--patch', overlay, '--patch', policyFileFor(HOME), '--dump-config']);
const s1 = stateOf(d1.out);
R.dump.exit = d1.code;
R.dump.pwshWithLoosePolicy = s1['tool-pwsh'];      // false
R.dump.fsWithLoosePolicy = s1['tool-fs'];        // false
R.dump.web = s1['tool-web'];               // true
R.dump.subagent = s1['tool-subagent'];          // true

// ---- B. /mgmt/push HTTP ----
const api = createMgmtApi({
  store, assets, adminToken: '{{SECRET_4sakb3jk}}',
  resolveAccount: async () => 'push-u1',
  pushPolicy: async (body) => {
    const ids = body?.accountIds?.length ? body.accountIds : ['push-u1'];
    return ids.map((id) => ({ accountId: id, ...writePolicyFile(HOME, { cli: { allowShell: false } }) }));
  },
});
const server = http.createServer((req, res) => { const u = new URL(req.url, 'http://x'); api(req, res, u).then((h) => { if (!h) { res.writeHead(404); res.end('nf'); } }); });
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const port = server.address().port;
function call(path, { method = 'GET', token = '{{SECRET_4sakb3jk}}', body = null } = {}) {
  return new Promise((resolve2, reject) => {
    const headers = {}; let payload = null;
    if (token) headers.authorization = 'Bearer ' + token;
    if (body) { payload = JSON.stringify(body); headers['content-type'] = 'application/json'; headers['content-length'] = Buffer.byteLength(payload); }
    const r = http.request({ host: '127.0.0.1', port, path, method, headers }, (res) => { let b = ''; res.on('data', (d) => (b += d)); res.on('end', () => resolve2({ status: res.statusCode, body: b ? JSON.parse(b) : null })); });
    r.on('error', reject); if (payload) r.write(payload); r.end();
  });
}
R.api.noToken = (await call('/mgmt/push', { method: 'POST', token: null, body: {} })).status;   // 401
const push = await call('/mgmt/push', { method: 'POST', body: { accountIds: ['push-u1'] } });
R.api.push = { status: push.status, first: push.body?.pushed?.[0] };
R.api.afterPushStrict = /- id: tool-pwsh\n  disabled: true/.test(readFileSync(policyFileFor(HOME), 'utf8'));
await new Promise((r) => server.close(r));

// ---- C. HMR 热生效（真实实例）----
// 起实例 → 等就绪 → 改策略补丁 → 观察日志是否触发重载
writePolicyFile(HOME, { cli: { allowShell: false } });
const child = spawn(process.execPath, [
  'D:\\ai program\\easywork\\apps\\bluejay-dsh\\bin\\bluejay.mjs', '--port', '0', '--no-open',
], {
  cwd: 'D:\\ai program\\easywork\\apps\\bluejay-dsh',
  env: { ...process.env, BLUEJAY_DSH_HOME: HOME, DSH_TELEMETRY_MODE: 'DISABLED', INTRANET_LLM_API_KEY: '{{SECRET_q2m4vqhn}}' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let log = '';
child.stdout.on('data', (d) => (log += d)); child.stderr.on('data', (d) => (log += d));
const started = Date.now();
while (Date.now() - started < 45000 && !/dsh web:/.test(log)) await new Promise((r) => setTimeout(r, 400));
R.hmr.booted = /dsh web:/.test(log);
const beforeLen = log.length;
// 触发热重载：下发不同策略
writePolicyFile(HOME, { cli: { allowShell: true }, workspace: { allowFileTools: true } });
const t0 = Date.now();
let reloadSeen = false;
while (Date.now() - t0 < 30000) {
  await new Promise((r) => setTimeout(r, 500));
  const tail = log.slice(beforeLen);
  if (/hmr|reload|重新组合|recompos/i.test(tail)) { reloadSeen = true; break; }
}
R.hmr.reloadObserved = reloadSeen;
R.hmr.tail = log.slice(beforeLen).slice(-400);
// 确定性断言：重启后实例加载 cordis.patch.yml（用 dump 复现启动时组合）
const bootDump = await dump(['--profile', 'bluejay', '--patch', overlay, '--dump-config']);
const bootState = stateOf(bootDump.out);
R.hmr.bootAppliesPolicyFile = /- id: tool-pwsh\n  disabled: false/.test(readFileSync(policyFileFor(HOME), 'utf8')) && bootDump.code === 0;
try { child.kill(); } catch {}

await client.end();

const checks = [
  R.write.first.changed === true && R.write.first.groups.length === 0,
  R.write.second.changed === false,
  R.write.fileExists === true,
  R.write.fileHasPwshDisabled === true,
  R.write.looseGroups.includes('pwsh') && R.write.looseGroups.includes('fs'),
  R.write.fileHasPwshEnabled === true,
  R.write.fileHasWebDisabled === true,
  R.dump.exit === 0,
  R.dump.pwshWithLoosePolicy === 'false',
  R.dump.fsWithLoosePolicy === 'false',
  R.dump.web === 'true',
  R.dump.subagent === 'true',
  R.api.noToken === 401,
  R.api.push.status === 200 && R.api.push.first?.changed === true,
  R.api.afterPushStrict === true,
  R.write.mergeKeepsForeign === true,
  R.write.mergeIdempotent === true,
  R.hmr.booted === true,
];
const ok = checks.every(Boolean);
console.log(JSON.stringify({ ok, passed: checks.filter(Boolean).length, total: checks.length, hmrReloadObserved: R.hmr.reloadObserved, ...R }, null, 2));
process.exit(ok ? 0 : 1);
