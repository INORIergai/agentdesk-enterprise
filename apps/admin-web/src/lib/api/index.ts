import { createApiClient, type ApiRequestSpec, type Transport } from './client';
import { httpTransport } from './http';
import { clearSession, getSessionToken } from '../session';

let activeTransport: Transport = httpTransport;

/** 由 main.tsx 在检测到 mock 模式时注入（动态 import 的分包）。 */
export function configureTransport(transport: Transport): void {
  activeTransport = transport;
}

export function resetTransport(): void {
  activeTransport = httpTransport;
}

const client = createApiClient({
  transport: (req) => activeTransport(req),
  getToken: getSessionToken,
  onUnauthorized: () => {
    clearSession();
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new Event('agentdesk:unauthorized'));
    }
  },
});

export function apiRequest<T>(spec: ApiRequestSpec): Promise<T> {
  return client.request<T>(spec);
}

export { ApiError } from './client';
export type { ApiRequestSpec } from './client';
