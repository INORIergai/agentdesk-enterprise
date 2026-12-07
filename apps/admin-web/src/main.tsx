import React from 'react';
import ReactDOM from 'react-dom/client';
import './index.css';
import { App } from './App';
import { configureTransport } from './lib/api';
import { isMockEnabled } from './lib/runtime';

async function bootstrap(): Promise<void> {
  if (isMockEnabled()) {
    // 仅在显式 mock 开关下加载演示数据层；生产默认路径不会请求该分包。
    const { createMockTransport } = await import('./lib/mock/adapter');
    configureTransport(createMockTransport());
    // eslint-disable-next-line no-console
    console.info('[AgentDesk] 当前运行于内置 mock 演示模式（?mock=1 / VITE_MOCK=1）。');
  }

  const root = document.getElementById('root');
  if (!root) throw new Error('#root not found');
  ReactDOM.createRoot(root).render(
    <React.StrictMode>
      <App />
    </React.StrictMode>,
  );
}

void bootstrap();
