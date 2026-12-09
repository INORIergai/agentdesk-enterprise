import { defineConfig } from 'electron-vite';
import react from '@vitejs/plugin-react';
import { resolve } from 'node:path';

export default defineConfig({
  // ws 的可选原生加速模块（bufferutil / utf-8-validate）打包后会被解析为空模块，
  // 导致 ws 误判为可用并在发送 ≥48 字节帧时抛 `mask is not a function`。
  // 这里将其外部化（缺失即 require 抛错 → ws 走纯 JS 回退）；
  // 运行期另由 src/main/ws-env.ts 强制 WS_NO_BUFFER_UTIL 双保险。
  main: {
    build: {
      outDir: 'out/main',
      rollupOptions: {
        input: { index: resolve(__dirname, 'src/main/index.ts') },
        external: ['bufferutil', 'utf-8-validate']
      }
    }
  },
  preload: {
    build: {
      outDir: 'out/preload',
      rollupOptions: { input: { index: resolve(__dirname, 'src/preload/index.ts') } }
    }
  },
  renderer: {
    root: 'src/renderer',
    base: './',
    plugins: [react()],
    resolve: {
      alias: {
        '@renderer': resolve(__dirname, 'src/renderer/src'),
        '@shared': resolve(__dirname, 'src/shared')
      }
    },
    build: {
      outDir: 'out/renderer',
      emptyOutDir: true,
      target: 'es2020',
      chunkSizeWarningLimit: 1200
    }
  }
});
