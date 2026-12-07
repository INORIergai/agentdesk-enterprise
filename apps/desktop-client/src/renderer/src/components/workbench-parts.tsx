import { useState } from 'react';
import type { ApprovalDto, Deliverable } from '@agentdesk/shared-types';
import { CheckCircle2, CircleDashed, ShieldAlert, Download, Quote, Timer, Coins } from 'lucide-react';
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

const STATUS_META: Record<StepState['status'], { color: string; label: string }> = {
  running: { color: 'var(--accent)', label: '执行中' },
  success: { color: 'var(--success)', label: '完成' },
  blocked: { color: 'var(--warning)', label: '已拦截' },
  failed: { color: 'var(--danger)', label: '失败' },
};

export function StepCard({ step }: { step: StepState }) {
  const meta = STATUS_META[step.status];
  return (
    <div
      className="card p-3"
      style={{ borderLeft: `3px solid ${meta.color}` }}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          {step.status === 'running' ? (
            <span className="inline-block h-3.5 w-3.5 animate-spin rounded-full border-2 border-current border-t-transparent" style={{ color: meta.color }} />
          ) : step.status === 'success' ? (
            <CheckCircle2 size={15} style={{ color: meta.color }} />
          ) : (
            <CircleDashed size={15} style={{ color: meta.color }} />
          )}
          <strong className="text-[12.5px] truncate">{step.title}</strong>
          <span className="mono text-[10.5px] muted truncate">{step.skillRef}</span>
        </div>
        <Pill tone={step.status === 'success' ? 'success' : step.status === 'running' ? 'accent' : 'warning'}>
          {meta.label}
        </Pill>
      </div>
      {step.detail ? <p className="mt-1.5 text-[11.5px] secondary">{step.detail}</p> : null}
      <div className="mt-1.5 flex items-center gap-3 text-[10.5px] muted">
        {step.durationMs != null ? (
          <span className="inline-flex items-center gap-1">
            <Timer size={11} /> {(step.durationMs / 1000).toFixed(1)}s
          </span>
        ) : null}
        {step.costCny != null ? (
          <span className="inline-flex items-center gap-1">
            <Coins size={11} /> ¥{step.costCny.toFixed(3)}
          </span>
        ) : null}
      </div>
    </div>
  );
}

export function ApprovalCard({
  approval,
  onDecide,
  busy,
}: {
  approval: ApprovalDto;
  onDecide: (decision: 'approved' | 'rejected', comment: string) => void;
  busy: boolean;
}) {
  const [comment, setComment] = useState('');
  return (
    <div className="card p-3.5" style={{ borderColor: 'var(--warning)', boxShadow: '0 0 0 3px var(--warning-soft)' }}>
      <div className="flex items-center gap-2 mb-2">
        <ShieldAlert size={16} style={{ color: 'var(--warning)' }} />
        <strong className="text-[13px]">需要人工审批</strong>
        <Pill tone="warning">{approval.riskLevel === 'high' ? '高风险' : '中风险'}</Pill>
      </div>
      <div className="text-[12.5px] secondary">
        拟执行动作：<strong style={{ color: 'var(--text-primary)' }}>{approval.actionName}</strong>
      </div>
      <div className="text-[11.5px] muted mt-1">目标系统：{approval.targetSystem} · 审批单版本 v{approval.version}</div>
      <textarea
        className="input mt-2 h-16 resize-none"
        placeholder="驳回时请填写理由（可选）"
        value={comment}
        onChange={(e) => setComment(e.target.value)}
        aria-label="审批意见"
      />
      <div className="mt-2 flex justify-end gap-2">
        <Button disabled={busy} onClick={() => onDecide('rejected', comment)}>
          驳回
        </Button>
        <Button variant="primary" disabled={busy} onClick={() => onDecide('approved', comment)}>
          批准并继续
        </Button>
      </div>
    </div>
  );
}

export function ObserveBar({
  onFeedback,
  disabled,
}: {
  onFeedback: (verdict: 'accepted' | 'corrected' | 'rejected', correction?: string) => void;
  disabled?: boolean;
}) {
  const [editing, setEditing] = useState(false);
  const [correction, setCorrection] = useState('');
  return (
    <div className="card p-3" style={{ background: 'var(--accent-soft)', borderColor: 'transparent' }}>
      <div className="flex items-center justify-between">
        <span className="text-[12px] font-medium" style={{ color: 'var(--accent)' }}>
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
        <div className="mt-2">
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
  onExport,
}: {
  deliverables: Deliverable[];
  onExport: (d: Deliverable) => void;
}) {
  const [active, setActive] = useState(0);
  if (!deliverables.length) {
    return (
      <div className="h-full flex items-center justify-center text-[12px] muted text-center px-6">
        任务完成后，结构化交付物与原文溯源将在此展示
      </div>
    );
  }
  const doc = deliverables[Math.min(active, deliverables.length - 1)]!;
  return (
    <div className="h-full flex flex-col">
      <div className="flex items-center gap-1 px-2 py-1.5 border-b" style={{ borderColor: 'var(--border)' }}>
        {deliverables.map((d, i) => (
          <button
            key={d.id}
            onClick={() => setActive(i)}
            className={cn('px-2.5 py-1 rounded text-[11.5px]', i === active && 'font-semibold')}
            style={{ background: i === active ? 'var(--bg-muted)' : 'transparent' }}
          >
            {d.title}
          </button>
        ))}
        <div className="ml-auto">
          <Button onClick={() => onExport(doc)}>
            <Download size={13} /> 导出
          </Button>
        </div>
      </div>
      <div className="flex-1 overflow-auto p-3">
        <pre className="whitespace-pre-wrap text-[12px] leading-relaxed" style={{ fontFamily: 'inherit' }}>
          {doc.content}
        </pre>
        {doc.citations?.length ? (
          <div className="mt-3 border-t pt-2" style={{ borderColor: 'var(--border)' }}>
            <div className="text-[11px] font-medium secondary mb-1 inline-flex items-center gap-1">
              <Quote size={11} /> 原文溯源
            </div>
            {doc.citations.map((c) => (
              <div key={c.marker} className="text-[11px] muted mb-1">
                <span className="mono" style={{ color: 'var(--accent)' }}>{c.marker}</span> {c.file}：{c.excerpt}…
              </div>
            ))}
          </div>
        ) : null}
      </div>
    </div>
  );
}
