import { AlertTriangle, Info, X } from 'lucide-react';
import { useAppStore } from '../store';
import { Button } from './ui';

export function NoticeLayer() {
  const notices = useAppStore((s) => s.notices);
  const dismissed = useAppStore((s) => s.dismissedNotices);
  const dismiss = useAppStore((s) => s.dismiss);
  const modalNoticeId = useAppStore((s) => s.modalNoticeId);
  const openModal = useAppStore((s) => s.openModal);

  const banners = notices.filter((n) => n.displayType === 'banner' && !dismissed.includes(n.id));
  const modal = notices.find((n) => n.id === modalNoticeId) ?? null;

  return (
    <>
      {banners.map((n) => (
        <div
          key={n.id}
          className="flex items-start gap-2 px-3 py-2 text-[12px]"
          style={{
            background: n.severity === 'critical' ? 'var(--danger-soft)' : n.severity === 'warning' ? 'var(--warning-soft)' : 'var(--accent-soft)',
            color: n.severity === 'critical' ? 'var(--danger)' : n.severity === 'warning' ? 'var(--warning)' : 'var(--accent)',
            borderBottom: '1px solid var(--border)',
          }}
          role="note"
        >
          {n.severity === 'info' ? <Info size={14} className="mt-0.5 shrink-0" /> : <AlertTriangle size={14} className="mt-0.5 shrink-0" />}
          <div className="flex-1">
            <strong>{n.title}</strong>
            <div className="mt-0.5">{n.content}</div>
          </div>
          <button onClick={() => dismiss(n.id)} aria-label="关闭通知" className="p-1 rounded hover:bg-black/5">
            <X size={14} />
          </button>
        </div>
      ))}

      {modal ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center" style={{ background: 'rgba(15,23,42,0.45)' }}>
          <div className="card w-[460px] p-5" role="dialog" aria-modal="true">
            <div className="flex items-center gap-2 mb-2">
              <AlertTriangle size={16} style={{ color: 'var(--warning)' }} />
              <h2 className="text-[14px] font-semibold">{modal.title}</h2>
            </div>
            <p className="text-[12.5px] secondary leading-relaxed">{modal.content}</p>
            <div className="mt-4 flex justify-end">
              <Button variant="primary" onClick={() => openModal(null)}>
                我知道了
              </Button>
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}
