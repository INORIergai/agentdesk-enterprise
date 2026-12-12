/**
 * OIDC 依赖方（Relying Party）：discovery / 授权码+PKCE / id_token 真实校验。
 * 校验项：JWKS 的 RS256 签名、iss、aud（含 azp）、exp/iat/nbf、nonce。
 * 用 Node 内置 crypto 验签，不引第三方库。
 */
import { createHash, createPublicKey, randomBytes, verify as verifySig } from 'node:crypto';

const b64u = (s) => Buffer.from(s, 'base64url');
const b64uJson = (s) => JSON.parse(b64u(s).toString('utf8'));

export function pkcePair() {
  const verifier = randomBytes(32).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  return { verifier, challenge, method: 'S256' };
}

export function newState() { return randomBytes(24).toString('base64url'); }
export function newNonce() { return randomBytes(24).toString('base64url'); }

/** 拉取并缓存 OIDC discovery 文档。 */
export async function discover(issuer, { fetchImpl = fetch, timeoutMs = 8000 } = {}) {
  const url = issuer.replace(/\/$/, '') + '/.well-known/openid-configuration';
  const res = await fetchImpl(url, { signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok) throw new Error('OIDC discovery 失败: HTTP ' + res.status);
  const doc = await res.json();
  for (const k of ['authorization_endpoint', 'token_endpoint', 'jwks_uri', 'issuer']) {
    if (!doc[k]) throw new Error('OIDC discovery 缺字段: ' + k);
  }
  return doc;
}

/** 拉取 JWKS 并按 kid 找公钥。 */
export async function fetchJwks(jwksUri, { fetchImpl = fetch, timeoutMs = 8000 } = {}) {
  const res = await fetchImpl(jwksUri, { signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok) throw new Error('JWKS 拉取失败: HTTP ' + res.status);
  const doc = await res.json();
  return Array.isArray(doc.keys) ? doc.keys : [];
}

const jwkCache = new Map();
async function keyFor(kid, jwksUri, fetchImpl) {
  const cacheKey = jwksUri + '#' + (kid || '');
  if (jwkCache.has(cacheKey)) return jwkCache.get(cacheKey);
  let keys;
  try { keys = await fetchJwks(jwksUri, { fetchImpl }); }
  catch (e) { throw new Error('JWKS 获取失败(' + jwksUri + '): ' + (e.cause?.message || e.message)); }
  const jwk = kid ? keys.find((k) => k.kid === kid) : keys[0];
  if (!jwk) throw new Error('JWKS 中找不到 kid=' + kid);
  if (jwk.kty !== 'RSA') throw new Error('仅支持 RSA 签名密钥，收到 kty=' + jwk.kty);
  const key = createPublicKey({ key: jwk, format: 'jwk' });
  jwkCache.set(cacheKey, key);
  return key;
}

/**
 * 校验 id_token。
 * @returns {{ payload: any, header: any }}
 */
export async function verifyIdToken(token, { issuer, audience, nonce, jwksUri, fetchImpl = fetch, clockToleranceSec = 60, now = () => Date.now() }) {
  const parts = String(token).split('.');
  if (parts.length !== 3) throw new Error('id_token 不是合法 JWT');
  const [h, p, s] = parts;
  let header, payload;
  try { header = b64uJson(h); payload = b64uJson(p); } catch { throw new Error('id_token 编解码失败'); }

  if (header.alg !== 'RS256') throw new Error('不支持的签名算法: ' + header.alg);
  if (header.typ && header.typ !== 'JWT') throw new Error('意外的 typ: ' + header.typ);

  const key = await keyFor(header.kid, jwksUri, fetchImpl);
  const ok = verifySig('RSA-SHA256', Buffer.from(h + '.' + p), key, b64u(s));
  if (!ok) throw new Error('id_token 签名校验失败');

  const t = Math.floor(now() / 1000);
  let skew = 0;
  // iss 必须精确等于配置的 issuer
  if (issuer && payload.iss !== issuer) throw new Error('issuer 不匹配: ' + payload.iss);
  // aud 必须包含本客户端
  const aud = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
  if (audience && !aud.includes(audience)) throw new Error('audience 不匹配');
  // 多 aud 时 azp 必须是本客户端
  if (audience && aud.length > 1 && payload.azp && payload.azp !== audience) throw new Error('azp 不匹配');
  if (typeof payload.exp !== 'number') throw new Error('id_token 缺 exp');
  skew = clockToleranceSec;
  if (t - skew >= payload.exp) throw new Error('id_token 已过期');
  if (typeof payload.iat === 'number' && payload.iat - skew > t) throw new Error('id_token iat 在未来');
  if (typeof payload.nbf === 'number' && payload.nbf - skew > t) throw new Error('id_token 尚未生效');
  if (nonce !== undefined && payload.nonce !== nonce) throw new Error('nonce 不匹配（可能为重放）');
  return { payload, header };
}

/** 用授权码换取 token 集。 */
export async function exchangeCode({ tokenEndpoint, code, redirectUri, clientId, clientSecret, codeVerifier, fetchImpl = fetch, timeoutMs = 10000 }) {
  const body = new URLSearchParams({
    grant_type: 'authorization_code', code, redirect_uri: redirectUri, client_id: clientId, code_verifier: codeVerifier,
  });
  const headers = { 'content-type': 'application/x-www-form-urlencoded' };
  if (clientSecret) {
    headers.authorization = 'Basic ' + Buffer.from(clientId + ':' + clientSecret).toString('base64');
  }
  let res, json;
  try {
    res = await fetchImpl(tokenEndpoint, { method: 'POST', headers, body, signal: AbortSignal.timeout(timeoutMs) });
  } catch (e) { throw new Error('token 端点请求失败(' + tokenEndpoint + '): ' + (e.cause?.code || e.cause?.message || e.message)); }
  json = await res.json().catch(() => ({}));
  if (!res.ok || !json.id_token) throw new Error('token 交换失败: HTTP ' + res.status + ' ' + (json.error || ''));
  return json;
}

/** 组授权 URL。 */
export function buildAuthorizeUrl({ authorizationEndpoint, clientId, redirectUri, scope, state, nonce, codeChallenge, extra = {} }) {
  const u = new URL(authorizationEndpoint);
  const p = new URLSearchParams({
    response_type: 'code', client_id: clientId, redirect_uri: redirectUri,
    scope: scope || 'openid profile email', state, nonce,
    code_challenge: codeChallenge, code_challenge_method: 'S256',
  });
  for (const [k, v] of Object.entries(extra)) if (v !== undefined && v !== null) p.set(k, String(v));
  u.search = p.toString();
  return u.toString();
}
