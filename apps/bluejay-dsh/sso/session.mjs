/**
 * 会话：HMAC-SHA256 签名的 HttpOnly cookie（无服务端状态即可验证，配可选服务端吊销集）。
 * 也用于 OIDC 流程中的临时 state/nonce/PKCE 票据（同样签名，短时效）。
 */
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

function sign(data, secret) {
  return createHmac('sha256', secret).update(data).digest('base64url');
}

export function seal(payload, secret, ttlSec) {
  const body = { ...payload, iat: Math.floor(Date.now() / 1000) };
  if (ttlSec) body.exp = body.iat + ttlSec;
  const data = Buffer.from(JSON.stringify(body)).toString('base64url');
  return data + '.' + sign(data, secret);
}

export function open(token, secret) {
  if (typeof token !== 'string' || !token.includes('.')) return null;
  const [data, mac] = token.split('.');
  if (!data || !mac) return null;
  const expect = sign(data, secret);
  const a = Buffer.from(mac), b = Buffer.from(expect);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  let body;
  try { body = JSON.parse(Buffer.from(data, 'base64url').toString('utf8')); } catch { return null; }
  if (typeof body.exp === 'number' && body.exp < Math.floor(Date.now() / 1000)) return null;
  return body;
}

export function parseCookies(header) {
  const out = {};
  for (const part of String(header || '').split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    const k = part.slice(0, i).trim();
    if (!k) continue;
    out[k] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

export function cookie(name, value, { maxAge, path = '/', httpOnly = true, sameSite = 'Lax', secure = false } = {}) {
  const parts = [name + '=' + encodeURIComponent(value), 'Path=' + path, 'SameSite=' + sameSite];
  if (httpOnly) parts.push('HttpOnly');
  if (secure) parts.push('Secure');
  if (maxAge !== undefined) parts.push('Max-Age=' + maxAge);
  return parts.join('; ');
}

export function randomId(bytes = 16) { return randomBytes(bytes).toString('base64url'); }
