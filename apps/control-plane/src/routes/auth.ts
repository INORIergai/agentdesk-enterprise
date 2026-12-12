import type { FastifyInstance } from 'fastify';
import {
  loginSchema,
  oidcCallbackSchema,
  parseWith,
  passwordChangeSchema,
} from '../http/validation.js';
import { makeAuthGuard } from '../http/authGuard.js';
import { writeAudit } from '../db/audit.js';
import type { AppContext } from '../context.js';

export async function registerAuthRoutes(app: FastifyInstance, ctx: AppContext): Promise<void> {
  const auth = makeAuthGuard(ctx);

  app.post(
    '/api/auth/login',
    {
      config: {
        rateLimit: {
          max: ctx.config.loginRateLimitMax,
          timeWindow: ctx.config.loginRateLimitWindow,
        },
      },
    },
    async (request, reply) => {
      const body = parseWith(loginSchema, request.body);
      const ip = request.ip;
      try {
        const result = await ctx.auth.login(body.email, body.password);
        await writeAudit(ctx.pool, {
          actorId: result.user.id,
          actorName: result.user.name,
          action: 'auth.login',
          targetType: 'account',
          targetId: result.user.id,
          riskLevel: 'low',
          detail: { email: result.user.email },
          ipAddress: ip,
        });
        return reply.send(result);
      } catch (err) {
        await writeAudit(ctx.pool, {
          actorName: body.email,
          action: 'auth.login_failed',
          targetType: 'account',
          riskLevel: 'medium',
          detail: { email: body.email, reason: (err as Error).message },
          ipAddress: ip,
        }).catch(() => undefined);
        throw err;
      }
    },
  );

  /**
   * 用户自助改密：登录态 + 当前口令校验。
   * 统一初始密码（INITIAL_ACCOUNT_PASSWORD / SEED_ADMIN_PASSWORD）只用于建号与重置，
   * 用户拿它登录后应在此改成自己的口令。
   */
  app.post(
    '/api/auth/password',
    {
      preHandler: [auth],
      config: {
        rateLimit: {
          max: ctx.config.loginRateLimitMax,
          timeWindow: ctx.config.loginRateLimitWindow,
        },
      },
    },
    async (request, reply) => {
      const body = parseWith(passwordChangeSchema, request.body);
      const result = await ctx.auth.changePassword(
        request.user!.id,
        body.currentPassword,
        body.newPassword,
        request.ip,
      );
      await writeAudit(ctx.pool, {
        actorId: request.user!.id,
        actorName: request.user!.name,
        action: 'auth.password_change',
        targetType: 'account',
        targetId: request.user!.id,
        riskLevel: 'medium',
        detail: { self: true, source: 'admin_web' },
        ipAddress: request.ip,
      });
      return reply.send(result);
    },
  );

  app.get('/api/auth/me', { preHandler: [auth] }, async (request, reply) => {
    const user = await ctx.auth.me(request.user!.id);
    return reply.send(user);
  });

  app.get('/api/auth/oidc/config', async (_request, reply) => {
    return reply.send(await ctx.auth.oidcConfig());
  });

  app.post('/api/auth/oidc/callback', async (request, reply) => {
    const body = parseWith(oidcCallbackSchema, request.body);
    const result = await ctx.auth.oidcCallback(body);
    return reply.send(result);
  });
}
