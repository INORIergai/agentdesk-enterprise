import { useEffect, useRef, useState } from 'react';
import type { EffectivePolicy } from '@agentdesk/shared-types';
import { ChevronDown, Lock, ShieldCheck } from 'lucide-react';
import { cn } from './ui';
import { PROVENANCE_LABEL, policyHeadline, policyRows } from '../lib/run-insights';

/**
 * 托管策略胶囊：一句话说明「当前生效的是哪一版、锁了几项」，
 * 点开即看到每个字段来自公司强制 / 部门默认 / 本地偏好，避免员工以为本地能改。
 */
export function PolicyChip({
  policy,
  onOpenBoundary,
}: {
  policy?: EffectivePolicy | null;
  onOpenBoundary: () => void;
}) {
  const head = policyHeadline(policy);
  const rows = policyRows(policy);
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!wrapRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <div className="policy-chip-wrap" ref={wrapRef}>
      <button
        type="button"
        className={cn('tl-capsule', 'policy-chip', head.locked > 0 && 'is-locked')}
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-haspopup="dialog"
        title="托管策略与三层来源"
      >
        <ShieldCheck size={12} />
        <span className="tl-capsule-txt">{head.label}</span>
        <ChevronDown size={11} className={cn('transition-transform', open && 'rotate-180')} />
      </button>
      {open ? (
        <div className="policy-pop" role="dialog" aria-label="托管策略来源">
          <div className="policy-pop-h">
            <b>托管策略 · 三层合并结果</b>
            <span className="mono">
              v{head.version} · {head.locked}/{head.total || 0} 锁定
            </span>
          </div>
          {rows.length ? (
            <ul className="policy-list">
              {rows.map((r) => (
                <li key={r.key} className={cn('policy-row', r.locked && 'is-locked')}>
                  <span className="policy-row-label">
                    {r.locked ? <Lock size={10} className="shrink-0" /> : null}
                    {r.label}
                  </span>
                  <span className="policy-row-value mono truncate" title={r.value}>
                    {r.value}
                  </span>
                  <span className={cn('policy-src', `src-${r.source}`)}>{PROVENANCE_LABEL[r.source]}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="policy-pop-empty">未拉取到托管策略，客户端按默认安全基线运行。</p>
          )}
          <div className="policy-pop-f">
            <span>锁定字段不可本地覆盖</span>
            <button
              type="button"
              className="policy-pop-link"
              onClick={() => {
                setOpen(false);
                onOpenBoundary();
              }}
            >
              查看完整边界
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

/** 右侧「边界」检查器里的策略段落：只读列出来源，锁定项高亮。 */
export function PolicyProvenanceView({ policy }: { policy?: EffectivePolicy | null }) {
  const head = policyHeadline(policy);
  const rows = policyRows(policy);
  if (!head.hasPolicy) {
    return (
      <p className="bnd-empty">未拉取到托管策略：客户端按默认安全基线运行，未收到公司/部门覆盖。</p>
    );
  }
  return (
    <div className="policy-block">
      <div className="policy-block-h">
        <span>三层合并结果</span>
        <span className="mono">
          v{head.version} · {head.locked}/{head.total} 锁定
        </span>
      </div>
      <ul className="policy-list">
        {rows.map((r) => (
          <li key={r.key} className={cn('policy-row', r.locked && 'is-locked')}>
            <span className="policy-row-label">
              {r.locked ? <Lock size={10} className="shrink-0" /> : null}
              {r.label}
            </span>
            <span className="policy-row-value mono" title={r.value}>
              {r.value}
            </span>
            <span className={cn('policy-src', `src-${r.source}`)}>{PROVENANCE_LABEL[r.source]}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
