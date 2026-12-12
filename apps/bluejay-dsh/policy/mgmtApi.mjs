/**
 * 管理 API（供 apps/admin-web 与实例/UI 下发使用）。
 *   /mgmt/*      需 Authorization: Bearer <adminToken>
 *   /api/me/*    用会话解析出的账号身份（若提供 resolveAccount）
 * preHandler 风格：返回 true 表示已处理。
 */
import { deepMerge } from './store.mjs';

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

export function createMgmtApi({ store, assets, adminToken, resolveAccount = null, pushPolicy = null }) {
  function authorize(req) {
    const h = String(req.headers.authorization || '');
    const m = /^Bearer\s+(.+)$/.exec(h);
    return adminToken && m && m[1] === adminToken;
  }

  return async function handle(req, res, url) {
    const path = url.pathname.replace(/\/+$/, '') || '/';
    const isMgmt = path.startsWith('/mgmt/');
    const isMe = path.startsWith('/api/me/');
    if (!isMgmt && !isMe) return false;

    try {
      if (isMgmt && !authorize(req)) return json(res, 401, { error: 'unauthorized' }), true;

      let accountId = null;
      if (isMe) {
        accountId = resolveAccount ? await resolveAccount(req) : null;
        if (!accountId) return json(res, 401, { error: 'no session' }), true;
      }

      // 策略
      if (isMgmt && path === '/mgmt/policies' && req.method === 'GET') {
        const rows = await store.listPolicies({ scope: url.searchParams.get('scope'), departmentId: url.searchParams.get('departmentId') });
        return json(res, 200, { policies: rows }), true;
      }
      if (isMgmt && path === '/mgmt/policies' && req.method === 'POST') {
        const b = await readJson(req);
        const r = await store.createPolicy({ scope: b.scope, departmentId: b.departmentId, policy: b.policy, lockedFields: b.lockedFields, publish: b.publish, publishedBy: b.publishedBy });
        return json(res, 201, r), true;
      }
      if (isMgmt && path === '/mgmt/policies/effective' && req.method === 'GET') {
        const r = await store.resolveEffective(url.searchParams.get('accountId'));
        return json(res, 200, r), true;
      }

      // 资产
      if (isMgmt && path === '/mgmt/assets' && req.method === 'GET') {
        const rows = await assets.listAssets({ departmentId: url.searchParams.get('departmentId'), activeOnly: url.searchParams.get('activeOnly') === 'true' });
        return json(res, 200, { assets: rows }), true;
      }
      if (isMgmt && path === '/mgmt/assets' && req.method === 'POST') {
        const b = await readJson(req);
        const r = await assets.createAsset(b);
        return json(res, 201, r), true;
      }
      const pub = /^\/mgmt\/assets\/([^/]+)\/publish$/.exec(path);
      if (isMgmt && pub && req.method === 'POST') {
        const r = await assets.publishAsset(pub[1]);
        return json(res, 200, r), true;
      }

      // 策略下发（管理端触发：把策略写入各用户实例）
      if (isMgmt && path === '/mgmt/push' && req.method === 'POST') {
        if (!pushPolicy) return json(res, 501, { error: 'push 未配置' }), true;
        const b = await readJson(req);
        const results = await pushPolicy(b);
        return json(res, 200, { pushed: results }), true;
      }

      // 下发（会话身份）
      if (path === '/api/me/policy' && req.method === 'GET') {
        const r = await store.resolveEffective(accountId);
        return json(res, 200, r), true;
      }
      if (path === '/api/me/assets' && req.method === 'GET') {
        const rows = await assets.visibleAssets(accountId);
        return json(res, 200, { assets: rows }), true;
      }

      return json(res, 404, { error: 'not found' }), true;
    } catch (e) {
      return json(res, e.status || 400, { error: e.message, code: e.code || null }), true;
    }
  };
}
