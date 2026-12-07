import { cn } from '../../lib/cn';

export function ProgressBar({
  value,
  label,
  tone,
  height = 8,
  className,
}: {
  /** 0–100 */
  value: number;
  label: string;
  tone?: 'accent' | 'success' | 'warning' | 'danger';
  height?: number;
  className?: string;
}) {
  const v = Math.min(100, Math.max(0, Math.round(value)));
  const resolved =
    tone ?? (v >= 95 ? 'danger' : v >= 80 ? 'warning' : 'accent');
  const color =
    resolved === 'danger'
      ? 'var(--danger)'
      : resolved === 'warning'
        ? 'var(--warning)'
        : resolved === 'success'
          ? 'var(--success)'
          : 'var(--accent)';

  return (
    <div
      className={cn('progress-track', className)}
      style={{ height }}
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={v}
    >
      <div className="progress-fill" style={{ width: `${v}%`, background: color }} />
    </div>
  );
}
