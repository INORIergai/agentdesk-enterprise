import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { afterEach, vi } from 'vitest';

// Node 26 内置的实验性 localStorage/sessionStorage 全局会遮蔽 jsdom 的实现（无 flag 时为空）。
// 这里注入内存版 Storage 并同时挂到 global 与 window，确保应用与测试读写同一实例。
function makeStorage(): Storage {
  const map = new Map<string, string>();
  const api = {
    getItem: (k: string) => (map.has(k) ? (map.get(k) as string) : null),
    setItem: (k: string, v: string) => void map.set(k, String(v)),
    removeItem: (k: string) => void map.delete(k),
    clear: () => map.clear(),
    key: (i: number) => Array.from(map.keys())[i] ?? null,
    get length() {
      return map.size;
    },
  };
  return api as unknown as Storage;
}

const local = makeStorage();
const session = makeStorage();
for (const target of [globalThis, typeof window !== 'undefined' ? window : globalThis]) {
  try {
    Object.defineProperty(target, 'localStorage', { value: local, configurable: true, writable: true });
  } catch {
    /* ignore */
  }
  try {
    Object.defineProperty(target, 'sessionStorage', { value: session, configurable: true, writable: true });
  } catch {
    /* ignore */
  }
}

afterEach(() => {
  cleanup();
  local.clear();
  session.clear();
  vi.restoreAllMocks();
});
