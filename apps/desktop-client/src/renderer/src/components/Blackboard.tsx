import type { LucideIcon } from 'lucide-react';
import { Maximize2, Minimize2 } from 'lucide-react';
import { cn } from './ui';
import { withViewTransition } from '../lib/view-transition';

/**
 * 黑板式布局：所有功能块铺满窗口；点击某块的标题/展开按钮后，
 * 该块扩为唯一主视觉对象，其余块收成可点回的窄条。
 * 动效由 View Transitions 负责补间，见 lib/view-transition.ts。
 */
export function Board({
  focused,
  children,
  className,
}: {
  focused: string | null;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn('board', focused && 'is-focus', className)} data-focus={focused ?? undefined}>
      {children}
    </div>
  );
}

export function Block({
  id,
  title,
  icon: Icon,
  area,
  focused,
  onFocusChange,
  actions,
  meta,
  children,
  className,
}: {
  id: string;
  title: string;
  icon: LucideIcon;
  /** 黑板网格区域名（CSS grid-template-areas） */
  area?: string;
  focused: string | null;
  onFocusChange: (id: string | null) => void;
  actions?: React.ReactNode;
  meta?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}) {
  const isFocus = focused === id;
  const tucked = Boolean(focused) && !isFocus;
  const toggle = () => withViewTransition(() => onFocusChange(isFocus ? null : id));

  return (
    <section
      className={cn('blk', isFocus && 'focus', tucked && 'tuck', className)}
      style={{ gridArea: area, viewTransitionName: `vt-${id}` } as unknown as React.CSSProperties}
      aria-label={title}
      aria-expanded={isFocus}
    >
      <header className="blk-head">
        <button type="button" className="blk-title" onClick={toggle} aria-label={`${isFocus ? '还原' : '聚焦'}${title}`}>
          <span className="blk-ic">
            <Icon size={15} />
          </span>
          <span className="blk-name">{title}</span>
          {meta ? <span className="blk-meta">{meta}</span> : null}
        </button>
        {isFocus ? (
          <span className="blk-focus-chip" aria-hidden>
            <span className="blk-focus-dot" />
            聚焦中
          </span>
        ) : null}
        <div className="blk-actions">
          {actions}
          <button
            type="button"
            className="blk-exp"
            onClick={toggle}
            aria-label={isFocus ? '还原黑板' : '聚焦此功能块'}
            title={isFocus ? '还原 (Esc)' : '聚焦此功能块'}
          >
            {isFocus ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
          </button>
        </div>
      </header>
      <div className="blk-body">{children}</div>
    </section>
  );
}