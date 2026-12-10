import { useState } from 'react';
import type { ApprovalDto, Deliverable, Evidence } from '@agentdesk/shared-types';
import {
  Check,
  ChevronDown,
  X,
  ShieldAlert,
  Download,
  Quote,
  Timer,
  Coins,
  AlertTriangle,
  FileText,
  ShieldCheck,
  Lightbulb,
  PenLine,
  ThumbsDown,
  ThumbsUp,
} from 'lucide-react';
import { Pill, Button, cn } from './ui';
import { Markdown } from './Markdown';

export interface StepState {
  key: string;
  skillRef: string;
  title: string;
  status: 'pending' | 'running' | 'success' | 'blocked' | 'failed';
  durationMs?: number;
  costCny?: number;
  detail?: string;
  /** manifest.process 中的原始步骤描述，展开时展示 */
  manifestStep?: string;
  /** 该步骤的判断依据（Issue #4）：折叠只显示 summary，展开看 basis/citations */
  evidence?: Evidence;
  /** 所属会话轮次；旧任务/预览缺省按第 1 轮处理 */
  turn?: number;
}

const STATUS_META: Record<StepState['status'], { tone: string; label: string; node: string }> = {
  pending: { tone: 'muted', label: '待执行', node: '' },
  running: { tone: 'accent', label: '执行中', node: 'active' },
  success: { tone: 'success', label: '完成', node: 'done' },
  blocked: { tone: 'warning', label: '已拦截', node: 'guard' },
  failed: { tone: 'danger', label: '失败', node: 'guard' },
};

function StepNodeIcon({ status }: { status: StepState['status'] }) {
  if (status === 'success') return <Check size={12} strokeWidth={3} />;
  if (status === 'running') return <span className="h-2 w-2 rounded-full" style={{ background: 'var(--accent)' }} />;
  if (status === 'blocked' || status === 'failed') return <AlertTriangle size={11} />;
  return <span className="h-1.5 w-1.5 rounded-full" style={{ background: 'var(--text-muted)', opacity: 0.6 }} />;
}

export function StepCard({ step }: { step: StepState }) {
  const meta = STATUS_META[step.status];
  const [open, setOpen] = useState(step.status === 'running');
  const hasDetail =
    Boolean(step.detail) ||
    Boolean(step.manifestStep) ||
    Boolean(step.evidence) ||
    step.durationMs != null ||
    step.costCny != null;

  return (
    <div className={cn('timeline-item', 'step', `st-${step.status}`)}>
      <div className={cn('timeline-node', meta.node)}>
        <StepNodeIcon status={step.status} />
      </div>
      <div className={cn('step-card', step.status === 'running' && 'active')}>
        <button
          type="button"
          className="step-head"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          aria-label={`${step.title}：${meta.label}`}
        >
          <span className="min-w-0 flex-1 text-left">
            <span className="block text-[14px] font-semibold truncate">{step.title}</span>
            <span className="mono block text-[11.5px] muted truncate mt-0.5">{step.skillRef}</span>
            {step.evidence ? (
              <span className="step-evidence-line" title={step.evidence.summary}>
                <Lightbulb size={11} className="shrink-0" />
                <span className="truncate">{step.evidence.summary}</span>
              </span>
            ) : null}
          </span>
          <span className="flex items-center gap-2.5 shrink-0">
            {step.durationMs != null || step.costCny != null ? (
              <span className="mono text-[11.5px] muted">
                {step.durationMs != null ? `${(step.durationMs / 1000).toFixed(1)}s` : ''}
                {step.durationMs != null && step.costCny != null ? ' · ' : ''}
                {step.costCny != null ? `¥${step.costCny.toFixed(3)}` : ''}
              </span>
            ) : null}
            <Pill tone={meta.tone}>{meta.label}</Pill>
            {hasDetail ? (
              <ChevronDown size={14} className={cn('muted transition-transform', open && 'rotate-180')} />
            ) : null}
          </span>
        </button>
        {open && hasDetail ? (
          <div className="step-detail">
            <div className="guide">
              <div className="row">
                <dt>技能</dt>
                <dd className="mono">{step.skillRef || '—'}</dd>
              </div>
              {step.manifestStep ? (
                <div className="row">
                  <dt>SOP 步骤</dt>
                  <dd>{step.manifestStep}</dd>
                </div>
              ) : null}
              {step.evidence ? (
                <div className="row">
                  <dt>判断依据</dt>
                  <dd>
                    <div className="ev-summary">{step.evidence.summary}</div>
                    {step.evidence.basis.length ? (
                      <ul className="ev-list">
                        {step.evidence.basis.map((b, i) => (
                          <li key={i}>{b}</li>
                        ))}
                      </ul>
                    ) : null}
                    {step.evidence.citations?.length ? (
                      <div className="ev-cites">
                        {step.evidence.citations.map((c) => (
                          <span key={`${c.marker}-${c.file}`} className="ev-cite" title={c.excerpt}>
                            <Quote size={10} /> {c.marker} {c.file}
                          </span>
                        ))}
                      </div>
                    ) : null}
                    {step.evidence.confidence ? (
                      <div className="ev-conf">
                        置信度：
                        {step.evidence.confidence === 'high' ? '高' : step.evidence.confidence === 'medium' ? '中' : '低'}
                      </div>
                    ) : null}
                  </dd>
                </div>
              ) : null}
              {step.detail ? (
                <div className="row">
                  <dt>结果</dt>
                  <dd style={{ whiteSpace: 'pre-wrap' }}>{step.detail}</dd>
                </div>
              ) : null}
              <div className="row">
                <dt>耗时</dt>
                <dd className="inline-flex items-center gap-1">
                  <Timer size={12} />
                  {step.durationMs != null ? `${(step.durationMs / 1000).toFixed(1)} 秒` : '未记录'}
                </dd>
              </div>
              <div className="row">
                <dt>成本</dt>
                <dd className="inline-flex items-center gap-1">
                  <Coins size={12} />
                  {step.costCny != null ? `¥${step.costCny.toFixed(3)}` : '本次未产生费用'}
                </dd>
              </div>
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}

export type FeedbackVerdict = 'accepted' | 'corrected' | 'rejected';

/**
 * 时间线内联交付物（Issue #4）：折叠显示标题/摘要/字数，展开看正文与引用，
 * 底部可直接采纳 / 修正 / 点踩，反馈定位到该交付物。
 */
export function InlineDeliverable({
  deliverable,
  feedback,
  onFeedback,
  disabled,
}: {
  deliverable: Deliverable;
  feedback?: FeedbackVerdict | null;
  onFeedback: (verdict: FeedbackVerdict, correction?: string) => void;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const [correction, setCorrection] = useState('');
  const preview = deliverable.content
    .replace(/[#>*_`\-[\]()]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120);

  return (
    <div className={cn('inline-deliv', feedback && 'is-feedback')}>
      <button type="button" className="inline-deliv-head" onClick={() => setOpen((v) => !v)} aria-expanded={open}>
        <span className="inline-deliv-ic">
          <FileText size={14} />
        </span>
        <span className="min-w-0 flex-1 text-left">
          <span className="inline-deliv-title">{deliverable.title}</span>
          <span className="inline-deliv-preview">{preview || '（空交付物）'}</span>
        </span>
        <span className="inline-deliv-meta mono">{deliverable.content.length} 字符</span>
        <ChevronDown size={14} className={cn('muted transition-transform', open && 'rotate-180')} />
      </button>
      {open ? (
        <div className="inline-deliv-body">
          <Markdown text={deliverable.content} />
        </div>
      ) : null}
      <div className="inline-deliv-foot">
        {feedback ? (
          <Pill tone={feedback === 'accepted' ? 'success' : feedback === 'corrected' ? 'warning' : 'danger'}>
            {feedback === 'accepted' ? '已采纳' : feedback === 'corrected' ? '已修正' : '已点踩'}
          </Pill>
        ) : editing ? (
          <div className="w-full">
            <textarea
              className="input h-16 resize-none"
              placeholder="填写修正后的结论或补充说明…"
              value={correction}
              onChange={(e) => setCorrection(e.target.value)}
              aria-label="修正内容"
            />
            <div className="mt-2 flex justify-end gap-2">
              <Button className="btn-sm" onClick={() => setEditing(false)}>
                取消
              </Button>
              <Button
                className="btn-sm"
                variant="primary"
                disabled={disabled || !correction.trim()}
                onClick={() => {
                  onFeedback('corrected', correction.trim());
                  setEditing(false);
                }}
              >
                提交修正
              </Button>
            </div>
          </div>
        ) : (
          <div className="flex items-center gap-1.5">
            <Button className="btn-sm" disabled={disabled} onClick={() => onFeedback('accepted')}>
              <ThumbsUp size={12} /> 采纳
            </Button>
            <Button className="btn-sm" disabled={disabled} onClick={() => setEditing(true)}>
              <PenLine size={12} /> 修正
            </Button>
            <Button className="btn-sm" disabled={disabled} onClick={() => onFeedback('rejected')}>
              <ThumbsDown size={12} /> 点踩
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}

export function ApprovalCard({
  approval,
  onDecide,
  busy,
  resolved,
  decisionComment,
}: {
  approval: ApprovalDto;
  onDecide: (decision: 'approved' | 'rejected', comment: string) => void;
  busy: boolean;
  /** 非空时进入“已决”态：approved → 翡翠，rejected → 红 */
  resolved?: 'approved' | 'rejected' | null;
  decisionComment?: string;
}) {
  const [comment, setComment] = useState('');

  if (resolved) {
    const ok = resolved === 'approved';
    return (
      <div className={cn('approval-card', ok ? 'appr-approved' : 'appr-rejected')} role="status">
        <div className="flex items-center gap-2.5">
          {ok ? (
            <ShieldCheck size={17} style={{ color: 'var(--success)' }} />
          ) : (
            <X size={17} style={{ color: 'var(--danger)' }} />
          )}
          <strong className="text-[15px] font-semibold">{ok ? '已批准，任务继续执行' : '已驳回'}</strong>
          <span className="muted text-[12px] mono ml-auto">审批单 v{approval.version}</span>
        </div>
        <div className="text-[13px] secondary mt-2">
          {approval.actionName}
          {decisionComment ? ` · 意见：${decisionComment}` : ''}
        </div>
      </div>
    );
  }

  const payload = (approval.actionPayload ?? {}) as Record<string, unknown>;
  const isPlan = payload.plan === true;
  const planText = typeof payload.summary === 'string' ? payload.summary : '';

  return (
    <div className="approval-card mt-4">
      <div className="flex items-center gap-2.5 mb-2">
        <ShieldAlert size={17} style={{ color: 'var(--warning)' }} />
        <strong className="text-[15px] font-semibold">{isPlan ? '确认执行计划' : '需要人工审批'}</strong>
        <Pill tone="warning">{isPlan ? '询问模式' : approval.riskLevel === 'high' ? '高风险' : '中风险'}</Pill>
        <span className="muted text-[12px] ml-auto">审批单 v{approval.version}</span>
      </div>
      <div className="text-[13.5px] secondary">
        {isPlan ? '计划：' : '拟执行动作：'}
        <strong style={{ color: 'var(--text-primary)' }}>{approval.actionName}</strong>
      </div>
      <div className="text-[12px] muted mt-1">目标系统：{approval.targetSystem}</div>
      {isPlan && planText ? <pre className="approval-plan">{planText}</pre> : null}
      <p className="text-[12px] muted mt-1.5 leading-relaxed">
        {isPlan ? (
          <>
            这是询问模式下的执行计划，任务已挂起（<span className="mono">SUSPENDED_WAITING_APPROVAL</span>
            ），尚未开始执行。确认后按 SOP 推进；其中任何高风险写回仍会再次单独审批，驳回则终止并保留已有交付物。
          </>
        ) : (
          <>
            该动作命中 Manifest 的高风险边界，任务已挂起（<span className="mono">SUSPENDED_WAITING_APPROVAL</span>
            ），不会继续写入。批准后从检查点恢复并回写，驳回则终止并保留交付物。
          </>
        )}
      </p>
      <textarea
        className="input mt-3 h-16 resize-none"
        placeholder="驳回时请填写理由（可选）"
        value={comment}
        onChange={(e) => setComment(e.target.value)}
        aria-label="审批意见"
      />
      <div className="mt-3 flex items-center gap-2.5">
        <Button variant="success" disabled={busy} onClick={() => onDecide('approved', comment)}>
          <Check size={14} /> {isPlan ? '确认计划并执行' : '批准并继续'}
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
  disabled,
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
  onExport,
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
              i === active ? 'font-semibold' : 'muted',
            )}
            style={{
              background: i === active ? 'var(--accent-soft)' : 'transparent',
              color: i === active ? 'var(--accent)' : undefined,
            }}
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
          <div className="px-4 py-3">
            <Markdown text={doc.content} />
          </div>
        </div>
        {doc.citations?.length ? (
          <div className="mt-3 border-t pt-2.5" style={{ borderColor: 'var(--border)' }}>
            <div className="text-[11.5px] font-semibold secondary mb-1.5 inline-flex items-center gap-1">
              <Quote size={12} /> 原文溯源
            </div>
            {doc.citations.map((c) => (
              <div key={c.marker} className="text-[11.5px] muted mb-1">
                <span className="mono" style={{ color: 'var(--accent)' }}>
                  {c.marker}
                </span>{' '}
                {c.file}：{c.excerpt}…
              </div>
            ))}
          </div>
        ) : null}
      </div>
    </div>
  );
}
