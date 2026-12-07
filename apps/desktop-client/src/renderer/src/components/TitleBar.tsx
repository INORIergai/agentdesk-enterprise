import { Moon, Sun, Minus, Square, X } from 'lucide-react';
import { useAppStore, applyTheme } from '../store';

export function TitleBar({ subtitle }: { subtitle?: string }) {
  const theme = useAppStore((s) => s.theme);
  const setTheme = useAppStore((s) => s.setTheme);
  const mock = useAppStore((s) => s.info?.mock);

  const toggleTheme = () => {
    const next = theme === 'light' ? 'dark' : 'light';
    setTheme(next);
    applyTheme(next);
  };

  return (
    <div
      className="flex h-10 items-center justify-between px-3 select-none"
      style={{ background: 'var(--bg-surface)', borderBottom: '1px solid var(--border)', WebkitAppRegion: 'drag' } as React.CSSProperties}
    >
      <div className="flex items-center gap-2">
        <div
          className="h-5 w-5 rounded-[6px] flex items-center justify-center text-[11px] font-bold text-white"
          style={{ background: 'var(--accent)' }}
        >
          A
        </div>
        <span className="text-[12.5px] font-semibold">AgentDesk Enterprise</span>
        {subtitle ? <span className="text-[11.5px] muted">{subtitle}</span> : null}
        {mock ? (
          <span className="pill" style={{ background: 'var(--warning-soft)', color: 'var(--warning)' }}>
            演示模式
          </span>
        ) : null}
      </div>
      <div className="flex items-center gap-1" style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}>
        <button className="p-1.5 rounded hover:bg-[var(--bg-muted)]" onClick={toggleTheme} aria-label="切换主题">
          {theme === 'light' ? <Moon size={14} /> : <Sun size={14} />}
        </button>
        <button className="p-1.5 rounded hover:bg-[var(--bg-muted)]" onClick={() => window.agentAPI?.system.minimize()} aria-label="最小化">
          <Minus size={14} />
        </button>
        <button className="p-1.5 rounded hover:bg-[var(--bg-muted)]" onClick={() => window.agentAPI?.system.maximize()} aria-label="最大化">
          <Square size={12} />
        </button>
        <button className="p-1.5 rounded hover:bg-[var(--danger-soft)]" onClick={() => window.agentAPI?.system.close()} aria-label="关闭">
          <X size={14} />
        </button>
      </div>
    </div>
  );
}
