import { useState } from 'react';
import type { ApprovalDto, Deliverable } from '@agentdesk/shared-types';
import {
  Check,
  ShieldAlert,
  Download,
  Quote,
  Timer,
  Coins,
  AlertTriangle,
  FileText
} from 'lucide-react';
import { Pill, Button, cn } from './ui';

export interface StepState {
  key: string;
  skillRef: string;
  title: string;
  status: 'running' | 'success' | 'blocked' | 'failed';
  durationMs?: number;
  costCny?: number;
  detail?: string;
}

const STATUS_META: Record<StepState['status'], { tone: string; label: string; node: string }> = {
  running: { tone: 'accent', label: '执行中', node: 'active' },
  success: { tone: 'success', label: '完成', node: 'done' },
  blocked: { tone: 'warning', label: '已拦截', node: 'guard' },
  failed: { tone: 'danger', label: '失败', node: 'guard' }
};

export function StepCard({ step }: { step: StepState }) {
  const meta = STATUS_META[step.status];
  return (
    <div className="timeline-item">
      <div className={cn('timeline-node', meta.node)}>
        {step.status === 'success' ? (
          <Check size={12} strokeWidth={3} />
        ) : step.status === 'running' ? (
          <span className="h-2 w-2 rounded-full" style={{ background: 'var(--accent)' }} />
        ) : (
          <AlertTriangle size={11} />
        )}
      </div>
      <div className={cn('step-card', step.status === 'running' && 'active')}>
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="text-[14px] font-semibold truncate">{step.title}</div>
            <div className="mono text-[11.5px] muted truncate mt-0.5">{step.skillRef}</div>
          </div>
          <Pill tone={meta.tone}>{meta.label}</Pill>
        </div>
        {step.detail ? (
          <p className="mt-2 whitespace-pre-wrap text-[12.5px] secondary leading-relaxed">{step.detail}</p>
        ) : null}
        <div className="mt-2 flex items-center gap-4 text-[12px] muted">
          {step.durationMs != null ? (
            <span className="inline-flex items-center gap-1">
              <Timer size={12} /> {(step.durationMs / 1000).toFixed(1)}s
            </span>
          ) : null}
          {step.costCny != null ? (
            <span className="inline-flex items-center gap-1">
              <Coins size={12} /> ¥{step.costCny.toFixed(3)}
            </span>
          ) : null}
        </div>
      </div>
    </div>
  );
}

export function ApprovalCard({
  approval,
  onDecide,
  busy
}: {
  approval: ApprovalDto;
  onDecide: (decision: 'approved' | 'rejected', comment: string) => void;
  busy: boolean;
}) {
  const [comment, setComment] = useState('');
  return (
    <div className="approval-card mt-4">
      <div className="flex items-center gap-2.5 mb-2">
        <ShieldAlert size={17} style={{ color: 'var(--warning)' }} />
        <strong className="text-[15px] font-semibold">需要人工审批</strong>
        <Pill tone="warning">{approval.riskLevel === 'high' ? '高风险' : '中风险'}</Pill>
        <span className="muted text-[12px] ml-auto">审批单 v{approval.version}</span>
      </div>
      <div className="text-[13.5px] secondary">
        拟执行动作：<strong style={{ color: 'var(--text-primary)' }}>{approval.actionName}</strong>
      </div>
      <div className="text-[12px] muted mt-1">目标系统：{approval.targetSystem}</div>
      <textarea
        className="input mt-3 h-16 resize-none"
        placeholder="驳回时请填写理由（可选）"
        value={comment}
        onChange={(e) => setComment(e.target.value)}
        aria-label="审批意见"
      />
      <div className="mt-3 flex items-center gap-2.5">
        <Button variant="success" disabled={busy} onClick={() => onDecide('approved', comment)}>
          <Check size={14} /> 批准并继续
        </Button>
        <Button variant="danger-soft" disabled={busy} onClick={() => onDecide('rejected', comment)}>
          驳回
        </Button>
      </div>
    </div>
  );
}

export function ObserveBar({
  onFeedback,
  disabled
}: {
  onFeedback: (verdict: 'accepted' | 'corrected' | 'rejected', correction?: string) => void;
  disabled?: boolean;
}) {
  const [editing, setEditing] = useState(false);
  const [correction, setCorrection] = useState('');
  return (
    <div className="card p-3.5 mt-4" style={{ background: 'var(--accent-soft)', borderColor: 'var(--accent-border)' }}>
      <div className="flex items-center justify-between gap-3">
        <span className="text-[12.5px] font-semibold" style={{ color: 'var(--accent)' }}>
          观察模式 · 请对本次结果给出反馈（将沉淀为黄金评测集）
        </span>
        <div className="flex gap-2">
          <Button disabled={disabled} onClick={() => onFeedback('accepted')}>
            采纳
          </Button>
          <Button disabled={disabled} onClick={() => setEditing((v) => !v)}>
            修正并入库
          </Button>
        </div>
      </div>
      {editing ? (
        <div className="mt-2.5">
          <textarea
            className="input h-20 resize-none"
            placeholder="填写修正后的结论或补充说明…"
            value={correction}
            onChange={(e) => setCorrection(e.target.value)}
            aria-label="修正内容"
          />
          <div className="mt-2 flex justify-end">
            <Button
              variant="primary"
              disabled={!correction.trim()}
              onClick={() => {
                onFeedback('corrected', correction);
                setEditing(false);
              }}
            >
              提交修正
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

export function ArtifactPanel({
  deliverables,
  onExport
}: {
  deliverables: Deliverable[];
  onExport: (d: Deliverable) => void;
}) {
  const [active, setActive] = useState(0);
  if (!deliverables.length) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center gap-3 text-center px-8 muted">
        <FileText size={40} strokeWidth={1.3} style={{ opacity: 0.28 }} />
        <div className="text-[14px] font-semibold secondary">任务完成后交付物将出现在这里</div>
        <div className="text-[12.5px]">支持 Markdown 预览与一键导出到授权目录</div>
      </div>
    );
  }
  const doc = deliverables[Math.min(active, deliverables.length - 1)]!;
  return (
    <div className="h-full flex flex-col">
      <div className="flex items-center gap-1 px-3 py-2 border-b flex-wrap" style={{ borderColor: 'var(--border)' }}>
        {deliverables.map((d, i) => (
          <button
            key={d.id}
            onClick={() => setActive(i)}
            className={cn(
              'px-2.5 py-1 rounded-[7px] text-[12px] transition-colors',
              i === active ? 'font-semibold' : 'muted'
            )}
            style={{ background: i === active ? 'var(--accent-soft)' : 'transparent', color: i === active ? 'var(--accent)' : undefined }}
          >
            {d.title}
          </button>
        ))}
        <div className="ml-auto">
          <Button className="btn-sm" onClick={() => onExport(doc)}>
            <Download size={13} /> 导出
          </Button>
        </div>
      </div>
      <div className="flex-1 overflow-auto p-3.5">
        <div className="artifact-card">
          <div className="px-4 py-3 text-[13px] font-semibold border-b" style={{ borderColor: 'var(--border)' }}>
            {doc.title}
          </div>
          <pre
            className="whitespace-pre-wrap text-[13px] leading-relaxed px-4 py-3"
            style={{ fontFamily: 'inherit', color: 'var(--text-secondary)' }}
          >
            {doc.content}
          </pre>
        </div>
        {doc.citations?.length ? (
          <div className="mt-3 border-t pt-2.5" style={{ borderColor: 'var(--border)' }}>
            <div className="text-[11.5px] font-semibold secondary mb-1.5 inline-flex items-center gap-1">
              <Quote size={12} /> 原文溯源
            </div>
            {doc.citations.map((c) => (
              <div key={c.marker} className="text-[11.5px] muted mb-1">
                <span className="mono" style={{ color: 'var(--accent)' }}>{c.marker}</span> {c.file}：{c.excerpt}…
              </div>
            ))}
          </div>
        ) : null}
      </div>
    </div>
  );
}
