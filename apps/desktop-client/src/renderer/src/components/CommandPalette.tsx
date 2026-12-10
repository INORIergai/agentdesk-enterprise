import { useEffect, useMemo, useRef, useState } from 'react';
import type { LucideIcon } from 'lucide-react';
import { Search } from 'lucide-react';
import { cn } from './ui';

export interface Command {
  id: string;
  label: string;
  hint?: string;
  keywords?: string;
  icon?: LucideIcon;
  run: () => void;
}

/** Claude 式命令面板（Ctrl/⌘ K）：切换工作台、新建会话、聚焦功能块等。 */
export function CommandPalette({
  open,
  onClose,
  commands,
}: {
  open: boolean;
  onClose: () => void;
  commands: Command[];
}) {
  const [q, setQ] = useState('');
  const [idx, setIdx] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const filtered = useMemo(() => {
    const s = q.trim().toLowerCase();
    if (!s) return commands;
    return commands.filter((c) => `${c.label} ${c.hint ?? ''} ${c.keywords ?? ''}`.toLowerCase().includes(s));
  }, [q, commands]);

  useEffect(() => {
    if (open) {
      setQ('');
      setIdx(0);
      window.setTimeout(() => inputRef.current?.focus(), 0);
    }
  }, [open]);

  useEffect(() => setIdx(0), [q]);

  if (!open) return null;

  const run = (c: Command | undefined) => {
    if (!c) return;
    onClose();
    c.run();
  };

  return (
    <div className="cmdk-scrim" onMouseDown={onClose} role="presentation">
      <div
        className="cmdk"
        role="dialog"
        aria-modal="true"
        aria-label="命令面板"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="cmdk-input">
          <Search size={15} className="muted" />
          <input
            ref={inputRef}
            value={q}
            placeholder="搜索命令或工作台…"
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') onClose();
              else if (e.key === 'ArrowDown') {
                e.preventDefault();
                setIdx((i) => Math.min(filtered.length - 1, i + 1));
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setIdx((i) => Math.max(0, i - 1));
              } else if (e.key === 'Enter') {
                e.preventDefault();
                run(filtered[idx]);
              }
            }}
            aria-label="搜索命令"
          />
          <kbd className="cmdk-kbd">Esc</kbd>
        </div>
        <div className="cmdk-list" role="listbox">
          {filtered.length === 0 ? <div className="cmdk-empty">没有匹配的命令</div> : null}
          {filtered.map((c, i) => {
            const Icon = c.icon;
            return (
              <button
                key={c.id}
                type="button"
                role="option"
                aria-selected={i === idx}
                className={cn('cmdk-item', i === idx && 'on')}
                onMouseEnter={() => setIdx(i)}
                onClick={() => run(c)}
              >
                {Icon ? <Icon size={15} className="cmdk-ic" /> : null}
                <span className="cmdk-label">{c.label}</span>
                {c.hint ? <span className="cmdk-hint">{c.hint}</span> : null}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}