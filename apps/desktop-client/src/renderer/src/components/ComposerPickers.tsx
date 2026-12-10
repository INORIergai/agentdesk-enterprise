import { useEffect, useRef, useState } from 'react';
import { Check, FolderOpen, Gauge, X } from 'lucide-react';
import { cn } from './ui';

export type AgentMode = 'ask' | 'auto' | 'full';

const MODES: Array<{ key: AgentMode; label: string; desc: string }> = [
  { key: 'ask', label: '询问', desc: '执行前先确认计划，再按 SOP 推进' },
  { key: 'auto', label: '自主', desc: '自动执行；高风险动作前停下来审批' },
  { key: 'full', label: '完全', desc: '尽量少打断；高风险动作仍须审批' },
];

export function modeShortLabel(mode: AgentMode | undefined): string {
  return MODES.find((m) => m.key === (mode ?? 'auto'))?.label ?? '自主';
}

/** 对话框内的自主度选择：询问 / 自主 / 完全（高风险审批在任何模式下都不可绕过）。 */
export function ModePicker({
  value,
  onChange,
  disabled,
}: {
  value: AgentMode;
  onChange: (mode: AgentMode) => void;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const current = MODES.find((m) => m.key === value) ?? MODES[1]!;

  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      if (!wrapRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, [open]);

  return (
    <div className="cmp-pick" ref={wrapRef}>
      <button
        type="button"
        className={cn('composer-chip', open && 'on')}
        onClick={() => setOpen((v) => !v)}
        disabled={disabled}
        title={`自主度：${current.label}（${current.desc}）`}
        aria-haspopup="menu"
        aria-expanded={open}
      >
        <Gauge size={12} />
        {current.label}
      </button>
      {open ? (
        <div className="cmp-pop cmp-pop-mode" role="menu" aria-label="选择自主度">
          <div className="cmp-pop-head">自主度</div>
          {MODES.map((m) => (
            <button
              key={m.key}
              type="button"
              role="menuitemradio"
              aria-checked={m.key === value}
              className={cn('cmp-pop-row', m.key === value && 'on')}
              onClick={() => {
                onChange(m.key);
                setOpen(false);
              }}
            >
              <span className="cmp-pop-row-main">
                <span className="cmp-pop-row-name">{m.label}</span>
                <span className="cmp-pop-row-desc">{m.desc}</span>
              </span>
              {m.key === value ? <Check size={13} /> : null}
            </button>
          ))}
          <p className="cmp-pop-note">无论哪种模式，高风险动作都必须人工审批。</p>
        </div>
      ) : null}
    </div>
  );
}

/** 工作目录（沙箱）：未选择时不允许开始任务。 */
export function WorkspacePicker({
  value,
  folders,
  onChoose,
  onSelect,
  onClear,
  disabled,
}: {
  value?: string;
  folders: string[];
  onChoose: () => void | Promise<void>;
  onSelect: (folder: string) => void;
  onClear: () => void;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const name = value ? (value.split(/[\\/]/).filter(Boolean).at(-1) ?? value) : '选择工作目录';

  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      if (!wrapRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, [open]);

  return (
    <div className="cmp-pick" ref={wrapRef}>
      <button
        type="button"
        className={cn('composer-chip', !value && 'warn', open && 'on')}
        onClick={() => setOpen((v) => !v)}
        disabled={disabled}
        title={value ? `工作目录（沙箱）：${value}` : '必须选择工作目录（沙箱）后才能开始任务'}
        aria-haspopup="menu"
        aria-expanded={open}
      >
        <FolderOpen size={12} />
        <span className="cmp-pick-name truncate">{name}</span>
      </button>
      {open ? (
        <div className="cmp-pop cmp-pop-ws" role="menu" aria-label="选择工作目录">
          <div className="cmp-pop-head">工作目录（沙箱）</div>
          <p className="cmp-pop-note">
            读写都被限制在该目录内，写操作只落在 _agent_output/；未选择目录时不能开始任务。
          </p>
          {value ? (
            <div className="cmp-pop-current mono" title={value}>
              {value}
            </div>
          ) : null}
          {folders.length ? (
            <div className="cmp-pop-list">
              {folders.map((f) => (
                <button
                  key={f}
                  type="button"
                  role="menuitem"
                  className={cn('cmp-pop-row', f === value && 'on')}
                  onClick={() => {
                    onSelect(f);
                    setOpen(false);
                  }}
                >
                  <span className="cmp-pop-row-main">
                    <span className="cmp-pop-row-name truncate">
                      {f.split(/[\\/]/).filter(Boolean).at(-1) ?? f}
                    </span>
                    <span className="cmp-pop-row-desc mono truncate">{f}</span>
                  </span>
                  {f === value ? <Check size={13} /> : null}
                </button>
              ))}
            </div>
          ) : null}
          <div className="cmp-pop-actions">
            <button
              type="button"
              className="cmp-pop-action"
              onClick={async () => {
                await onChoose();
                setOpen(false);
              }}
            >
              <FolderOpen size={12} /> 选择文件夹…
            </button>
            {value ? (
              <button type="button" className="cmp-pop-action is-quiet" onClick={onClear}>
                <X size={12} /> 清除
              </button>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}
