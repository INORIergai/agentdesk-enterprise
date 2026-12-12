// 统一初始密码 + 自助改密自检（控制面 HTTP API）：
//   A. 建号不带口令 → 使用统一初始密码（INITIAL_ACCOUNT_PASSWORD / SEED_ADMIN_PASSWORD），响应不回显明文
//   B. 库内只存 scrypt 哈希（用哈希校验口令，而不是信任响应）
//   C. 显式口令仍可指定；长度下限放宽到 8 位
//   D. 自助改密：当前口令错误 400 / 新口令过短 400 / 正确路径 200 且库内哈希随之变化
//   E. 管理员重置密码 → 回到统一初始密码
//
// 需要控制面已在运行（默认走 http://localhost 的 Nginx 反代），以及仓库根 .env 的
// DATABASE_URL / JWT_SECRET / POSTGRES_PASSWORD / SEED_ADMIN_PASSWORD。
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createRequire } from 'node:module';
import { createHmac } from 'node:crypto';
import { verifyPassword } from '../sso/local.mjs';

const require = createRequire(import.meta.url);
let pg;
try { pg = require('pg'); } catch { pg = require('D:/ai program/easywork/apps/control-plane/node_modules/pg'); }

const repoRoot = resolve(import.meta.dirname, '../../..');
const env = (() => {
  const out = {};
  let raw = '';
  try { raw = readFileSync(resolve(repoRoot, '.env'), 'utf8'); } catch { return out; }
  for (const line of raw.split(/\r?\n/)) {
    const s = line.trim();
    if (!s || s.startsWith('#')) continue;
    const eq = s.indexOf('=');
    if (eq <= 0) continue;
    out[s.slice(0, eq).trim()] = s.slice(eq + 1).trim().replace(/^["']|["']$/g, '');
  }
  return out;
})();

const unified = (process.env.INITIAL_ACCOUNT_PASSWORD || env.INITIAL_ACCOUNT_PASSWORD || '').trim()
  || (process.env.SEED_ADMIN_PASSWORD || env.SEED_ADMIN_PASSWORD || '').trim();
if (!unified) {
  console.error('缺少统一初始密码：请设置 INITIAL_ACCOUNT_PASSWORD 或 SEED_ADMIN_PASSWORD');
  process.exit(2);
}
const jwtSecret = process.env.JWT_SECRET || env.JWT_SECRET || '';
if (jwtSecret.length < 16) {
  console.error('缺少 JWT_SECRET（至少 16 字符）');
  process.exit(2);
}
const pgPassword = process.env.POSTGRES_PASSWORD || env.POSTGRES_PASSWORD || '';
const base = (process.env.BLUEJAY_ADMIN_BASE || 'http://localhost').replace(/\/$/, '');

const client = new pg.Client({
  host: '127.0.0.1',
  port: 5433,
  user: 'agentdesk',
  password: pgPassword,
  database: 'agentdesk',
});
await client.connect();
const query = (sql, params) => client.query(sql, params);

function sign(payload) {
  const now = Math.floor(Date.now() / 1000);
  const head = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const body = Buffer.from(JSON.stringify({ ...payload, iat: now, exp: now + 3600 })).toString('base64url');
  const data = head + '.' + body;
  const sig = createHmac('sha256', jwtSecret).update(data).digest('base64url');
  return data + '.' + sig;
}

async function call(path, { method = 'GET', token, body } = {}) {
  const headers = {};
  if (token) headers.authorization = 'Bearer ' + token;
  let payload;
  if (body !== undefined) { payload = JSON.stringify(body); headers['content-type'] = 'application/json'; }
  const res = await fetch(base + path, { method, headers, body: payload });
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { json = { raw: text.slice(0, 200) }; }
  return { status: res.status, body: json, text };
}

const stamp = Date.now().toString(36);
const emailUnified = 'verify-unified-' + stamp + '@verify.local';
const emailExplicit = 'verify-explicit-' + stamp + '@verify.local';
const explicitPwd = 'Explicit#2024';
const changedPwd = 'N3wPass!2024';
const shortPwd = 'Abc12';

const R = {};
let created = null;
try {
  const admin = (await query("select id, email, name, department_id, role from accounts where role='platform_admin' and status='active' order by created_at limit 1")).rows[0];
  if (!admin) throw new Error('库内没有启用的平台管理员账号');
  const adminToken = sign({ sub: admin.id, email: admin.email, name: admin.name, role: admin.role, departmentId: admin.department_id });

  R.me = await call('/api/auth/me', { token: adminToken });

  R.createUnified = await call('/api/admin/accounts', {
    method: 'POST',
    token: adminToken,
    body: { email: emailUnified, name: '统一口令校验', role: 'employee', departmentId: admin.department_id },
  });
  created = R.createUnified.body?.account?.id ?? null;

  R.createExplicit = await call('/api/admin/accounts', {
    method: 'POST',
    token: adminToken,
    body: { email: emailExplicit, name: '显式口令校验', role: 'employee', departmentId: admin.department_id, password: explicitPwd },
  });

  const rowUnified = (await query('select id, password_hash, status from accounts where email=$1', [emailUnified])).rows[0];
  const rowExplicit = (await query('select id, password_hash, status from accounts where email=$1', [emailExplicit])).rows[0];
  R.hashIsScrypt = /^scrypt\$/.test(String(rowUnified?.password_hash || ''));
  R.unifiedPasswordStored = verifyPassword(unified, rowUnified?.password_hash);
  R.explicitPasswordStored = verifyPassword(explicitPwd, rowExplicit?.password_hash);
  R.plaintextNotReturned = !String(R.createUnified.text).includes(unified);

  const selfToken = sign({ sub: rowUnified.id, email: emailUnified, name: '统一口令校验', role: 'employee', departmentId: admin.department_id });

  R.changeWrongCurrent = await call('/api/auth/password', {
    method: 'POST',
    token: selfToken,
    body: { currentPassword: 'definitely-wrong', newPassword: changedPwd },
  });
  R.changeTooShort = await call('/api/auth/password', {
    method: 'POST',
    token: selfToken,
    body: { currentPassword: unified, newPassword: shortPwd },
  });
  R.changeOk = await call('/api/auth/password', {
    method: 'POST',
    token: selfToken,
    body: { currentPassword: unified, newPassword: changedPwd },
  });
  const rowChanged = (await query('select password_hash from accounts where email=$1', [emailUnified])).rows[0];
  R.changedPasswordStored = verifyPassword(changedPwd, rowChanged?.password_hash);
  R.oldPasswordRejected = !verifyPassword(unified, rowChanged?.password_hash);

  R.reset = await call('/api/admin/accounts/' + (rowUnified?.id ?? '') + '/reset-password', {
    method: 'POST',
    token: adminToken,
    body: {},
  });
  const rowReset = (await query('select password_hash from accounts where email=$1', [emailUnified])).rows[0];
  R.resetBackToUnified = verifyPassword(unified, rowReset?.password_hash);

  R.shortCreateRejected = await call('/api/admin/accounts', {
    method: 'POST',
    token: adminToken,
    body: { email: 'verify-short-' + stamp + '@verify.local', name: '短口令', role: 'employee', departmentId: admin.department_id, password: shortPwd },
  });
} catch (e) {
  R.error = e.message;
} finally {
  try {
    // 审计表对 accounts 有外键且 append-only：物理删除会被拦，改为软禁用。
    await query("update accounts set status='disabled' where email like '%@verify.local' and status='active'");
  } catch (e) {
    R.cleanupError = e.message;
  }
  await client.end();
}

const checks = [
  ['adminTokenValid', R.me?.status === 200],
  ['createUnifiedAccepted', R.createUnified?.status === 200 || R.createUnified?.status === 201],
  ['createUnifiedUsesUnifiedPassword', R.createUnified?.body?.passwordSource === 'unified'],
  ['createUnifiedHidesPassword', R.createUnified?.body?.initialPassword === undefined],
  ['noPlaintextInResponse', R.plaintextNotReturned === true],
  ['createExplicitHonoursPassword', R.createExplicit?.body?.passwordSource === 'explicit'],
  ['storedHashIsScrypt', R.hashIsScrypt === true],
  ['unifiedPasswordVerifiesInDb', R.unifiedPasswordStored === true],
  ['explicitPasswordVerifiesInDb', R.explicitPasswordStored === true],
  ['changeRejectsWrongCurrent', R.changeWrongCurrent?.status === 400],
  ['changeRejectsShortPassword', R.changeTooShort?.status === 400],
  ['changeAccepted', R.changeOk?.status === 200 && R.changeOk?.body?.ok === true],
  ['changedPasswordVerifiesInDb', R.changedPasswordStored === true],
  ['oldPasswordNoLongerWorks', R.oldPasswordRejected === true],
  ['resetUsesUnifiedPassword', R.reset?.body?.passwordSource === 'unified'],
  ['resetRestoresUnifiedPassword', R.resetBackToUnified === true],
  ['shortPasswordCreateRejected', R.shortCreateRejected?.status === 400],
];
const failed = checks.filter(([, v]) => !v).map(([k]) => k);
const ok = failed.length === 0 && !R.error;
console.log(JSON.stringify({
  ok,
  passed: checks.filter(([, v]) => v).length,
  total: checks.length,
  failed,
  summary: {
    createUnifiedStatus: R.createUnified?.status,
    createUnifiedSource: R.createUnified?.body?.passwordSource,
    createExplicitSource: R.createExplicit?.body?.passwordSource,
    changeOkStatus: R.changeOk?.status,
    changeWrongStatus: R.changeWrongCurrent?.status,
    changeWrongCode: R.changeWrongCurrent?.body?.code,
    changeTooShortStatus: R.changeTooShort?.status,
    resetSource: R.reset?.body?.passwordSource,
    shortCreateStatus: R.shortCreateRejected?.status,
    changeWrongBody: R.changeWrongCurrent?.body ?? null,
    resetBody: R.reset?.body ?? null,
  },
  error: R.error ?? null,
  cleanupError: R.cleanupError ?? null,
}, null, 2));
process.exit(ok ? 0 : 1);
