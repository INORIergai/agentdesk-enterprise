import type { FastifyInstance } from 'fastify';
import { loginSchema, oidcCallbackSchema, parseWith } from '../http/validation.js';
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
