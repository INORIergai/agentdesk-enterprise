import type { ReactNode } from 'react';
import { AlertCircle, Inbox, Loader2, RefreshCw } from 'lucide-react';
import { cn } from '../../lib/cn';
import { Button } from './Button';

export function Spinner({ size = 16, label = '加载中' }: { size?: number; label?: string }) {
  return (
    <Loader2
      size={size}
      className="animate-spin text-accent"
      role="status"
      aria-label={label}
    />
  );
}

export function LoadingBlock({ rows = 4, label = '正在加载数据…' }: { rows?: number; label?: string }) {
  return (
    <div className="p-4 flex flex-col gap-2" role="status" aria-label={label}>
      {Array.from({ length: rows }).map((_, i) => (
        <div
          key={i}
          className="skeleton h-7"
          style={{ width: `${100 - (i % 3) * 12}%`, opacity: 0.7 }}
        />
      ))}
      <span className="sr-only">{label}</span>
    </div>
  );
}

export function InlineError({
  message,
  onRetry,
  className,
}: {
  message: string;
  onRetry?: () => void;
  className?: string;
}) {
  return (
    <div
      className={cn(
        'flex items-start justify-between gap-3 rounded-lg px-3 py-2.5 text-[12px]',
        className,
      )}
      style={{ background: 'var(--danger-soft)', color: 'var(--danger)' }}
      role="alert"
    >
      <span className="flex items-start gap-2">
        <AlertCircle size={15} className="mt-0.5 shrink-0" aria-hidden="true" />
        <span>{message}</span>
      </span>
      {onRetry ? (
        <button
          type="button"
          onClick={onRetry}
          className="inline-flex items-center gap-1 font-semibold underline underline-offset-2 whitespace-nowrap"
        >
          <RefreshCw size={12} aria-hidden="true" />
          重试
        </button>
      ) : null}
    </div>
  );
}

export function EmptyState({
  title,
  description,
  icon,
  action,
  compact = false,
}: {
  title: string;
  description?: string;
  icon?: ReactNode;
  action?: ReactNode;
  compact?: boolean;
}) {
  return (
    <div
      className={cn(
        'flex flex-col items-center justify-center text-center gap-2',
        compact ? 'py-6 px-4' : 'py-12 px-6',
      )}
    >
      <div
        className="rounded-full flex items-center justify-center"
        style={{
          width: 40,
          height: 40,
          background: 'var(--bg-subtle)',
          color: 'var(--text-muted)',
        }}
        aria-hidden="true"
      >
        {icon ?? <Inbox size={18} />}
      </div>
      <div className="font-semibold text-[13px] text-ink">{title}</div>
      {description ? (
        <div className="text-[11.5px] text-faint max-w-[380px]">{description}</div>
      ) : null}
      {action ? <div className="mt-1">{action}</div> : null}
    </div>
  );
}

export function ErrorState({
  message,
  onRetry,
  title = '加载失败',
}: {
  message: string;
  onRetry?: () => void;
  title?: string;
}) {
  return (
    <div className="py-10 px-6 flex flex-col items-center gap-2 text-center" role="alert">
      <AlertCircle size={22} style={{ color: 'var(--danger)' }} aria-hidden="true" />
      <div className="font-semibold text-[13px]">{title}</div>
      <div className="text-[12px] text-faint max-w-[420px]">{message}</div>
      {onRetry ? <Button variant="surface" size="sm" onClick={onRetry} icon={<RefreshCw size={12} />}>重试</Button> : null}
    </div>
  );
}
