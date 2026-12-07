/** 运行时环境探测：API/WS 基址与 mock 模式。不包含任何 mock 数据。 */

export const API_BASE: string = ((import.meta.env.VITE_API_BASE as string | undefined) ?? '').replace(
  /\/+$/,
  '',
);

export const WS_BASE: string = ((import.meta.env.VITE_WS_BASE as string | undefined) ?? '').replace(
  /\/+$/,
  '',
);

/**
 * mock 仅通过显式开关启用：
 *  - 环境变量 VITE_MOCK=1（构建期）
 *  - URL 查询参数 ?mock=1（如 /?mock=1#/login，便于无后端时截图验证）
 * 默认生产路径永远不启用；mock 数据层通过动态 import 单独分包。
 */
export function isMockEnabled(): boolean {
  if (import.meta.env.VITE_MOCK === '1') return true;
  try {
    const params = new URLSearchParams(window.location.search);
    return params.get('mock') === '1';
  } catch {
    return false;
  }
}

/** 由当前页面推导 /ws/admin 的完整地址。 */
export function resolveAdminWsUrl(token: string): string {
  const base = WS_BASE || deriveWsOrigin();
  return `${base}/ws/admin?token=${encodeURIComponent(token)}`;
}

function deriveWsOrigin(): string {
  if (typeof window === 'undefined') return 'ws://localhost:3001';
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${window.location.host}`;
}

export function apiUrl(path: string): string {
  return `${API_BASE}${path}`;
}
