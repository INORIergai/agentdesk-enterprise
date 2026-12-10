/**
 * CORS 放行判定（纯函数）。
 *
 * 两处共用：① app.ts 注册 @fastify/cors 时的 origin 回调；
 * ② SSE 路由用 reply.hijack() 自写响应头时——绕过 Fastify 响应管线后
 * cors 插件不会再注入 Access-Control-Allow-Origin，必须自己补齐，
 * 否则浏览器直接以 TypeError: Failed to fetch 拒绝整条事件流。
 */
import type { AppConfig } from '../config.js';

const DEV_ORIGIN = /^http:\/\/(localhost|127\.0\.0\.1):\d+$/;

export function isOriginAllowed(
  origin: string | undefined | null,
  config: Pick<AppConfig, 'nodeEnv' | 'corsOrigins'>,
): boolean {
  // 同源请求与非浏览器客户端不带 Origin。
  if (!origin) return true;
  // 打包桌面端：file:// 加载时 Origin 为字面量 "null"；自定义协议为 app://agentdesk。
  if (origin === 'null' || origin === 'app://agentdesk') return true;
  // 开发模式放行 Vite 渲染层；生产环境只认显式配置。
  if (config.nodeEnv !== 'production' && DEV_ORIGIN.test(origin)) return true;
  if (config.corsOrigins.length === 0) return false;
  return config.corsOrigins.includes(origin);
}

/** 去掉路径与查询串，便于日志里只留来源而不过度暴露。 */
export function originOf(referer: string | undefined | null): string | null {
  if (!referer) return null;
  try {
    return new URL(referer).origin;
  } catch {
    return null;
  }
}
