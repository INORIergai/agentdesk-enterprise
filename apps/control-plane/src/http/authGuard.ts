import type { FastifyReply, FastifyRequest, preHandlerHookHandler } from 'fastify';
import type { Role } from '@agentdesk/shared-types';
import { forbidden, unauthorized } from '../lib/errors.js';
import { hasRole } from '../lib/jwt.js';
import type { AppContext } from '../context.js';

export function makeAuthGuard(ctx: AppContext): preHandlerHookHandler {
  return async function authGuard(request: FastifyRequest, _reply: FastifyReply) {
    const header = request.headers.authorization;
    if (!header || !header.toLowerCase().startsWith('bearer ')) {
      throw unauthorized('缺少 Authorization: Bearer <accessToken>');
    }
    const token = header.slice(7).trim();
    request.user = await ctx.auth.authenticate(token);
  };
}

export function requireRole(minimum: Role): preHandlerHookHandler {
  return async function roleGuard(request: FastifyRequest, _reply: FastifyReply) {
    if (!request.user) throw unauthorized();
    if (!hasRole(request.user.role, minimum)) {
      throw forbidden(`需要 ${minimum} 及以上角色`);
    }
  };
}

export function clientIp(request: FastifyRequest): string {
  return request.ip;
}
