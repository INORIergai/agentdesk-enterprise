import React from 'react';
import ReactDOM from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { App } from './App';
import './index.css';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: { retry: 1, refetchOnWindowFocus: false, staleTime: 15_000 },
  },
});

function FatalError({ error }: { error: unknown }) {
  const text = error instanceof Error ? error.stack || error.message : String(error);
  return (
    <div style={{ padding: 24, fontFamily: 'system-ui, sans-serif', color: '#0f172a' }}>
      <h1 style={{ fontSize: 18, marginBottom: 8 }}>客户端启动失败</h1>
      <p style={{ fontSize: 13, color: '#475569', marginBottom: 12 }}>
        渲染层发生异常，请将以下信息反馈给管理员。
      </p>
      <pre style={{ fontSize: 11, whiteSpace: 'pre-wrap', background: '#f1f5f9', padding: 12, borderRadius: 8 }}>
        {text}
      </pre>
    </div>
  );
}

class ErrorBoundary extends React.Component<{ children: React.ReactNode }, { error: unknown }> {
  state: { error: unknown } = { error: null };
  static getDerivedStateFromError(error: unknown): { error: unknown } {
    return { error };
  }
  componentDidCatch(error: unknown, info: React.ErrorInfo): void {
    // eslint-disable-next-line no-console
    console.error('AgentDesk render error', error, info);
  }
  render(): React.ReactNode {
    if (this.state.error) return <FatalError error={this.state.error} />;
    return this.props.children;
  }
}

/** If the bundle itself crashed before React mounted, show a readable error instead of a blank page. */
function renderFatalBeforeMount(error: unknown): void {
  const root = document.getElementById('root');
  if (!root || root.childElementCount > 0) return;
  const text = error instanceof Error ? error.stack || error.message : String(error);
  root.innerHTML = '';
  const wrap = document.createElement('div');
  wrap.style.cssText = 'padding:24px;font-family:system-ui,sans-serif;color:#0f172a';
  const h = document.createElement('h1');
  h.style.cssText = 'font-size:18px;margin-bottom:8px';
  h.textContent = '客户端启动失败';
  const p = document.createElement('p');
  p.style.cssText = 'font-size:13px;color:#475569;margin-bottom:12px';
  p.textContent = '渲染层加载异常，请将以下信息反馈给管理员。';
  const pre = document.createElement('pre');
  pre.style.cssText = 'font-size:11px;white-space:pre-wrap;background:#f1f5f9;padding:12px;border-radius:8px';
  pre.textContent = text;
  wrap.append(h, p, pre);
  root.appendChild(wrap);
}

window.addEventListener('error', (e) => {
  renderFatalBeforeMount(e.error ?? e.message);
});
window.addEventListener('unhandledrejection', (e) => {
  renderFatalBeforeMount(e.reason);
});

ReactDOM.createRoot(document.getElementById('root') as HTMLElement).render(
  <React.StrictMode>
    <ErrorBoundary>
      <QueryClientProvider client={queryClient}>
        <App />
      </QueryClientProvider>
    </ErrorBoundary>
  </React.StrictMode>,
);
