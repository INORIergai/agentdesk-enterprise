import { describe, expect, it, vi } from 'vitest';
import {
  ApiError,
  buildQueryString,
  createApiClient,
  type Transport,
  type TransportRequest,
} from '../api/client';

function clientWith(transport: Transport, onUnauthorized?: () => void) {
  return createApiClient({
    transport,
    getToken: () => 'test-token',
    onUnauthorized,
  });
}

describe('API 客户端', () => {
  it('序列化查询串，跳过空值并展开数组', () => {
    expect(
      buildQueryString({
        source: 'admin',
        empty: '',
        nothing: undefined,
        nil: null,
        limit: 20,
        tags: ['a', 'b'],
      }),
    ).toBe('?source=admin&limit=20&tags=a&tags=b');
    expect(buildQueryString()).toBe('');
  });

  it('成功响应返回 JSON，并附带 Bearer Token', async () => {
    const transport = vi.fn(async (_req: TransportRequest) => ({
      status: 200,
      body: { ok: true },
    }));
    const client = clientWith(transport);
    const data = await client.request<{ ok: boolean }>({ method: 'GET', path: '/api/admin/overview' });
    expect(data).toEqual({ ok: true });
    expect(transport).toHaveBeenCalledTimes(1);
    expect(transport.mock.calls[0][0].token).toBe('test-token');
  });

  it('服务端错误转换为 ApiError，保留 status/code/message', async () => {
    const client = clientWith(async () => ({
      status: 409,
      body: {
        error: {
          code: 'PROMOTION_GATE_FAILED',
          message: '评测通过率不足',
          details: { threshold: 0.85 },
        },
      },
    }));
    await expect(
      client.request({ method: 'POST', path: '/api/admin/assets/reviews/1/decide' }),
    ).rejects.toMatchObject({
      name: 'ApiError',
      status: 409,
      code: 'PROMOTION_GATE_FAILED',
      message: '评测通过率不足',
      details: { threshold: 0.85 },
    });
  });

  it('非 JSON 错误体回退到 HTTP 状态描述', async () => {
    const client = clientWith(async () => ({ status: 502, body: '<html>bad gateway</html>' }));
    await expect(client.request({ method: 'GET', path: '/api/admin/overview' })).rejects.toMatchObject({
      status: 502,
      code: 'HTTP_502',
      message: '控制面网关不可用',
    });
  });

  it('网络异常转换为 NETWORK_ERROR，而不是抛出原始错误', async () => {
    const client = clientWith(async () => {
      throw new TypeError('fetch failed');
    });
    const error = await client
      .request({ method: 'GET', path: '/api/admin/overview' })
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 0, code: 'NETWORK_ERROR' });
  });

  it('401 触发会话失效回调，但登录接口的 401 不触发', async () => {
    const onUnauthorized = vi.fn();
    const client = clientWith(async () => ({
      status: 401,
      body: { error: { code: 'UNAUTHORIZED', message: 'expired' } },
    }), onUnauthorized);

    await expect(client.request({ method: 'GET', path: '/api/admin/overview' })).rejects.toBeInstanceOf(
      ApiError,
    );
    expect(onUnauthorized).toHaveBeenCalledTimes(1);

    await expect(
      client.request({ method: 'POST', path: '/api/auth/login', body: {}, anonymous: true }),
    ).rejects.toBeInstanceOf(ApiError);
    expect(onUnauthorized).toHaveBeenCalledTimes(1);
  });

  it('blob 响应原样返回', async () => {
    const blob = new Blob(['{"a":1}'], { type: 'application/json' });
    const client = clientWith(async () => ({ status: 200, blob }));
    const result = await client.request<Blob>({
      method: 'GET',
      path: '/api/admin/bugs/x/export',
      responseType: 'blob',
    });
    expect(result).toBe(blob);
  });
});
