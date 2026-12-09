import { Moon, Sun, Minus, Square, X, ShieldCheck } from 'lucide-react';
import { useAppStore, applyTheme } from '../store';
import { BluejayMark } from './BluejayMark';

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
    <div className="titlebar" style={{ WebkitAppRegion: 'drag' } as React.CSSProperties}>
      <div className="flex items-center gap-2.5">
        <BluejayMark size={24} />
        <span className="brand-name">Bluejay Enterprise</span>
        {subtitle ? <span className="crumb">{subtitle}</span> : null}
        {mock ? (
          <span className="pill" style={{ background: 'var(--warning-soft)', color: 'var(--warning)' }}>
            演示模式
          </span>
        ) : (
          <span className="pill" style={{ background: 'var(--success-soft)', color: 'var(--success)' }}>
            <ShieldCheck size={12} /> 内网私有
          </span>
        )}
      </div>
      <div className="ml-auto flex items-center gap-0.5" style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}>
        <button
          className="grid h-7 w-8 place-items-center rounded-[8px] secondary hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          onClick={toggleTheme}
          aria-label="切换主题"
          title={theme === 'light' ? '切换深色' : '切换浅色'}
        >
          {theme === 'light' ? <Moon size={15} /> : <Sun size={15} />}
        </button>
        <button
          className="grid h-7 w-8 place-items-center rounded-[8px] secondary hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          onClick={() => window.agentAPI?.system.minimize()}
          aria-label="最小化"
        >
          <Minus size={15} />
        </button>
        <button
          className="grid h-7 w-8 place-items-center rounded-[8px] secondary hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          onClick={() => window.agentAPI?.system.maximize()}
          aria-label="最大化"
        >
          <Square size={13} />
        </button>
        <button
          className="grid h-7 w-8 place-items-center rounded-[8px] secondary hover:bg-[var(--danger-soft)] hover:text-[var(--danger)]"
          onClick={() => window.agentAPI?.system.close()}
          aria-label="关闭"
        >
          <X size={15} />
        </button>
      </div>
    </div>
  );
}
