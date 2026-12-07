import { createPortal } from 'react-dom';
import { AlertTriangle, CheckCircle2, Info, X, XCircle } from 'lucide-react';
import { useUiStore, type ToastTone } from '../../store/ui';

const TONE_META: Record<ToastTone, { color: string; icon: typeof Info; label: string }> = {
  info: { color: 'var(--accent)', icon: Info, label: '提示' },
  success: { color: 'var(--success)', icon: CheckCircle2, label: '成功' },
  warning: { color: 'var(--warning)', icon: AlertTriangle, label: '警告' },
  danger: { color: 'var(--danger)', icon: XCircle, label: '错误' },
};

export function ToastViewport() {
  const toasts = useUiStore((s) => s.toasts);
  const dismiss = useUiStore((s) => s.dismissToast);
  if (typeof document === 'undefined') return null;

  return createPortal(
    <div
      className="fixed right-5 top-[66px] z-[90] flex flex-col gap-2 pointer-events-none"
      aria-live="polite"
      aria-label="系统消息"
    >
      {toasts.map((t) => {
        const meta = TONE_META[t.tone];
        const Icon = meta.icon;
        return (
          <div key={t.id} className="toast-item" role="status">
            <Icon
              size={15}
              style={{ color: meta.color }}
              className="mt-0.5 shrink-0"
              aria-hidden="true"
            />
            <span className="flex-1 text-ink leading-snug">{t.message}</span>
            <button
              type="button"
              onClick={() => dismiss(t.id)}
              className="text-faint hover:text-ink shrink-0"
              aria-label="关闭消息"
            >
              <X size={13} aria-hidden="true" />
            </button>
          </div>
        );
      })}
    </div>,
    document.body,
  );
}
