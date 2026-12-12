/**
 * 企业 SSO 认证入口（网关层）。
 *
 *   浏览器 ──► 网关 :entry
 *     ├─ /login                 登录页（本地口令）或 302 到 IdP（OIDC）
 *     ├─ /auth/oidc/start       OIDC 授权码 + PKCE 起点（签名票据保存 state/nonce/verifier）
 *     ├─ /auth/oidc/callback    接收 code → 换票 → 校验 id_token → 建会话
 *     ├─ /auth/local/login      POST 本地口令 → 建会话
 *     ├─ /auth/logout           清 cookie
 *     └─ 其余路径               需会话 → 按会话里的用户路由到其专属 DSH 实例（HTTP + WS）
 *
 * 安全要点：会话为 HMAC 签名 HttpOnly cookie；OIDC 全程校验 RS256 签名/iss/aud/exp/nonce；
 * 本地口令 scrypt + 失败锁定；登录结果写审计（可选）。
 */
import { createGateway } from '../src/proxy.mjs';
import { buildAuthorizeUrl, discover, exchangeCode, newNonce, newState, pkcePair, verifyIdToken } from './oidc.mjs';
import { cookie, open, parseCookies, seal } from './session.mjs';
import { createLocalProvider, hashPassword, verifyPassword } from './local.mjs';

const LOGIN_PATH = '/login';

function html(res, status, body, extraHeaders = {}) {
  res.writeHead(status, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', ...extraHeaders });
  res.end(body);
}

function loginPage({ error, mode, brand = 'Bluejay' }) {
  const err = error ? '<p class="err">' + escapeHtml(error) + '</p>' : '';
  const form = mode === 'oidc'
    ? '<p>该部署使用企业单点登录。</p><p><a class="btn" href="/auth/oidc/start">使用企业账号登录</a></p>'
    : '<form method="POST" action="/auth/local/login">' +
      '<label>邮箱<input name="email" type="email" required autocomplete="username"></label>' +
      '<label>密码<input name="password" type="password" required autocomplete="current-password"></label>' +
      '<button class="btn" type="submit">登录</button></form>' +
      '<p class="hint-note">首次登录后请到 <a href="/auth/local/password">修改密码</a> 换成自己的口令。</p>';
  return '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width,initial-scale=1"><title>' + brand + ' · 登录</title>' +
    '<style>:root{color-scheme:dark}body{margin:0;min-height:100vh;display:grid;place-items:center;background:#0d1117;color:#e6edf3;font:15px/1.6 system-ui,"Microsoft YaHei",sans-serif}' +
    '.card{width:min(380px,88vw);padding:32px;border:1px solid #21262d;border-radius:14px;background:#161b22;box-shadow:0 12px 40px rgba(0,0,0,.5)}' +
    'h1{margin:0 0 4px;font-size:22px;letter-spacing:-.01em}.sub{margin:0 0 24px;color:#8b949e;font-size:13px}' +
    'label{display:block;margin-bottom:14px;font-size:13px;color:#8b949e}input{display:block;width:100%;margin-top:6px;padding:10px 12px;border:1px solid #30363d;border-radius:8px;background:#0d1117;color:#e6edf3;font:inherit;box-sizing:border-box}' +
    'input:focus{outline:none;border-color:#1e5bd6;box-shadow:0 0 0 3px rgba(30,91,214,.25)}' +
    '.btn{display:block;width:100%;margin-top:18px;padding:11px;border:0;border-radius:8px;background:#1e5bd6;color:#fff;font:inherit;font-weight:600;cursor:pointer;text-align:center;text-decoration:none;box-sizing:border-box}.btn:hover{background:#2a6be8}' +
    '.err{margin:0 0 16px;padding:10px 12px;border-radius:8px;background:rgba(248,81,73,.12);color:#ff7b72;font-size:13px}' +
    '.hint-note{margin:16px 0 0;text-align:center;font-size:12px;color:#8b949e}.hint-note a{color:#58a6ff;text-decoration:none}</style>' +
    '</head><body><main class="card"><h1>' + brand + '</h1><p class="sub">企业智能工作台</p>' + err + form + '</main></body></html>';
}

/** 自助改密页（仅本地口令模式）：登录后把统一初始密码换成自己的口令。 */
function passwordPage({ brand = 'Bluejay', email = '', error, done }) {
  const style =
    '<style>:root{color-scheme:dark}body{margin:0;min-height:100vh;display:grid;place-items:center;background:#0d1117;color:#e6edf3;font:15px/1.6 system-ui,"Microsoft YaHei",sans-serif}' +
    '.card{width:min(420px,90vw);padding:32px;border:1px solid #21262d;border-radius:14px;background:#161b22;box-shadow:0 12px 40px rgba(0,0,0,.5)}' +
    'h1{margin:0 0 4px;font-size:22px;letter-spacing:-.01em}.sub{margin:0 0 20px;color:#8b949e;font-size:13px}' +
    'label{display:block;margin-bottom:14px;font-size:13px;color:#8b949e}input{display:block;width:100%;margin-top:6px;padding:10px 12px;border:1px solid #30363d;border-radius:8px;background:#0d1117;color:#e6edf3;font:inherit;box-sizing:border-box}' +
    'input:focus{outline:none;border-color:#1e5bd6;box-shadow:0 0 0 3px rgba(30,91,214,.25)}' +
    '.btn{display:block;width:100%;margin-top:18px;padding:11px;border:0;border-radius:8px;background:#1e5bd6;color:#fff;font:inherit;font-weight:600;cursor:pointer;text-align:center;text-decoration:none;box-sizing:border-box}.btn:hover{background:#2a6be8}' +
    '.err{margin:0 0 16px;padding:10px 12px;border-radius:8px;background:rgba(248,81,73,.12);color:#ff7b72;font-size:13px}' +
    '.ok{margin:0 0 16px;padding:10px 12px;border-radius:8px;background:rgba(63,185,80,.12);color:#3fb950;font-size:13px}' +
    '.back{display:block;margin-top:14px;text-align:center;font-size:13px;color:#8b949e;text-decoration:none}</style>';
  const head = '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>' + brand + ' · 修改密码</title>' + style + '</head><body><main class="card">';
  const body = done
    ? '<h1>' + brand + '</h1><p class="sub">修改密码</p><p class="ok">密码已更新，下次登录请使用新口令。</p><a class="back" href="/">返回工作台</a>'
    : '<h1>' + brand + '</h1><p class="sub">当前账号：' + escapeHtml(email) + '</p>' +
      (error ? '<p class="err">' + escapeHtml(error) + '</p>' : '') +
      '<form method="POST" action="/auth/local/password">' +
      '<label>当前密码<input name="current" type="password" required autocomplete="current-password"></label>' +
      '<label>新密码<input name="password" type="password" required minlength="8" autocomplete="new-password"></label>' +
      '<label>确认新密码<input name="confirm" type="password" required minlength="8" autocomplete="new-password"></label>' +
      '<button class="btn" type="submit">保存新密码</button></form>' +
      '<a class="back" href="/">返回工作台</a>';
  return head + body + '</main></body></html>';
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

async function readBody(req, limit = 64 * 1024) {
  const chunks = []; let size = 0;
  for await (const c of req) { size += c.length; if (size > limit) throw new Error('body too large'); chunks.push(c); }
  return Buffer.concat(chunks).toString('utf8');
}

/**
 * @param {object} opts
 * @param {'oidc'|'local'} opts.mode
 * @param {string} opts.secret                会话/票据 HMAC 密钥
 * @param {(sub:string)=>{port:number,host?:string}|undefined} opts.resolveInstance  会话用户 → 实例
 * @param {object} [opts.oidc]                 { issuer, clientId, clientSecret, redirectUri, scope, fetchImpl, verify? }
 * @param {object} [opts.local]                { query }  → 建本地口令提供者
 * @param {object} [opts.onAudit]              (event) => void
 * @param {string} [opts.brand]
 */
export function createSsoGateway(opts) {
  const { mode, secret, resolveInstance, brand = 'Bluejay', onAudit } = opts;
  if (!secret) throw new Error('createSsoGateway 需要 secret');
  const sessionTtl = opts.sessionTtlSec ?? 8 * 3600;
  const secureCookie = !!opts.secureCookie;
  const SESSION = 'bluejay_sid';
  const TICKET = 'bluejay_oidc';
  const local = mode === 'local' ? createLocalProvider({ query: opts.local.query }) : null;
  // 自助改密复用同一账号表连接（scrypt 哈希口径与控制面一致）。
  const accountQuery = mode === 'local' ? opts.local?.query ?? null : null;

  const gateway = createGateway({
    routes: new Map(),
    mode: opts.routing || 'path',
    baseDomain: opts.baseDomain,
    preHandler: opts.preHandler,
    resolveRoute: (req) => {
      const sid = open(parseCookies(req.headers.cookie)[SESSION], secret);
      if (!sid || !sid.sub) return { kind: 'redirect', to: LOGIN_PATH + '?next=' + encodeURIComponent(modpath(req.url)) };
      const inst = resolveInstance(sid.sub, sid);
      if (!inst) return { kind: 'error', status: 403, message: '该账号未分配实例' };
      const path = modpath(req.url);
      const launch = req.method === 'GET' && path === opts.workspaceEntry && !req.headers.upgrade;
      return { kind: 'node', user: sid.sub, ...inst, path: launch && inst.launchPath ? inst.launchPath : path };
    },
  });

  async function issueSession(res, principal, req) {
    const token = seal({ sub: principal.homeKey, email: principal.email, name: principal.name, role: principal.role, dept: principal.departmentId }, secret, sessionTtl);
    res.setHeader('set-cookie', cookie(SESSION, token, { maxAge: sessionTtl, secure: secureCookie, sameSite: 'Lax' }));
    onAudit?.({ at: new Date().toISOString(), event: 'login.success', sub: principal.homeKey, email: principal.email, mode, ip: req.socket?.remoteAddress ?? null });
  }

  gateway.server.prependListener('request', () => {});
  // 用前置处理拦截认证路径：通过包装 request 监听器实现
  const inner = gateway.server.listeners('request').slice();
  gateway.server.removeAllListeners('request');
  gateway.server.on('request', async (req, res) => {
    const url = new URL(req.url, 'http://gw');
    const path = url.pathname.replace(/\/+$/, '') || '/';
    try {
      if (path === LOGIN_PATH) {
        if (req.method !== 'GET') return html(res, 405, 'Method Not Allowed');
        return html(res, 200, loginPage({ mode, error: url.searchParams.get('error'), brand }));
      }
      if (path === '/auth/local/login') {
        if (mode !== 'local') return html(res, 404, 'Not Found');
        if (req.method !== 'POST') return html(res, 405, 'Method Not Allowed');
        const form = new URLSearchParams(await readBody(req));
        const email = String(form.get('email') || '').trim();
        const password = String(form.get('password') || '');
        try {
          const principal = await local.authenticate({ email, password });
          await issueSession(res, principal, req);
          const next = opts.workspaceEntry || safeNext(url.searchParams.get('next'));
          res.writeHead(303, { location: next, 'cache-control': 'no-store' });
          return res.end();
        } catch (e) {
          onAudit?.({ at: new Date().toISOString(), event: 'login.failed', email, code: e.code || 'ERROR', ip: req.socket?.remoteAddress ?? null });
          return html(res, e.status || 401, loginPage({ mode, error: e.message, brand }));
        }
      }
      if (path === '/auth/local/password') {
        if (mode !== 'local') return html(res, 404, 'Not Found');
        const sid = open(parseCookies(req.headers.cookie)[SESSION], secret);
        if (!sid || !sid.sub) {
          res.writeHead(303, { location: LOGIN_PATH + '?next=' + encodeURIComponent('/auth/local/password'), 'cache-control': 'no-store' });
          return res.end();
        }
        if (req.method === 'GET') return html(res, 200, passwordPage({ brand, email: sid.email }));
        if (req.method !== 'POST') return html(res, 405, 'Method Not Allowed');
        const form = new URLSearchParams(await readBody(req));
        const currentPassword = String(form.get('current') || '');
        const newPassword = String(form.get('password') || '');
        const confirm = String(form.get('confirm') || '');
        try {
          if (!accountQuery) throw Object.assign(new Error('当前部署未启用本地口令改密'), { status: 404 });
          if (newPassword.length < 8) throw Object.assign(new Error('新密码至少 8 位'), { status: 400 });
          if (newPassword !== confirm) throw Object.assign(new Error('两次输入的新密码不一致'), { status: 400 });
          if (newPassword === currentPassword) throw Object.assign(new Error('新密码不能与当前密码相同'), { status: 400 });
          const row = (await accountQuery(
            'select id, password_hash, status from accounts where lower(email)=lower($1) limit 1',
            [sid.email],
          )).rows[0];
          if (!row || row.status !== 'active') throw Object.assign(new Error('账号不存在或已禁用'), { status: 403 });
          if (!verifyPassword(currentPassword, row.password_hash)) throw Object.assign(new Error('当前密码不正确'), { status: 400 });
          await accountQuery('update accounts set password_hash=$1 where id=$2', [hashPassword(newPassword), row.id]);
          onAudit?.({ at: new Date().toISOString(), event: 'password.change', email: sid.email, ip: req.socket?.remoteAddress ?? null });
          return html(res, 200, passwordPage({ brand, email: sid.email, done: true }));
        } catch (e) {
          onAudit?.({ at: new Date().toISOString(), event: 'password.change_failed', email: sid.email, code: e.code || 'ERROR', detail: e.message, ip: req.socket?.remoteAddress ?? null });
          return html(res, e.status || 400, passwordPage({ brand, email: sid.email, error: e.message }));
        }
      }
      if (path === '/auth/oidc/start') {
        if (mode !== 'oidc') return html(res, 404, 'Not Found');
        const o = await oidcConfig();
        const { verifier, challenge } = pkcePair();
        const state = newState(), nonce = newNonce();
        const next = safeNext(url.searchParams.get('next'));
        const ticket = seal({ state, nonce, verifier, next }, secret, 600);
        res.setHeader('set-cookie', cookie(TICKET, ticket, { maxAge: 600, secure: secureCookie, sameSite: 'Lax' }));
        const target = buildAuthorizeUrl({
          authorizationEndpoint: o.doc.authorization_endpoint, clientId: o.clientId,
          redirectUri: o.redirectUri, scope: o.scope, state, nonce, codeChallenge: challenge,
        });
        res.writeHead(303, { location: target, 'cache-control': 'no-store' });
        return res.end();
      }
      if (path === '/auth/oidc/callback') {
        if (mode !== 'oidc') return html(res, 404, 'Not Found');
        const ticket = open(parseCookies(req.headers.cookie)[TICKET], secret);
        if (!ticket) return html(res, 400, loginPage({ mode, error: '登录票据已失效，请重新登录', brand }));
        const state = url.searchParams.get('state');
        const code = url.searchParams.get('code');
        const oidcError = url.searchParams.get('error');
        if (oidcError) return html(res, 401, loginPage({ mode, error: 'IdP 返回错误：' + oidcError, brand }));
        if (!state || state !== ticket.state) return html(res, 400, loginPage({ mode, error: 'state 校验失败', brand }));
        if (!code) return html(res, 400, loginPage({ mode, error: '缺少授权码', brand }));
        const o = await oidcConfig();
        try {
          const tokens = await exchangeCode({ tokenEndpoint: o.doc.token_endpoint, code, redirectUri: o.redirectUri, clientId: o.clientId, clientSecret: o.clientSecret, codeVerifier: ticket.verifier });
          const { payload } = await (o.verify || verifyIdToken)(tokens.id_token, {
            issuer: o.doc.issuer, audience: o.clientId, nonce: ticket.nonce, jwksUri: o.doc.jwks_uri,
          });
          const principal = toOidcPrincipal(payload);
          await issueSession(res, principal, req);
          res.writeHead(303, { location: opts.workspaceEntry || ticket.next || '/', 'cache-control': 'no-store' });
          return res.end();
        } catch (e) {
          onAudit?.({ at: new Date().toISOString(), event: 'login.failed', mode: 'oidc', code: 'OIDC_VERIFY_FAILED', detail: e.message, ip: req.socket?.remoteAddress ?? null });
          return html(res, 401, loginPage({ mode, error: e.message, brand }));
        }
      }
      if (path === '/auth/logout') {
        res.setHeader('set-cookie', [
          cookie(SESSION, '', { maxAge: 0, secure: secureCookie }),
          cookie(TICKET, '', { maxAge: 0, secure: secureCookie }),
        ]);
        res.writeHead(303, { location: LOGIN_PATH, 'cache-control': 'no-store' });
        return res.end();
      }
      // 其余请求：交给网关（会话校验 + 路由）
      for (const fn of inner) fn(req, res);
    } catch (e) {
      if (!res.headersSent) html(res, 500, loginPage({ mode, error: '网关内部错误：' + e.message, brand }));
      else try { res.end(); } catch {}
    }
  });

  let cachedOidc = null;
  async function oidcConfig() {
    const o = opts.oidc;
    if (!o) throw new Error('OIDC 未配置');
    if (!cachedOidc) {
      const doc = await discover(o.issuer, { fetchImpl: o.fetchImpl });
      cachedOidc = { doc, clientId: o.clientId, clientSecret: o.clientSecret, redirectUri: o.redirectUri, scope: o.scope, verify: o.verify };
    }
    return cachedOidc;
  }

  return gateway;
}

function modpath(url) {
  const u = String(url || '/');
  return u.startsWith('/') ? u : '/' + u;
}

function safeNext(next) {
  if (!next) return '/';
  const s = String(next);
  return s.startsWith('/') && !s.startsWith('//') ? s : '/';
}

function toOidcPrincipal(payload) {
  const sub = String(payload.sub || '');
  const email = String(payload.email || payload.preferred_username || '');
  const name = String(payload.name || email || sub);
  const homeKey = sub || email;
  return { sub: homeKey, homeKey, email, name, role: payload.role ?? null, departmentId: payload.department ?? null };
}
