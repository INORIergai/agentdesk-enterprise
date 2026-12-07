import { useId, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { cn } from '../../lib/cn';
import { useFocusTrap } from '../../hooks/useFocusTrap';

export interface OverlayProps {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  subtitle?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  variant?: 'modal' | 'drawer';
  maxWidth?: number;
  titleClassName?: string;
}

/** 无障碍模态层：role=dialog + aria-modal + 焦点陷阱 + Esc 关闭。 */
export function Overlay({
  open,
  onClose,
  title,
  subtitle,
  children,
  footer,
  variant = 'modal',
  maxWidth = 480,
  titleClassName,
}: OverlayProps) {
  const panelRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  useFocusTrap(open, onClose, panelRef);

  if (!open) return null;

  return createPortal(
    <div
      className={variant === 'drawer' ? 'drawer-backdrop' : 'modal-backdrop'}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className={cn(
          variant === 'drawer'
            ? 'drawer-panel'
            : 'card anim-enter w-full overflow-hidden flex flex-col',
        )}
        style={variant === 'modal' ? { maxWidth, boxShadow: 'var(--shadow-xl)' } : undefined}
      >
        <div className={cn('card-header', variant === 'drawer' && 'px-5 py-4')}>
          <div className="min-w-0">
            <div id={titleId} className={cn('font-bold text-[14px] text-ink', titleClassName)}>
              {title}
            </div>
            {subtitle ? (
              <div className="text-[11.5px] text-secondary mt-0.5">{subtitle}</div>
            ) : null}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="btn btn-ghost"
            style={{ padding: '5px 8px' }}
            aria-label="关闭对话框"
          >
            <X size={15} aria-hidden="true" />
          </button>
        </div>
        <div
          className={cn(
            variant === 'drawer'
              ? 'flex-1 overflow-y-auto px-5 py-4 flex flex-col gap-4'
              : 'card-body flex flex-col gap-3 overflow-y-auto',
          )}
        >
          {children}
        </div>
        {footer ? (
          <div
            className="px-5 py-3 border-t border-line flex flex-wrap items-center justify-between gap-2"
            style={{ background: 'var(--bg-subtle)' }}
          >
            {footer}
          </div>
        ) : null}
      </div>
    </div>,
    document.body,
  );
}
