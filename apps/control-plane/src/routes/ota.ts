import { createReadStream, statSync } from 'node:fs';
import type { FastifyInstance } from 'fastify';
import type { AppContext } from '../context.js';

export async function registerOtaRoutes(app: FastifyInstance, ctx: AppContext): Promise<void> {
  // Public electron-updater generic provider endpoint. No auth: installer
  // downloads are intranet-only and latest.yml is filtered by device rollout.
  app.get('/api/ota/:file', async (request, reply) => {
    const { file } = request.params as { file: string };
    const q = request.query as { deviceId?: string; departmentId?: string; channel?: string };
    if (file === 'latest.yml') {
      const release = await ctx.ota.latestForDevice({
        deviceId: q.deviceId,
        departmentId: q.departmentId ?? null,
        channel: q.channel === 'beta' ? 'beta' : 'stable',
      });
      if (!release) {
        return reply.status(204).send();
      }
      reply.header('cache-control', 'no-cache, no-store, must-revalidate');
      reply.type('text/yaml; charset=utf-8');
      return reply.send(ctx.ota.renderLatestYml(release));
    }
    const resolved = await ctx.ota.resolveFile(file);
    const stat = statSync(resolved.absolutePath);
    reply.header('content-type', resolved.contentType);
    reply.header('content-length', String(stat.size));
    reply.header('content-disposition', `attachment; filename="${resolved.filename}"`);
    return reply.send(createReadStream(resolved.absolutePath));
  });
}
