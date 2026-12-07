import { createHmac, timingSafeEqual } from 'node:crypto';
import type { Role } from '@agentdesk/shared-types';

export interface JwtPayload {
  sub: string;
  email: string;
  name: string;
  role: Role;
  departmentId: string;
  iat: number;
  exp: number;
}

function b64urlJson(value: unknown): string {
  return Buffer.from(JSON.stringify(value)).toString('base64url');
}

function signature(input: string, secret: string): string {
  return createHmac('sha256', secret).update(input).digest('base64url');
}

export function signJwt(
  payload: Omit<JwtPayload, 'iat' | 'exp'>,
  secret: string,
  ttlSeconds: number,
  now = Date.now(),
): string {
  const iat = Math.floor(now / 1000);
  const body: JwtPayload = { ...payload, iat, exp: iat + ttlSeconds };
  const head = b64urlJson({ alg: 'HS256', typ: 'JWT' });
  const data = `${head}.${b64urlJson(body)}`;
  return `${data}.${signature(data, secret)}`;
}

export function verifyJwt(token: string, secret: string, now = Date.now()): JwtPayload {
  const parts = token.split('.');
  if (parts.length !== 3) throw new Error('malformed token');
  const [head, body, sig] = parts as [string, string, string];
  const expected = signature(`${head}.${body}`, secret);
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) throw new Error('bad signature');
  let header: { alg?: string; typ?: string };
  let payload: JwtPayload;
  try {
    header = JSON.parse(Buffer.from(head, 'base64url').toString('utf8'));
    payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
  } catch {
    throw new Error('malformed token');
  }
  if (header.alg !== 'HS256' || header.typ !== 'JWT') throw new Error('unsupported token');
  if (typeof payload.exp !== 'number' || payload.exp * 1000 <= now) throw new Error('expired');
  if (typeof payload.sub !== 'string' || typeof payload.departmentId !== 'string') {
    throw new Error('invalid payload');
  }
  return payload;
}

export const ROLE_RANK: Record<Role, number> = {
  employee: 1,
  dept_admin: 2,
  platform_admin: 3,
};

export function hasRole(role: Role, minimum: Role): boolean {
  return ROLE_RANK[role] >= ROLE_RANK[minimum];
}
