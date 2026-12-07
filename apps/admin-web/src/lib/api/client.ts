/** 与传输层解耦的 API 客户端：统一错误模型、查询串序列化与 401 处理。 */

export type QueryValue =
  | string
  | number
  | boolean
  | null
  | undefined
  | Array<string | number>;

export interface ApiRequestSpec {
  method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  path: string;
  query?: Record<string, QueryValue>;
  body?: unknown;
  formData?: FormData;
  responseType?: 'json' | 'blob';
  /** 登录等匿名接口不附带 Bearer Token */
  anonymous?: boolean;
  signal?: AbortSignal;
  onProgress?: (percent: number) => void;
}

export interface TransportRequest extends ApiRequestSpec {
  token: string | null;
}

export interface TransportResponse {
  status: number;
  body?: unknown;
  blob?: Blob;
}

export type Transport = (req: TransportRequest) => Promise<TransportResponse>;

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: unknown;

  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export function buildQueryString(query?: Record<string, QueryValue>): string {
  if (!query) return '';
  const params = new URLSearchParams();
  Object.entries(query).forEach(([key, value]) => {
    if (value === undefined || value === null || value === '') return;
    if (Array.isArray(value)) {
      value.forEach((v) => params.append(key, String(v)));
    } else {
      params.append(key, String(value));
    }
  });
  const qs = params.toString();
  return qs ? `?${qs}` : '';
}

const STATUS_MESSAGES: Record<number, string> = {
  400: '请求参数不合法',
  401: '登录状态已失效，请重新登录',
  403: '当前账号无权执行该操作',
  404: '请求的资源不存在',
  409: '操作与当前状态冲突，请刷新后重试',
  422: '提交的数据未通过校验',
  429: '请求过于频繁，请稍后再试',
  500: '控制面内部错误',
  502: '控制面网关不可用',
  503: '控制面服务暂不可用',
};

function fallbackMessage(status: number): string {
  return STATUS_MESSAGES[status] ?? `请求失败（HTTP ${status}）`;
}

function extractServerError(body: unknown): { code?: string; message?: string; details?: unknown } {
  if (body && typeof body === 'object' && 'error' in body) {
    const err = (body as { error?: unknown }).error;
    if (err && typeof err === 'object') {
      const e = err as { code?: unknown; message?: unknown; details?: unknown };
      return {
        code: typeof e.code === 'string' ? e.code : undefined,
        message: typeof e.message === 'string' ? e.message : undefined,
        details: e.details,
      };
    }
    if (typeof err === 'string') return { message: err };
  }
  if (typeof body === 'string' && body.trim() && !body.trim().startsWith('<')) {
    return { message: body.trim().slice(0, 300) };
  }
  return {};
}

export interface ApiClientOptions {
  transport: Transport;
  getToken?: () => string | null;
  onUnauthorized?: () => void;
}

export interface ApiClient {
  request<T>(spec: ApiRequestSpec): Promise<T>;
}

export function createApiClient(options: ApiClientOptions): ApiClient {
  return {
    async request<T>(spec: ApiRequestSpec): Promise<T> {
      const token = spec.anonymous ? null : (options.getToken?.() ?? null);
      let res: TransportResponse;
      try {
        res = await options.transport({ ...spec, token });
      } catch (err) {
        if (err instanceof ApiError) throw err;
        if (err instanceof DOMException && err.name === 'AbortError') {
          throw new ApiError(0, 'ABORTED', '请求已取消');
        }
        throw new ApiError(
          0,
          'NETWORK_ERROR',
          '无法连接内网控制面，请检查网络或稍后重试',
          err instanceof Error ? err.message : String(err),
        );
      }

      if (res.status === 401 && spec.path !== '/api/auth/login') {
        options.onUnauthorized?.();
      }

      if (res.status < 200 || res.status >= 300) {
        const server = extractServerError(res.body);
        throw new ApiError(
          res.status,
          server.code ?? `HTTP_${res.status}`,
          server.message || fallbackMessage(res.status),
          server.details,
        );
      }

      if (spec.responseType === 'blob') {
        return (res.blob ?? res.body) as T;
      }
      if (res.status === 204) return undefined as T;
      return (res.body ?? undefined) as T;
    },
  };
}
