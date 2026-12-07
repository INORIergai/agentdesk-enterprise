import { apiUrl } from '../runtime';
import { buildQueryString, type Transport, type TransportRequest, type TransportResponse } from './client';

const TIMEOUT_MS = 30_000;

/** 真实网络传输层：fetch（JSON）+ XHR（带上传进度的 multipart）。 */

export const httpTransport: Transport = async (req: TransportRequest) => {
  if (req.formData) return xhrUpload(req);
  return fetchJson(req);
};

async function fetchJson(req: TransportRequest): Promise<TransportResponse> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  const onExternalAbort = () => controller.abort();
  req.signal?.addEventListener('abort', onExternalAbort);

  const headers: Record<string, string> = { Accept: 'application/json' };
  if (req.token) headers.Authorization = `Bearer ${req.token}`;
  let body: string | undefined;
  if (req.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(req.body);
  }

  try {
    const response = await fetch(apiUrl(req.path) + buildQueryString(req.query), {
      method: req.method,
      headers,
      body,
      signal: controller.signal,
      credentials: 'same-origin',
      cache: 'no-store',
    });

    if (req.responseType === 'blob') {
      const blob = await response.blob();
      return { status: response.status, blob };
    }

    const text = await response.text();
    let parsed: unknown = undefined;
    if (text) {
      try {
        parsed = JSON.parse(text);
      } catch {
        parsed = text;
      }
    }
    return { status: response.status, body: parsed };
  } finally {
    clearTimeout(timer);
    req.signal?.removeEventListener('abort', onExternalAbort);
  }
}

function xhrUpload(req: TransportRequest): Promise<TransportResponse> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open(req.method, apiUrl(req.path) + buildQueryString(req.query), true);
    xhr.responseType = 'text';
    xhr.timeout = TIMEOUT_MS;
    if (req.token) xhr.setRequestHeader('Authorization', `Bearer ${req.token}`);
    xhr.setRequestHeader('Accept', 'application/json');

    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && event.total > 0) {
        req.onProgress?.(Math.round((event.loaded / event.total) * 100));
      }
    };
    xhr.onerror = () => reject(new TypeError('网络请求失败'));
    xhr.ontimeout = () => reject(new DOMException('请求超时', 'AbortError'));
    xhr.onload = () => {
      let body: unknown = undefined;
      if (xhr.responseText) {
        try {
          body = JSON.parse(xhr.responseText);
        } catch {
          body = xhr.responseText;
        }
      }
      resolve({ status: xhr.status, body });
    };

    req.signal?.addEventListener('abort', () => xhr.abort(), { once: true });
    xhr.send(req.formData ?? null);
  });
}
