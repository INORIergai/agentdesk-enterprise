// SSO 认证自检：本地口令全链路 + OIDC 真实验签（本地 IdP 模拟）+ 负向用例。
// 需要 PG：默认取隔离测试库 bluejay-test-pg(55432)；可用 BLUEJAY_AUDIT_PG_* 覆盖。
import http from 'node:http';
import net from 'node:net';
import { createHash, createSign, generateKeyPairSync, randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { createSsoGateway } from '../sso/auth.mjs';
import { hashPassword } from '../sso/local.mjs';
import { seal } from '../sso/session.mjs';
const log = () => {}; // no-op（保留兼容）

const require = createRequire(import.meta.url);
let pg; try { pg = require('pg'); } catch { pg = require('D:/ai program/easywork/apps/control-plane/node_modules/pg'); }

// ---- 工具 ----
function rawRequest(port, { method = 'GET', path = '/', headers = {}, body = null } = {}) {
  return new Promise((resolve, reject) => {
    const s = net.connect(port, '127.0.0.1');
    let buf = Buffer.alloc(0);
    s.on('connect', () => {
      const hs = { ...headers };
      if (body) { const len = Buffer.byteLength(body); hs['content-length'] = String(len); hs['content-type'] = hs['content-type'] || 'application/x-www-form-urlencoded'; }
      s.write(method + ' ' + path + ' HTTP/1.1\r\nHost: 127.0.0.1:' + port + '\r\nConnection: close\r\n' + Object.entries(hs).map(([k, v]) => k + ': ' + v).join('\r\n') + '\r\n\r\n');
      if (body) s.write(body);
    });
    s.on('data', (d) => { buf = Buffer.concat([buf, d]); });
    s.on('close', () => {
      const text = buf.toString('latin1');
      const idx = text.indexOf('\r\n\r\n');
      const head = idx >= 0 ? text.slice(0, idx) : text;
      const body = idx >= 0 ? Buffer.from(buf.slice(idx + 4)).toString('utf8') : '';
      const [statusLine, ...lines] = head.split('\r\n');
      const status = Number((statusLine.split(' ')[1] || 0));
      const h = {};
      for (const l of lines) { const i = l.indexOf(':'); if (i > 0) { const k = l.slice(0, i).toLowerCase(); const val = l.slice(i + 1).trim(); h[k] = h[k] ? h[k] + ', ' + val : val; } }
      resolve({ status, headers: h, body });
    });
    s.on('error', reject);
  });
}
const cookieFrom = (res, name) => {
  const sc = res.headers['set-cookie'] || '';
  const m = new RegExp(name + '=([^;]+)').exec(sc);
  return m ? m[1] : null;
};
const b64u = (b) => Buffer.from(b).toString('base64url');
function signJwt(payload, key, kid, alg = 'RS256') {
  const header = { alg, typ: 'JWT', kid };
  const h = b64u(JSON.stringify(header)), p = b64u(JSON.stringify(payload));
  const s = createSign('RSA-SHA256').update(h + '.' + p).sign(key);
  return h + '.' + p + '.' + b64u(s);
}

// ---- 准备：实例映射 + PG ----
const INSTANCE_PORT = Number(process.env.SSO_TEST_UPSTREAM || 0);
const upstream = http.createServer((req, res) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ ok: true, user: 'mapped' })); });
await new Promise((r) => upstream.listen(INSTANCE_PORT, '127.0.0.1', r));
const upstreamPort = upstream.address().port;

// 隔离 PG 测试库
let client = null, localOpts;
const PG = {
  host: process.env.BLUEJAY_AUDIT_PG_HOST || '127.0.0.1',
  port: Number(process.env.BLUEJAY_AUDIT_PG_PORT || 55432),
  user: process.env.BLUEJAY_AUDIT_PG_USER || 'bluejay',
  password: process.env.BLUEJAY_AUDIT_PG_PASSWORD || '',
  db: process.env.BLUEJAY_AUDIT_PG_DB || 'bluejay',
};
const results = { local: {}, oidc: {}, negative: {} };
try {
  client = new pg.Client({ host: PG.host, port: PG.port, user: PG.user, password: PG.password, database: PG.db });
  await client.connect();
} catch (e) { client = null; results.pgSkipped = e.message; }

log('pg connected=' + !!client);
if (client) {
  await client.query('create table if not exists departments (id text primary key, name text not null)');
  await client.query('create table if not exists accounts (id text primary key, sso_sub text unique, name text not null, email text unique not null, password_hash text, status text not null default \'active\', department_id text references departments(id), role text)');
  await client.query("insert into departments(id,name) values('d1','研发中心') on conflict (id) do nothing");
  const pw = hashPassword('S3cret!pass');
  await client.query("delete from accounts where email in ('alice@corp.local','disabled@corp.local') or id in ('a1','a2')");
  await client.query(
    "insert into accounts(id,sso_sub,name,email,password_hash,status,department_id,role) values('a1','sub-alice','爱丽丝','alice@corp.local',$1,'active','d1','employee') " +
    "on conflict (id) do update set password_hash=excluded.password_hash, status='active'", [pw]);
  await client.query(
    "insert into accounts(id,sso_sub,name,email,password_hash,status,department_id,role) values('a2','sub-disabled','禁用','disabled@corp.local',$1,'disabled','d1','employee') " +
    "on conflict (id) do update set password_hash=excluded.password_hash, status='disabled'", [pw]);
  localOpts = { query: (sql, params) => client.query(sql, params) };
}

const audit = [];
const SECRET = randomBytes(32).toString('base64url');

// ---- A. 本地口令模式 ----
if (localOpts) {
  const gw = createSsoGateway({
    mode: 'local', secret: SECRET, brand: 'Bluejay',
    local: localOpts,
    resolveInstance: (sub) => ({ port: upstreamPort }),
    onAudit: (e) => audit.push(e),
  });
  const port = await gw.listen(0);
  log('local gateway listening ' + port);

  // 未登录 → 303 到 /login
  const r0 = await rawRequest(port, { path: '/' });
  results.local.unauthenticatedRedirect = { status: r0.status, location: r0.headers.location };

  // 登录页
  const r1 = await rawRequest(port, { path: '/login' });
  results.local.loginPage = { status: r1.status, hasForm: /action="\/auth\/local\/login"/.test(r1.body), title: (/<title>([^<]*)<\/title>/.exec(r1.body) || [])[1] };

  // 错误口令
  const badBody = 'email=alice%40corp.local&password=wrong';
  const r2 = await rawRequest(port, { method: 'POST', path: '/auth/local/login', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: badBody });
  results.local.wrongPassword = { status: r2.status, showsError: /邮箱或密码错误/.test(r2.body) };

  // 正确口令
  const okBody = 'email=alice%40corp.local&password=' + encodeURIComponent('S3cret!pass');
  const r3 = await rawRequest(port, { method: 'POST', path: '/auth/local/login', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: okBody });
  const sid = cookieFrom(r3, 'bluejay_sid');
  results.local.correctPassword = { status: r3.status, location: r3.headers.location, hasSessionCookie: !!sid, cookieHttpOnly: /HttpOnly/i.test(r3.headers['set-cookie'] || '') };

  // 带会话访问 → 路由到实例
  const r4 = await rawRequest(port, { path: '/', headers: { cookie: 'bluejay_sid=' + sid } });
  results.local.authenticatedRouted = { status: r4.status, body: r4.body.slice(0, 40) };

  // 被禁用账号
  const disBody = 'email=disabled%40corp.local&password=' + encodeURIComponent('S3cret!pass');
  const r5 = await rawRequest(port, { method: 'POST', path: '/auth/local/login', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: disBody });
  results.local.disabledAccount = { status: r5.status, showsDisabled: /已被禁用/.test(r5.body) };

  // 锁定：连错 5 次
  let lockedStatus = 0;
  for (let i = 0; i < 5; i++) {
    const b = 'email=alice%40corp.local&password=nope' + i;
    const rr = await rawRequest(port, { method: 'POST', path: '/auth/local/login', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: b });
    lockedStatus = rr.status;
  }
  results.local.lockout = { lastStatus: lockedStatus, is423: lockedStatus === 423 };

  // 登出
  const r6 = await rawRequest(port, { path: '/auth/logout', headers: { cookie: 'bluejay_sid=' + sid } });
  results.local.logout = { status: r6.status, clearsCookie: /bluejay_sid=;/.test(r6.headers['set-cookie'] || '') };

  // 伪造会话 cookie 被拒
  const r7 = await rawRequest(port, { path: '/', headers: { cookie: 'bluejay_sid=forged.value' } });
  results.local.forgedCookie = { status: r7.status, redirected: r7.status === 303 };

  results.local.auditEvents = audit.map((a) => a.event);
  await gw.close();
}

// ---- B. OIDC 模式（本地 IdP 模拟 + 真实 RS256 验签）----
{
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'test-kid', alg: 'RS256', use: 'sig' };
  const CLIENT_ID = 'bluejay-client';
  const ISSUER = 'https://idp.test.local';
  let lastNonce = null;
  let seenCodes = new Map();

  let IDP_BASE = '';
  const idp = http.createServer(async (req, res) => {
    const u = new URL(req.url, 'http://127.0.0.1');
    if (u.pathname === '/.well-known/openid-configuration') {
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ issuer: ISSUER, authorization_endpoint: IDP_BASE + '/authorize', token_endpoint: IDP_BASE + '/token', jwks_uri: IDP_BASE + '/jwks' }));
    }
    if (u.pathname === '/jwks') {
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ keys: [jwk] }));
    }
    if (u.pathname === '/token' && req.method === 'POST') {
      let body = ''; for await (const c of req) body += c;
      const p = new URLSearchParams(body);
      const code = p.get('code');
      const rec = seenCodes.get(code);
      const now = Math.floor(Date.now() / 1000);
      const payload = { iss: ISSUER, aud: CLIENT_ID, sub: 'sub-oidc-user', email: 'oidc@corp.local', name: 'OIDC 用户', nonce: rec ? rec.nonce : 'bogus', iat: now, exp: now + 300 };
      const idToken = signJwt(payload, privateKey, 'test-kid');
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ access_token: 'at', id_token: idToken, token_type: 'Bearer' }));
    }
    res.writeHead(404); res.end();
  });
  await new Promise((r) => idp.listen(0, '127.0.0.1', r));
  const idpPort = idp.address().port;
  IDP_BASE = 'http://127.0.0.1:' + idpPort;

  const gw = createSsoGateway({
    mode: 'oidc', secret: SECRET, brand: 'Bluejay',
    oidc: { issuer: IDP_BASE, clientId: CLIENT_ID, clientSecret: 'shh', redirectUri: 'http://127.0.0.1/redirect', fetchImpl: fetch, verify: async (token, o) => {
      const { verifyIdToken } = await import('../sso/oidc.mjs');
      return verifyIdToken(token, { ...o, issuer: ISSUER, jwksUri: IDP_BASE + '/jwks', fetchImpl: fetch });
    } },
    resolveInstance: () => ({ port: upstreamPort }),
    onAudit: (e) => audit.push(e),
  });
  const port = await gw.listen(0);
  log('oidc gateway listening ' + port);

  // start → 303 到 IdP，带 state/nonce/PKCE
  const s1 = await rawRequest(port, { path: '/auth/oidc/start' });
  const loc = new URL(s1.headers.location || 'http://x/');
  const state = loc.searchParams.get('state');
  const nonce = loc.searchParams.get('nonce');
  const challenge = loc.searchParams.get('code_challenge');
  results.oidc.start = { status: s1.status, hasState: !!state, hasNonce: !!nonce, pkceS256: loc.searchParams.get('code_challenge_method') === 'S256', hasChallenge: !!challenge, ticketCookie: !!cookieFrom(s1, 'bluejay_oidc') };

  // 注册一次性 code
  const code = 'code-' + randomBytes(6).toString('hex');
  seenCodes.set(code, { nonce });
  const ticket = cookieFrom(s1, 'bluejay_oidc');

  // callback → 成功建会话
  const c1 = await rawRequest(port, { path: '/auth/oidc/callback?state=' + encodeURIComponent(state) + '&code=' + code, headers: { cookie: 'bluejay_oidc=' + ticket } });
  results.oidc.callback = { status: c1.status, location: c1.headers.location, hasSession: !!cookieFrom(c1, 'bluejay_sid'), errorText: (function(){ const m = /class="err">([^<]*)</.exec(c1.body||''); return m ? m[1] : null; })() };

  // 带会话 → 路由
  const sid = cookieFrom(c1, 'bluejay_sid');
  const c2 = await rawRequest(port, { path: '/', headers: { cookie: 'bluejay_sid=' + sid } });
  results.oidc.authenticatedRouted = { status: c2.status, body: c2.body.slice(0, 40) };

  // 负向 1：state 不匹配
  const code2 = 'code2-' + randomBytes(4).toString('hex'); seenCodes.set(code2, { nonce });
  const n1 = await rawRequest(port, { path: '/auth/oidc/callback?state=WRONG&code=' + code2, headers: { cookie: 'bluejay_oidc=' + ticket } });
  results.negative.stateMismatch = { status: n1.status, rejected: n1.status === 400 };

  // 负向 2：nonce 不匹配（IdP 发 bogus nonce 无法模拟，改用 verify 直接测）
  const { verifyIdToken } = await import('../sso/oidc.mjs');
  const now = Math.floor(Date.now() / 1000);
  const goodPayload = { iss: ISSUER, aud: CLIENT_ID, sub: 'u', nonce: 'n1', iat: now, exp: now + 300 };
  const goodToken = signJwt(goodPayload, privateKey, 'test-kid');
  let nonceRejected = false;
  try { await verifyIdToken(goodToken, { issuer: ISSUER, audience: CLIENT_ID, nonce: 'n2', jwksUri: IDP_BASE + '/jwks' }); }
  catch (e) { nonceRejected = /nonce/.test(e.message); }
  results.negative.nonceMismatch = { rejected: nonceRejected };

  // 负向 3：伪造签名（另一把私钥）
  const other = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const forged = signJwt(goodPayload, other.privateKey, 'test-kid');
  let sigRejected = false;
  try { await verifyIdToken(forged, { issuer: ISSUER, audience: CLIENT_ID, nonce: 'n1', jwksUri: IDP_BASE + '/jwks' }); }
  catch (e) { sigRejected = /签名/.test(e.message); }
  results.negative.forgedSignature = { rejected: sigRejected };

  // 负向 4：过期
  const expired = signJwt({ ...goodPayload, exp: now - 120, iat: now - 600 }, privateKey, 'test-kid');
  let expRejected = false;
  try { await verifyIdToken(expired, { issuer: ISSUER, audience: CLIENT_ID, nonce: 'n1', jwksUri: IDP_BASE + '/jwks' }); }
  catch (e) { expRejected = /过期/.test(e.message); }
  results.negative.expired = { rejected: expRejected };

  // 负向 5：aud 不匹配
  const wrongAud = signJwt({ ...goodPayload, aud: 'someone-else' }, privateKey, 'test-kid');
  let audRejected = false;
  try { await verifyIdToken(wrongAud, { issuer: ISSUER, audience: CLIENT_ID, nonce: 'n1', jwksUri: IDP_BASE + '/jwks' }); }
  catch (e) { audRejected = /audience/.test(e.message); }
  results.negative.audienceMismatch = { rejected: audRejected };

  // 负向 6：alg 降级 none
  let algRejected = false;
  try {
    const noneTok = b64u(JSON.stringify({ alg: 'none', typ: 'JWT' })) + '.' + b64u(JSON.stringify(goodPayload)) + '.';
    await verifyIdToken(noneTok, { issuer: ISSUER, audience: CLIENT_ID, jwksUri: IDP_BASE + '/jwks' });
  } catch (e) { algRejected = /算法/.test(e.message); }
  results.negative.algNone = { rejected: algRejected };

  await gw.close(); idp.close();
}

if (client) await client.end();
upstream.close();

const flat = { ...results.local, ...results.oidc, ...results.negative };
const checks = [
  results.local.unauthenticatedRedirect?.status === 303,
  results.local.loginPage?.hasForm === true,
  results.local.wrongPassword?.status === 401 && results.local.wrongPassword?.showsError === true,
  results.local.correctPassword?.status === 303 && results.local.correctPassword?.hasSessionCookie === true && results.local.correctPassword?.cookieHttpOnly === true,
  results.local.authenticatedRouted?.status === 200,
  results.local.disabledAccount?.status === 403,
  results.local.lockout?.is423 === true,
  results.local.logout?.status === 303,
  results.local.forgedCookie?.redirected === true,
  results.oidc.start?.status === 303 && results.oidc.start?.pkceS256 === true,
  results.oidc.callback?.status === 303 && results.oidc.callback?.hasSession === true,
  results.oidc.authenticatedRouted?.status === 200,
  results.negative.stateMismatch?.rejected === true,
  results.negative.nonceMismatch?.rejected === true,
  results.negative.forgedSignature?.rejected === true,
  results.negative.expired?.rejected === true,
  results.negative.audienceMismatch?.rejected === true,
  results.negative.algNone?.rejected === true,
];
const ok = checks.every(Boolean);
console.log(JSON.stringify({ ok, passed: checks.filter(Boolean).length, total: checks.length, ...results }, null, 2));
process.exit(ok ? 0 : 1);
