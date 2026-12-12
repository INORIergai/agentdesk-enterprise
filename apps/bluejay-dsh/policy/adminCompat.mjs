/**
 * admin-web 兼容适配层：把 apps/admin-web 既有的 /api/admin/policies* 契约
 * 映射到 Bluejay 的 /mgmt/* 与 /api/me/*。
 *
 * 差异与转换：
 *   1. 策略键：admin-web 用扁平点路径（'llm.gatewayUrl'），存储用嵌套 JSON 对象；
 *   2. 命名：snake_case 行 ↔ camelCase 记录；
 *   3. effective：需返回 { version, policy, lockedFields, sources }，sources 为逐字段来源。
 */
import { getPath } from './store.mjs';

const CAMEL = (row) => ({
  id: row.id,
  version: Number(row.version),
  scopeType: row.scope_type,
  departmentId: row.department_id ?? null,
  policy: row.policy_json ?? {},
  lockedFields: row.locked_fields ?? [],
  isPublished: !!row.is_published,
  publishedBy: row.published_by ?? null,
  publishedAt: row.published_at ?? null,
  createdAt: row.created_at ?? null,
});

/** 扁平点路径对象 → 嵌套对象。 */
export function unflatten(flat) {
  const out = {};
  for (const [path, value] of Object.entries(flat || {})) {
    const keys = String(path).split('.');
    let o = out;
    for (let i = 0; i < keys.length - 1; i++) {
      if (o[keys[i]] == null || typeof o[keys[i]] !== 'object' || Array.isArray(o[keys[i]])) o[keys[i]] = {};
      o = o[keys[i]];
    }
    o[keys[keys.length - 1]] = value;
  }
  return out;
}

/** 逐字段来源：对每个键判定来自 company / department / user。 */
export function sourcesFor(policy, companyPolicy, deptPolicy, lockedFields) {
  const out = {};
  const walk = (obj, prefix) => {
    for (const [k, v] of Object.entries(obj || {})) {
      const path = prefix ? prefix + '.' + k : k;
      if (v && typeof v === 'object' && !Array.isArray(v)) { walk(v, path); continue; }
      const lk = lockedFields || [];
      const fromCompanyLock = lk.includes(path) && getPath(companyPolicy, path) !== undefined;
      const fromDept = getPath(deptPolicy, path) !== undefined;
      out[path] = fromCompanyLock ? 'company' : fromDept ? 'department' : 'user';
    }
  };
  walk(policy, '');
  return out;
}

/**
 * @param {object} deps { store, assets, query }
 * @returns (req,res,url) => Promise<boolean>
 */
export function createAdminCompatApi({ store, assets, query }) {
  function json(res, status, body) {
    res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
    res.end(JSON.stringify(body));
  }
  async function readJson(req, limit = 256 * 1024) {
    const chunks = []; let n = 0;
    for await (const c of req) { n += c.length; if (n > limit) throw new Error('body too large'); chunks.push(c); }
    const s = Buffer.concat(chunks).toString('utf8');
    return s ? JSON.parse(s) : {};
  }

  return async function handle(req, res, url) {
    const path = url.pathname.replace(/\/+$/, '') || '/';
    if (!path.startsWith('/api/admin/policies')) return false;
    try {
      if (path === '/api/admin/policies' && req.method === 'GET') {
        const rows = await store.listPolicies({});
        const policies = rows
          .filter((r) => r.is_published)
          .map((r) => ({ ...CAMEL(r), policy: flatten(r.policy_json || {}) }));
        return json(res, 200, policies), true;
      }

      if (path === '/api/admin/policies/publish' && req.method === 'POST') {
        const b = await readJson(req);
        const scope = b.scopeType;
        const deptId = b.departmentId ?? null;
        const nested = unflatten(b.policy || {});
        const created = await store.createPolicy({
          scope, departmentId: scope === 'department' ? deptId : null,
          policy: nested, lockedFields: Array.isArray(b.lockedFields) ? b.lockedFields : [],
          publish: true, publishedBy: b.publishedBy ?? null,
        });
        const rows = await store.listPolicies({});
        const row = rows.find((r) => String(r.id) === String(created.id)) || rows[0];
        return json(res, 200, { ...CAMEL(row), policy: flatten(row?.policy_json || {}) }), true;
      }

      if (path === '/api/admin/policies/effective' && req.method === 'GET') {
        const departmentId = url.searchParams.get('departmentId') || null;
        // 部门级演示：取该部门首个账号解析（与管理端「预览该部门有效策略」的语义一致）
        let accountId = url.searchParams.get('accountId');
        if (!accountId && departmentId) {
          const a = await query('select id from accounts where department_id=$1 limit 1', [departmentId]);
          if (a.rows[0]) accountId = a.rows[0].id;
        }
        if (!accountId) {
          // 无账号时退回公司层
          const rows = await store.listPolicies({ scope: 'company' });
          const top = rows.find((r) => r.is_published) || rows[0];
          return json(res, 200, { version: top ? Number(top.version) : 0, policy: flatten(top?.policy_json || {}), lockedFields: top?.locked_fields || [], sources: sourcesFor(flatten(top?.policy_json || {}), top?.policy_json || {}, {}, top?.locked_fields || []) }), true;
        }
        const eff = await store.resolveEffective(accountId);
        const companyRows = await store.listPolicies({ scope: 'company' });
        const deptRows = departmentId ? await store.listPolicies({ scope: 'department', departmentId }) : [];
        const company = companyRows.find((r) => r.is_published)?.policy_json || {};
        const dept = deptRows.find((r) => r.is_published)?.policy_json || {};
        const flat = flatten(eff.policy);
        return json(res, 200, {
          version: eff.versions.company ?? eff.versions.department ?? 0,
          policy: flat,
          lockedFields: [...new Set([...(eff.lockedFields.company || []), ...(eff.lockedFields.department || [])])],
          sources: sourcesFor(flat, company, dept, [...(eff.lockedFields.company || []), ...(eff.lockedFields.department || [])]),
        }), true;
      }

      return json(res, 404, { error: 'not found' }), true;
    } catch (e) {
      return json(res, e.status || 400, { error: e.message }), true;
    }
  };
}

/** 嵌套对象 → 扁平点路径对象。 */
export function flatten(obj, prefix = '', out = {}) {
  for (const [k, v] of Object.entries(obj || {})) {
    const path = prefix ? prefix + '.' + k : k;
    if (v && typeof v === 'object' && !Array.isArray(v)) flatten(v, path, out);
    else out[path] = v;
  }
  return out;
}
