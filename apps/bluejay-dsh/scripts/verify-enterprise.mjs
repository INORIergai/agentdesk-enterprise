import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { hashPassword } from '../sso/local.mjs';
import { waitForPort } from '../src/supervisor.mjs';

const require = createRequire(import.meta.url);
let pg;
try { pg = require('pg'); } catch { pg = require('../../control-plane/node_modules/pg'); }
const password = process.env.BLUEJAY_AUDIT_PG_PASSWORD;
assert(password, '需要隔离测试库密码');
const connectionString = 'postgres://bluejay:' + encodeURIComponent(password) + '@127.0.0.1:55432/bluejay';
const users = [randomUUID(), randomUUID(), randomUUID()];
const review = process.argv.includes('--review');
const pass = review ? process.env.BLUEJAY_TEST_PASS : randomUUID();
assert(pass && pass.length >= 12, '人工验收需设置至少 12 位临时 BLUEJAY_TEST_PASS');
const admin = randomUUID();
const browserTest = process.argv.includes('--browser');
if (browserTest || review) assert(process.env.INTRANET_LLM_API_KEY, '浏览器验证需要内网模型密钥');
const origin = 'http://127.0.0.1:18999';
const env = { ...process.env, LOCALAPPDATA: mkdtempSync(join(tmpdir(), 'bluejay-check-')),
  BLUEJAY_AUTH_PG_URL: connectionString, BLUEJAY_MGMT_TOKEN: admin, INTRANET_LLM_API_KEY: browserTest || review ? process.env.INTRANET_LLM_API_KEY : randomUUID() };
for (const name of ['BLUEJAY_DSH_HOME', 'BLUEJAY_MGMT_PG_URL', 'BLUEJAY_SSO_SECRET', 'BLUEJAY_AUDIT_PG_URL', 'BLUEJAY_TEST_PASS', 'BLUEJAY_AUDIT_PG_PASSWORD', 'BLUEJAY_POLICY_JSON']) delete env[name];
const client = new pg.Client({ connectionString });
await client.connect();
let gateway;
try {
  for (const user of users) {
    await client.query('insert into departments(id,name) values($1,$1)', [user]);
    await client.query("insert into managed_policies(id,scope_type,department_id,policy_json,is_published) values($1,'department',$1,$2,true)", [user, { testGroup: user }]);
    await client.query("insert into accounts(id,sso_sub,name,email,password_hash,status,role,department_id) values($1,$1,$1,$2,$3,'active','employee',$1)", [user, user + '@bluejay.internal', hashPassword(pass)]);
    await client.query("insert into ai_employees(id,employee_key,version,name,visibility,status,owner_id,is_active_release) values($1,$1,'1',$1,'private','certified',$1,true)", [user]);
  }
  gateway = spawn(process.execPath, ['bin/gateway.mjs', '--auth', 'local', '--mgmt', '--users', users.slice(0, 2).join(','), '--entry-port', '18999', '--base-port', '18996'], { env, stdio: 'inherit' });
  await waitForPort(18999);
  const request = (path, options = {}) => fetch(origin + path, { redirect: 'manual', signal: AbortSignal.timeout(45000), ...options });
  assert.equal((await request('/api/me/policy')).status, 401);
  for (const user of users) {
    const login = await request('/auth/local/login', { method: 'POST', body: new URLSearchParams({ email: user + '@bluejay.internal', password: pass }) });
    assert.equal(login.status, 303);
    const headers = { cookie: login.headers.get('set-cookie').split(';')[0] };
    assert.equal(login.headers.get('location'), '/workspace-entry');
    const entry = await request('/workspace-entry', { headers });
    if (user === users[2]) {
      assert.equal(entry.status, 403);
      continue;
    }
    assert.equal(entry.status, 303);
    assert.equal(new URL(entry.headers.get('location'), entry.url).href, origin + '/');
    headers.cookie += '; ' + entry.headers.getSetCookie().map(value => value.split(';')[0]).join('; ');
    const home = await request('/', { headers });
    assert.equal(home.status, 200);
    assert.match(await home.text(), /__DSH_BOOT__/);
    const policy = await request('/api/me/policy', { headers });
    assert.equal(policy.status, 200);
    assert.equal((await policy.json()).policy.testGroup, user);
    const result = await (await request('/api/me/assets', { headers })).json();
    assert.deepEqual(result.assets.filter(asset => users.includes(asset.id)).map(asset => asset.id), [user]);
    assert.equal((await request('/auth/logout', { headers })).status, 303);
    assert.equal((await request('/')).status, 303);
  }
  const push = await request('/mgmt/push', { method: 'POST', headers: { authorization: 'Bearer ' + admin, 'content-type': 'application/json' }, body: JSON.stringify({ accountIds: [users[0]], restart: true }) });
  const { pushed } = await push.json();
  assert.equal(pushed[0].restarted, true, pushed[0].reason);
  assert.equal((await request('/login')).status, 200);
  if (browserTest) {
    for (const user of users.slice(0, 2)) {
      const browser = spawn(process.execPath, ['scripts/verify-firstscreen.mjs'], {
        env: { ...process.env, BLUEJAY_TEST_EMPLOYEE: user, BLUEJAY_TEST_PASS: pass }, stdio: 'inherit',
      });
      const code = await new Promise(resolve => browser.once('exit', resolve));
      assert.equal(code, 0, '浏览器验收失败');
    }
  }
  console.log('PASS: two DSH homes, login, policy, private assets, logout, unassigned user, restart');
  if (review) {
    const prompt = createInterface({ input: process.stdin, output: process.stdout });
    console.log(origin + '/login', users.slice(0, 2).map(user => user + '@bluejay.internal'));
    try { await prompt.question('验收结束后按回车关闭实例并清理临时账号。'); }
    finally { prompt.close(); }
  }
} finally {
  if (gateway?.pid && gateway.exitCode === null) {
    if (process.platform === 'win32') spawnSync('taskkill.exe', ['/PID', String(gateway.pid), '/T', '/F'], { shell: false, windowsHide: true });
    else gateway.kill();
  }
  await client.query('delete from ai_employees where id=any($1::text[])', [users]);
  await client.query('delete from accounts where id=any($1::text[])', [users]);
  await client.query('delete from managed_policies where id=any($1::text[])', [users]);
  await client.query('delete from departments where id=any($1::text[])', [users]);
  await client.end();
}
