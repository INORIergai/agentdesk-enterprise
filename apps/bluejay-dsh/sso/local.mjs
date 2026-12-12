/**
 * 本地口令身份提供者（内网 / PoC / 自检）：
 *   - 账号来自 accounts 表（email + password_hash + status）
 *   - scrypt 校验，恒定时间比较
 *   - 连续失败锁定（与旧控制面一致的策略：5 次 / 5 分钟）
 * 在无 OIDC 时启用；登录成功产出统一的身份主体。
 */
import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';

export const MAX_FAILURES = 5;
export const LOCK_MS = 5 * 60 * 1000;
const SCRYPT_KEYLEN = 32;
const DUMMY = 'scrypt$16384$8$1$' + Buffer.alloc(16).toString('base64') + '$' + Buffer.alloc(32).toString('base64');

/** 生成 scrypt 口令散列：scrypt$N$r$p$salt$hash。 */
export function hashPassword(password, N = 16384, r = 8, p = 1) {
  const salt = randomBytes(16);
  const hash = scryptSync(String(password), salt, SCRYPT_KEYLEN, { N, r, p, maxmem: 128 * N * r * 2 });
  return 'scrypt$' + N + '$' + r + '$' + p + '$' + salt.toString('base64') + '$' + hash.toString('base64');
}

/** 恒定时间校验口令。 */
export function verifyPassword(password, stored) {
  const s = String(stored || DUMMY);
  const parts = s.split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const N = Number(parts[1]), r = Number(parts[2]), p = Number(parts[3]);
  const salt = Buffer.from(parts[4], 'base64');
  const expected = Buffer.from(parts[5], 'base64');
  let actual;
  try { actual = scryptSync(String(password), salt, expected.length, { N, r, p, maxmem: 128 * N * r * 2 }); }
  catch { return false; }
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

/** 口令身份提供者：需要一个 query(sql, params) 能力的连接（PG 池）。 */
export function createLocalProvider({ query, now = () => Date.now(), maxFailures = MAX_FAILURES, lockMs = LOCK_MS }) {
  const locks = new Map();

  async function accountByEmail(email) {
    const res = await query(
      'select a.id, a.email, a.name, a.sso_sub, a.password_hash, a.status, a.department_id, a.role, d.name as department_name ' +
      'from accounts a join departments d on d.id = a.department_id where lower(a.email) = lower($1) limit 1',
      [email],
    );
    return res.rows[0] || null;
  }

  return {
    kind: 'local',
    async loadById(email) {
      const row = await accountByEmail(email);
      return row ? toPrincipal(row) : null;
    },
    async authenticate({ email, password }) {
      const key = String(email || '').trim().toLowerCase();
      const t = now();
      const lock = locks.get(key);
      if (lock && lock.lockedUntil > t) throw Object.assign(new Error('连续登录失败次数过多，账号已临时锁定'), { code: 'ACCOUNT_LOCKED', status: 423 });

      const row = await accountByEmail(key);
      const ok = verifyPassword(password, row?.password_hash);
      if (!row || !ok) {
        const cur = lock && lock.lockedUntil ? lock : { failures: (lock?.failures || 0) + 1, lockedUntil: 0 };
        if (cur.failures >= maxFailures) { cur.lockedUntil = t + lockMs; cur.failures = 0; locks.set(key, cur); throw Object.assign(new Error('连续登录失败次数过多，账号已临时锁定'), { code: 'ACCOUNT_LOCKED', status: 423 }); }
        locks.set(key, cur);
        throw Object.assign(new Error('邮箱或密码错误'), { code: 'BAD_CREDENTIALS', status: 401 });
      }
      locks.delete(key);
      if (row.status !== 'active') throw Object.assign(new Error('账号已被禁用'), { code: 'ACCOUNT_DISABLED', status: 403 });
      return toPrincipal(row);
    },
  };
}

export function toPrincipal(row) {
  return {
    sub: row.sso_sub || row.id,
    email: row.email,
    name: row.name,
    accountId: row.id,
    departmentId: row.department_id,
    departmentName: row.department_name,
    role: row.role,
    // 每用户独立 DSH 实例的 home 键
    homeKey: String(row.sso_sub || row.id),
  };
}
