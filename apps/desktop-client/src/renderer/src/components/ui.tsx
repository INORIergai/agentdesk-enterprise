import React from 'react';

export function cn(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(' ');
}

const TONES: Record<string, { bg: string; color: string }> = {
  accent: { bg: 'var(--accent-soft)', color: 'var(--accent)' },
  success: { bg: 'var(--success-soft)', color: 'var(--success)' },
  warning: { bg: 'var(--warning-soft)', color: 'var(--warning)' },
  danger: { bg: 'var(--danger-soft)', color: 'var(--danger)' },
  muted: { bg: 'var(--bg-muted)', color: 'var(--text-muted)' },
  info: { bg: 'var(--accent-soft)', color: 'var(--blue)' },
};

export function Pill({
  tone = 'muted',
  children,
  className,
}: {
  tone?: keyof typeof TONES | string;
  children: React.ReactNode;
  className?: string;
}) {
  const t = TONES[tone] ?? TONES.muted!;
  return (
    <span className={cn('pill', className)} style={{ background: t.bg, color: t.color }}>
      {children}
    </span>
  );
}

export function Button({
  variant = 'default',
  className,
  ...rest
}: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'default' | 'primary' | 'success' | 'danger-soft' | 'ghost';
}) {
  const variantClass =
    variant === 'primary'
      ? 'btn-primary'
      : variant === 'success'
        ? 'btn-success'
        : variant === 'danger-soft'
          ? 'btn-danger-soft'
          : variant === 'ghost'
            ? 'btn-ghost'
            : undefined;
  return <button className={cn('btn', variantClass, className)} {...rest} />;
}

export function Card({
  children,
  className,
  ...rest
}: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div className={cn('card', className)} {...rest}>
      {children}
    </div>
  );
}

export function Field({
  label,
  htmlFor,
  error,
  hint,
  children,
}: {
  label: string;
  htmlFor?: string;
  error?: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={htmlFor} className="text-[13px] font-medium secondary">
        {label}
      </label>
      {children}
      {error ? (
        <span className="text-[12.5px]" style={{ color: 'var(--danger)' }}>
          {error}
        </span>
      ) : hint ? (
        <span className="text-[12px] muted">{hint}</span>
      ) : null}
    </div>
  );
}

export function Spinner({ label }: { label?: string }) {
  return (
    <div className="flex items-center gap-2 muted text-[13px] py-6 justify-center">
      <span className="inline-block h-3.5 w-3.5 animate-spin rounded-full border-2 border-current border-t-transparent" />
      {label ?? '加载中…'}
    </div>
  );
}

export function EmptyState({ title, hint }: { title: string; hint?: string }) {
  return (
    <div className="text-center py-10">
      <div className="text-[14px] font-medium secondary">{title}</div>
      {hint ? <div className="text-[12.5px] muted mt-1">{hint}</div> : null}
    </div>
  );
}

export function Progress({ value, tone = 'var(--accent)' }: { value: number; tone?: string }) {
  return (
    <div className="h-2 w-full rounded-full overflow-hidden" style={{ background: 'var(--bg-muted)' }}>
      <div
        className="h-full rounded-full transition-all"
        style={{ width: `${Math.max(0, Math.min(100, value))}%`, background: tone }}
      />
    </div>
  );
}

export function Segmented<T extends string>({
  value,
  options,
  onChange,
}: {
  value: T;
  options: Array<{ value: T; label: string }>;
  onChange: (v: T) => void;
}) {
  return (
    <div className="inline-flex rounded-[8px] p-0.5" style={{ background: 'var(--bg-muted)' }}>
      {options.map((o) => (
        <button
          key={o.value}
          onClick={() => onChange(o.value)}
          className="px-3 py-1 rounded-[6px] text-[13px] font-medium transition-colors"
          style={
            value === o.value
              ? { background: 'var(--bg-surface)', color: 'var(--text-primary)', boxShadow: 'var(--shadow-sm)' }
              : { color: 'var(--text-muted)' }
          }
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Tabs<T extends string>({
  value,
  tabs,
  onChange,
}: {
  value: T;
  tabs: Array<{ value: T; label: string; badge?: number }>;
  onChange: (v: T) => void;
}) {
  return (
    <div className="flex items-center gap-1 border-b" style={{ borderColor: 'var(--border)' }}>
      {tabs.map((t) => (
        <button
          key={t.value}
          onClick={() => onChange(t.value)}
          className="relative px-3 py-2 text-[13.5px] font-medium -mb-px border-b-2"
          style={{
            borderColor: value === t.value ? 'var(--accent)' : 'transparent',
            color: value === t.value ? 'var(--accent)' : 'var(--text-secondary)',
          }}
        >
          {t.label}
          {t.badge ? (
            <span
              className="ml-1 rounded-full px-1.5 text-[11.5px]"
              style={{ background: 'var(--danger)', color: '#fff' }}
            >
              {t.badge}
            </span>
          ) : null}
        </button>
      ))}
    </div>
  );
}

export function fmtDate(iso: string): string {
  try {
    return new Date(iso).toLocaleString('zh-CN', { hour12: false });
  } catch {
    return iso;
  }
}
