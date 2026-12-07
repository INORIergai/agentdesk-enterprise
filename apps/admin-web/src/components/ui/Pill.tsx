import type { ReactNode } from 'react';
import { cn } from '../../lib/cn';

export type PillTone = 'accent' | 'success' | 'warning' | 'danger' | 'muted';

const TONE_CLASS: Record<PillTone, string> = {
  accent: 'pill-accent',
  success: 'pill-success',
  warning: 'pill-warning',
  danger: 'pill-danger',
  muted: 'pill-muted',
};

export function Pill({
  tone = 'muted',
  children,
  className,
  title,
}: {
  tone?: PillTone;
  children: ReactNode;
  className?: string;
  title?: string;
}) {
  return (
    <span className={cn('pill', TONE_CLASS[tone], className)} title={title}>
      {children}
    </span>
  );
}

const SEVERITY_TONE: Record<string, PillTone> = {
  P0: 'danger',
  P1: 'warning',
  P2: 'muted',
  P3: 'muted',
  low: 'success',
  medium: 'warning',
  high: 'danger',
};

export function SeverityPill({ value, className }: { value: string; className?: string }) {
  return (
    <Pill tone={SEVERITY_TONE[value] ?? 'muted'} className={cn('mono', className)}>
      {value}
    </Pill>
  );
}
