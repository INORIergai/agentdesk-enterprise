import Fastify, { type FastifyInstance } from 'fastify';
import cors from '@fastify/cors';
import multipart from '@fastify/multipart';
import rateLimit from '@fastify/rate-limit';
import type { AppConfig } from './config.js';
import { loadConfig } from './config.js';
import { createPool, type DbPool } from './db/pool.js';
import { ensureSchema } from './db/schema.js';
import { seedDemoData } from './db/seed.js';
import { AppError } from './lib/errors.js';
import { AuthService } from './services/authService.js';
import { PolicyService } from './services/policyService.js';
import { NoticeService } from './services/noticeService.js';
import { BugService } from './services/bugService.js';
import { AssetService } from './services/assetService.js';
import { OtaService } from './services/otaService.js';
import { TaskEngine } from './services/taskEngine.js';
import { AgentRuntimeService } from './services/agentRuntimeService.js';
import { SubagentService } from './services/subagentService.js';
import { StatsService } from './services/statsService.js';
import { EvalService } from './services/evalService.js';
import { SettingsService } from './services/settingsService.js';
import { PluginService } from './services/pluginService.js';
import { WsGateway } from './services/wsGateway.js';
import { registerAuthRoutes } from './routes/auth.js';
import { registerAdminRoutes } from './routes/admin.js';
import { registerClientRoutes } from './routes/client.js';
import { isOriginAllowed } from './lib/cors.js';
import { registerOtaRoutes } from './routes/ota.js';
import type { AppContext } from './context.js';

function redactUrl(url: string): string {
  return url.replace(/([?&](?:token|access_token|password|secret)=)[^&]+/gi, '$1[REDACTED]');
}

function buildLogger(config: AppConfig) {
  if (config.logLevel === 'silent' || config.nodeEnv === 'test') return false;
  return {
    level: config.logLevel,
    redact: {
      paths: [
        'req.headers.authorization',
        'req.headers.cookie',
        'res.headers["set-cookie"]',
        'password',
        '*.password',
        '*.token',
        '*.accessToken',
        '*.mandateSignature',
        '*.secret',
      ],
      censor: '[REDACTED]',
    },
    serializers: {
      req(req: { method: string; url: string; ip?: string }) {
        return { method: req.method, url: redactUrl(req.url), remoteAddress: req.ip };
      },
      res(res: { statusCode: number }) {
        return { statusCode: res.statusCode };
      },
    },
  };
}

export interface BuildAppOptions {
  config?: AppConfig;
  pool?: DbPool;
}

export async function buildApp(options: BuildAppOptions = {}): Promise<FastifyInstance> {
  const config = options.config ?? loadConfig();
  const app = Fastify({
    logger: buildLogger(config),
    bodyLimit: config.bodyLimitBytes,
    trustProxy: true,
    disableRequestLogging: false,
  });

  const pool = options.pool ?? createPool(config);
  const ownsPool = !options.pool;

  try {
    await ensureSchema(pool, config);
  } catch (err) {
    app.log.error({ error: (err as Error).message }, 'database schema bootstrap failed');
    if (ownsPool) await pool.end();
    throw err;
  }
  const seed = await seedDemoData(pool, config, { info: (o, m) => app.log.info(o, m) });
  if (seed.generatedPassword) {
    app.log.warn(
      { event: 'seed_password_generated' },
      'SEED_ADMIN_PASSWORD was not set. Generated one-time initial password; change it after first login.',
    );
  }

  app.decorateRequest('user', null);

  await app.register(cors, {
    origin(origin, cb) {
      // 放行策略集中在 lib/cors.ts：SSE 直写响应头时复用同一份判定。
      cb(null, isOriginAllowed(origin, config));
    },
    credentials: false,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  });

  await app.register(rateLimit, { global: false });

  await app.register(multipart, {
    limits: {
      fileSize: 512 * 1024 * 1024,
      files: 4,
      fields: 16,
      parts: 24,
    },
  });

  const auth = new AuthService(pool, config);
  const settings = new SettingsService(pool, config);
  // 模型网关以 app_settings 为唯一事实源，叠加到有效策略后再下发给客户端。
  const policies = new PolicyService(pool, () => settings.resolveLlm());
  const notices = new NoticeService(pool);
  const bugs = new BugService(pool);
  const assets = new AssetService(pool, config);
  const ota = new OtaService(pool, config);
  const tasks = new TaskEngine(pool, config, policies, app.log);
  const agentRuntime = new AgentRuntimeService(pool);
  tasks.setAgentRuntime(agentRuntime);
  tasks.setSubagentService(new SubagentService(pool));
  // 自愈：上一进程遗留的 RUNNING/CREATED 任务没有执行者，统一收口，避免前端永远「执行中」。
  void tasks.recoverInterruptedTasks().then((n) => {
    if (n > 0) app.log.warn({ count: n }, 'recovered interrupted tasks as FAILED');
  }).catch(() => undefined);
  const stats = new StatsService(pool, config);
  const evals = new EvalService(pool);
  const plugins = new PluginService(pool);
  tasks.setSettings(settings);
  const ws = new WsGateway(config, pool, auth, policies, app.log);

  tasks.setHooks({
    callLocalTool: (accountId, taskId, tool, args, signature, scope, timeout) =>
      ws.callLocalTool(accountId, taskId, tool, args, signature, scope, timeout),
    approvalDecided: (accountId, approval) => ws.sendApprovalDecided(accountId, approval),
    approvalNew: (_approverId, approvalId) => ws.notifyApprovalNew(approvalId),
  });
  bugs.setNewBugHook((group) => ws.notifyBugNew(group.fingerprint, group.severity));
  ws.setNoticeLoader((accountId, departmentId) => notices.pendingFor(accountId, departmentId));
  ws.attach(app.server);

  const ctx: AppContext = {
    config,
    pool,
    log: app.log,
    auth,
    policies,
    notices,
    bugs,
    assets,
    ota,
    tasks,
    agentRuntime,
    stats,
    evals,
    settings,
    plugins,
    ws,
  };

  app.setErrorHandler((err, request, reply) => {
    if (err instanceof AppError) {
      return reply.status(err.statusCode).send({
        error: { code: err.code, message: err.message, details: err.details },
      });
    }
    const statusCode = (err as { statusCode?: number }).statusCode;
    const code = (err as { code?: string }).code;
    if (Array.isArray((err as { validation?: unknown }).validation)) {
      return reply.status(400).send({
        error: {
          code: 'VALIDATION_ERROR',
          message: '请求参数校验失败',
          details: (err as { validation?: unknown }).validation,
        },
      });
    }
    if (statusCode === 413) {
      return reply.status(413).send({ error: { code: 'PAYLOAD_TOO_LARGE', message: '请求体超过大小限制' } });
    }
    if (statusCode === 429) {
      return reply.status(429).send({ error: { code: 'RATE_LIMITED', message: '请求过于频繁' } });
    }
    if (statusCode === 415) {
      return reply.status(415).send({ error: { code: 'UNSUPPORTED_MEDIA_TYPE', message: '请求媒体类型不支持' } });
    }
    if (code === '23505') {
      return reply.status(409).send({ error: { code: 'DUPLICATE', message: '资源已存在' } });
    }
    if (code === '23514' || code === '22P02' || code === '23503') {
      return reply.status(400).send({ error: { code: 'INVALID_INPUT', message: '请求数据不合法' } });
    }
    request.log.error({ err }, 'unhandled_request_error');
    return reply.status(500).send({ error: { code: 'INTERNAL_ERROR', message: '服务器内部错误' } });
  });

  app.setNotFoundHandler((request, reply) => {
    reply.status(404).send({
      error: { code: 'NOT_FOUND', message: `路由不存在：${request.method} ${redactUrl(request.url)}` },
    });
  });

  app.get('/healthz', async (_request, reply) => {
    try {
      await pool.query('SELECT 1');
      return reply.send({ status: 'ok', db: 'ok', uptimeSec: Math.round(process.uptime()) });
    } catch {
      return reply.status(503).send({ status: 'degraded', db: 'down', uptimeSec: Math.round(process.uptime()) });
    }
  });

  await registerAuthRoutes(app, ctx);
  await registerAdminRoutes(app, ctx);
  await registerClientRoutes(app, ctx);
  await registerOtaRoutes(app, ctx);

  // Optional: poll GitHub Releases and push new desktop builds into OTA automatically.
  // Requires OTA_GITHUB_REPO (+ optional GITHUB_TOKEN); publishing stays opt-in.
  if (config.otaGithubAutoSync && config.otaGithubRepo) {
    const syncOnce = async () => {
      try {
        const admin = await pool.query<{ id: string; name: string }>(
          `SELECT id, name FROM accounts
           WHERE role = 'platform_admin' AND is_active = TRUE
           ORDER BY created_at LIMIT 1`,
        );
        const actor = admin.rows[0];
        if (!actor) {
          app.log.warn('ota github auto sync skipped: no active platform admin');
          return;
        }
        const result = await ota.syncFromGitHub(
          { autoPublish: config.otaGithubAutoPublish },
          actor,
        );
        app.log.info(
          { created: result.created, version: result.release.version, reason: result.reason },
          'ota github auto sync finished',
        );
      } catch (err) {
        app.log.warn({ error: (err as Error).message }, 'ota github auto sync failed');
      }
    };
    void syncOnce();
    const timer = setInterval(() => void syncOnce(), Math.max(1, config.otaGithubSyncHours) * 3_600_000);
    timer.unref?.();
    app.addHook('onClose', async () => clearInterval(timer));
  }

  app.addHook('onClose', async () => {
    tasks.close();
    ws.close();
    if (ownsPool) {
      await pool.end().catch(() => undefined);
    }
  });

  return app;
}
