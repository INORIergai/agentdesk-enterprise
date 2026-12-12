#!/usr/bin/env node
/**
 * 对内统一入口网关（§4.1 A + 反向代理）。
 *   node bin/gateway.mjs --users alice,bob --entry-port 8899 --base-port 18000
 * 每用户一实例（独立 DSH_HOME/端口），网关按 /u/<user>/ 路由到对应实例，含 WebSocket 转发。
 * 实例以 --public-url http://<entry>/u/<user>/ --trusted-host <entry> 启动，使 DSH 生成的资源/接口地址带正确前缀。
 */
import { spawnUser, waitForPort, allocatePorts, stopUser } from '../src/supervisor.mjs';
import { resolveDshHome } from '../src/config.mjs';
import { createGateway } from '../src/proxy.mjs';
import { createSsoGateway } from '../sso/auth.mjs';
import { createPolicyStore } from '../policy/store.mjs';
import { createAssetStore } from '../policy/assets.mjs';
import { createMgmtApi } from '../policy/mgmtApi.mjs';
import { createAdminCompatApi } from '../policy/adminCompat.mjs';
import { writePolicyFile } from '../policy/push.mjs';
import { randomBytes } from 'node:crypto';

function parseArgs(argv) {
  const o = { users: [], entryPort: 8899, basePort: 18000, entryHost: '127.0.0.1', auth: 'none' };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--users') o.users = String(argv[++i] || '').split(',').map((x) => x.trim()).filter(Boolean);
    else if (argv[i] === '--entry-port') o.entryPort = Number(argv[++i]);
    else if (argv[i] === '--base-port') o.basePort = Number(argv[++i]);
    else if (argv[i] === '--entry-host') o.entryHost = argv[++i];
    else if (argv[i] === '--auth') o.auth = argv[++i];
    else if (argv[i] === '--oidc-issuer') o.oidcIssuer = argv[++i];
    else if (argv[i] === '--oidc-client-id') o.oidcClientId = argv[++i];
    else if (argv[i] === '--mgmt') o.mgmt = true;
  }
  return o;
}
const { users, entryPort, basePort, entryHost, auth, oidcIssuer, oidcClientId, mgmt } = parseArgs(process.argv.slice(2));
if (users.length === 0) { console.error('用法: node bin/gateway.mjs --users alice,bob --entry-port 8899 --base-port 18000'); process.exit(2); }

const ports = allocatePorts(basePort, users.length);
const recs = users.map((u, i) => spawnUser(u, ports[i], {}, [
  '--public-url', 'http://' + entryHost + ':' + entryPort + '/u/' + u + '/',
  '--trusted-host', entryHost + ':' + entryPort,
]));

let gw = null; let stopping = false;
async function shutdown() {
  if (stopping) return; stopping = true;
  console.log('\n[gateway] 停止全部实例…');
  for (const r of recs) stopUser(r);
  if (gw) try { await gw.close(); } catch {}
  setTimeout(() => process.exit(0), 500);
}
process.on('SIGINT', shutdown); process.on('SIGTERM', shutdown);

try {
  await Promise.all(recs.map((r) => waitForPort(r.port)));
  const routes = new Map(recs.map((r) => [r.user, { port: r.port }]));
  let preHandler;
  if (mgmt) {
    const mgmtUrl = process.env.BLUEJAY_MGMT_PG_URL || process.env.BLUEJAY_AUTH_PG_URL;
    const mgmtToken = process.env.BLUEJAY_MGMT_TOKEN;
    if (!mgmtUrl || !mgmtToken) { console.error('[gateway] --mgmt 需要 BLUEJAY_MGMT_PG_URL 与 BLUEJAY_MGMT_TOKEN'); process.exit(2); }
    const { createRequire: cr } = await import('node:module');
    const rr = cr(import.meta.url);
    let pg; try { pg = rr('pg'); } catch { pg = rr('D:/ai program/easywork/apps/control-plane/node_modules/pg'); }
    const pool = new pg.Pool({ connectionString: mgmtUrl, max: 4 });
    const query = (sql, params) => pool.query(sql, params);
    const store = createPolicyStore({ query });
    const assets = createAssetStore({ query });
    const { open: openSess } = await import('../sso/session.mjs');
    const secret = process.env.BLUEJAY_SSO_SECRET || randomBytes(32).toString('base64url');
    const resolveAccount = async (req) => { const { parseCookies } = await import('../sso/session.mjs'); const s = openSess(parseCookies(req.headers.cookie || '').bluejay_sid, secret); if (!s || !s.sub) return null; const a = await query('select id from accounts where sso_sub=$1 or id::text=$1 limit 1', [s.sub]); return a.rows[0]?.id || null; };
    // 策略下发实现：账号 → 其实例 home → 写策略补丁（HMR 自动生效）
    const homes = new Map(); // user(lower) → DSH_HOME
    for (const r of recs) homes.set(String(r.user).toLowerCase(), resolveDshHome(r.user));
    const pushForAccount = async (accountId) => {
      const a = await query('select id, sso_sub, email from accounts where id=$1 or sso_sub=$1 limit 1', [accountId]);
      const row = a.rows[0];
      if (!row) return { accountId, pushed: false, reason: 'account not found' };
      const key = String(row.sso_sub || row.id).toLowerCase();
      const home = homes.get(key);
      if (!home) return { accountId, user: key, pushed: false, reason: 'no instance for user' };
      const eff = await store.resolveEffective(row.id);
      const w = writePolicyFile(home, eff.policy);
      console.log('[policy] push ' + key + ' changed=' + w.changed + ' groups=' + JSON.stringify(w.groups));
      // 策略变更 → 重启该用户实例，确保生效（不依赖 HMR）
      const restart = w.changed && req2?.restart === true ? await restartUser(key) : { restarted: false, skipped: true };
      return { accountId, user: key, home, ...w, ...restart };
    };
    // 重启某用户实例（策略变更后保证生效；HMR 未触发时的确定性兜底）
    const restartUser = async (user) => {
      const idx = users.indexOf(user);
      if (idx < 0) return { restarted: false, reason: 'no instance' };
      const rec = recs[idx];
      stopUser(rec);
      await new Promise((r) => setTimeout(r, 700));
      const next = spawnUser(user, ports[idx], {}, [
        '--public-url', 'http://' + entryHost + ':' + entryPort + '/u/' + user + '/',
        '--trusted-host', entryHost + ':' + entryPort,
      ]);
      recs[idx] = next;
      await waitForPort(next.port).catch(() => {});
      return { restarted: true, port: next.port };
    };
    const pushPolicy = async (req2) => {
      const ids = Array.isArray(req2?.accountIds) && req2.accountIds.length ? req2.accountIds : (await query('select id from accounts order by id')).rows.map((r) => r.id);
      const out = [];
      for (const id of ids) { try { out.push(await pushForAccount(id)); } catch (e) { out.push({ accountId: id, pushed: false, reason: e.message }); } }
      return out;
    };
    const mgmtHandler = createMgmtApi({ store, assets, adminToken: mgmtToken, resolveAccount, pushPolicy });
    // 启动即下发：所有已赋值实例按当前策略收敛一次
    try { await pushPolicy({}); } catch (e) { console.error('[policy] 初始下发失败: ' + e.message); }
    const compat = createAdminCompatApi({ store, assets, query });
    preHandler = async (req, res) => {
      const url = new URL(req.url, 'http://gw');
      // admin-web 兼容层：/api/admin/policies*（同一 Bearer 防线）
      if (url.pathname.startsWith('/api/admin/policies')) {
        const auth = String(req.headers.authorization || '');
        const m = /^Bearer\s+(.+)$/.exec(auth);
        if (!mgmtToken || !m || m[1] !== mgmtToken) { res.writeHead(401, { 'content-type': 'application/json' }); res.end('{"error":"unauthorized"}'); return true; }
        return compat(req, res, url);
      }
      return mgmtHandler(req, res, url);
    };
  }
  if (auth === 'none') {
    gw = createGateway({ routes, mode: 'path', preHandler });
  } else {
    const secret = process.env.BLUEJAY_SSO_SECRET || randomBytes(32).toString('base64url');
    const useOidc = auth === 'oidc' || auth === 'sso-oidc';
    if (useOidc && (!oidcIssuer || !oidcClientId)) { console.error('[gateway] --auth oidc 需要 --oidc-issuer 与 --oidc-client-id'); process.exit(2); }
    const pgConn = process.env.BLUEJAY_AUTH_PG_URL;
    let query = null;
    if (!useOidc) {
      if (!pgConn) { console.error('[gateway] --auth local 需要 BLUEJAY_AUTH_PG_URL（accounts 表所在库）'); process.exit(2); }
      const { createRequire } = await import('node:module');
      const req = createRequire(import.meta.url);
      let pg; try { pg = req('pg'); } catch { pg = req('D:/ai program/easywork/apps/control-plane/node_modules/pg'); }
      const pool = new pg.Pool({ connectionString: pgConn, max: 4 });
      query = (sql, params) => pool.query(sql, params);
    }
    gw = createSsoGateway({
      mode: useOidc ? 'oidc' : 'local',
      secret,
      brand: 'Bluejay',
      routing: 'path',
      preHandler,
      local: useOidc ? undefined : { query },
      oidc: useOidc ? { issuer: oidcIssuer, clientId: oidcClientId, clientSecret: process.env.BLUEJAY_OIDC_CLIENT_SECRET, redirectUri: 'http://' + entryHost + ':' + entryPort + '/auth/oidc/callback', scope: 'openid profile email' } : undefined,
      resolveInstance: (sub) => { const u = String(sub || '').split('<')[0].replace(/[^A-Za-z0-9._-]/g, '_'); const idx = users.indexOf(u); return { port: idx >= 0 ? ports[idx] : ports[0] }; },
      onAudit: (e) => console.log('[audit] ' + JSON.stringify(e)),
    });
  }
  await gw.listen(entryPort, entryHost);
  console.log('[gateway] 统一入口：http://' + entryHost + ':' + entryPort + '/' + (auth === 'none' ? '' : '（需登录）'));
  for (const r of recs) console.log('  - ' + r.user + '  →  http://' + entryHost + ':' + entryPort + '/u/' + r.user + '/  (实例端口 ' + r.port + ')');
  console.log('[gateway] Ctrl+C 停止。');
} catch (e) {
  console.error('[gateway] 启动失败：' + e.message);
  for (const r of recs) console.error('  ' + r.user + ': ' + r.logs.join('').slice(-300));
  shutdown();
}
for (const r of recs) r.child.on('exit', () => { if (!stopping) { console.error('[gateway] ' + r.user + ' 退出，停止全部。'); shutdown(); } });
setInterval(() => {}, 1 << 30);
