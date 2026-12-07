import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  CheckCircle2,
  FileCheck2,
  Gauge,
  Lock,
  Pencil,
  ShieldAlert,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import type { AssetReview } from '@agentdesk/shared-types';
import { adminApi } from '../lib/api/endpoints';
import { qk } from '../hooks/queries';
import { useAuthStore } from '../store/auth';
import { toast } from '../store/ui';
import { ApiError } from '../lib/api/client';
import { evaluatePromotionGate } from '../lib/asset-gate';
import { validateDecision, validateQuotaBudget } from '../lib/validation';
import { formatCny, formatDateTime } from '../lib/format';
import { Card, CardBody, CardHeader } from '../components/ui/Card';
import { Button } from '../components/ui/Button';
import { Pill } from '../components/ui/Pill';
import { Segmented } from '../components/ui/Segmented';
import { Overlay } from '../components/ui/Overlay';
import { ProgressBar } from '../components/ui/Progress';
import { EmptyState, ErrorState, InlineError, LoadingBlock } from '../components/ui/States';
import { cn } from '../lib/cn';

const ASSET_TYPE_LABEL: Record<AssetReview['assetType'], string> = {
  ai_employee: 'AI 员工',
  skill: 'Skill',
  mcp_tool: 'MCP 工具',
};

function scanPill(status: string | undefined) {
  if (status === 'passed') return <Pill tone="success">静态扫描 passed</Pill>;
  if (status === 'failed') return <Pill tone="danger">静态扫描 failed</Pill>;
  if (status === 'pending') return <Pill tone="warning">静态扫描 pending</Pill>;
  return <Pill tone="muted">未提供扫描结果</Pill>;
}

function ReviewCard({
  review,
  onDecide,
}: {
  review: AssetReview;
  onDecide: (review: AssetReview, decision: 'approved' | 'rejected') => void;
}) {
  const gate = evaluatePromotionGate(review);
  const ratePct = review.evalPassRate === null ? null : review.evalPassRate * 100;
  const gateId = `gate-${review.id}`;

  return (
    <div
      className="rounded-[10px] px-3.5 py-3 flex flex-col gap-2.5"
      style={{ background: 'var(--bg-subtle)', border: '1px solid var(--border)' }}
    >
      <div className="flex justify-between items-start flex-wrap gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <Pill tone="accent">{ASSET_TYPE_LABEL[review.assetType]}</Pill>
            <strong className="text-[13px]">
              {review.assetName}{' '}
              <span className="mono text-[11.5px] text-secondary">v{review.assetVersion}</span>
            </strong>
            <Pill tone={review.targetVisibility === 'company' ? 'warning' : 'muted'}>
              {review.targetVisibility === 'company' ? '申请公司认证' : '发布至部门共享'}
            </Pill>
            <Pill tone={review.status === 'approved' ? 'success' : review.status === 'rejected' ? 'danger' : 'muted'}>
              {review.status === 'approved'
                ? '已批准'
                : review.status === 'rejected'
                  ? '已驳回'
                  : '待审核'}
            </Pill>
          </div>
          <div className="text-[11.5px] text-secondary mt-1">
            {review.submitterName} · 提交于 {formatDateTime(review.createdAt)} · assetId{' '}
            <span className="mono">{review.assetId}</span>
          </div>
        </div>

        {review.status === 'pending' ? (
          <div className="flex items-center gap-2">
            <Button
              variant="success-soft"
              size="sm"
              disabled={!gate.allowed}
              aria-describedby={!gate.allowed ? gateId : undefined}
              onClick={() => onDecide(review, 'approved')}
              icon={<CheckCircle2 size={12} />}
            >
              批准发布
            </Button>
            <Button
              variant="danger-soft"
              size="sm"
              onClick={() => onDecide(review, 'rejected')}
              icon={<XCircle size={12} />}
            >
              驳回
            </Button>
          </div>
        ) : (
          <div className="flex items-center gap-2 max-w-[320px]">
            <Pill tone={review.status === 'approved' ? 'success' : 'danger'}>
              {review.status === 'approved' ? '✓ 已批准发布' : '✕ 已驳回'}
            </Pill>
            {review.reviewComment ? (
              <span className="text-[11px] text-faint truncate" title={review.reviewComment}>
                {review.reviewComment}
              </span>
            ) : null}
          </div>
        )}
      </div>

      <div className="grid gap-2" style={{ gridTemplateColumns: 'minmax(0, 1.2fr) minmax(0, 1fr)' }}>
        <div>
          <div className="flex items-center justify-between text-[11px] mb-1">
            <span className="text-faint">黄金评测集通过率</span>
            <span className="mono font-semibold">
              {ratePct === null ? '未评测' : `${ratePct.toFixed(1)}%`}
              <span className="text-faint font-normal"> / 门槛 85%</span>
            </span>
          </div>
          <ProgressBar
            value={ratePct ?? 0}
            label={`${review.assetName} 评测通过率`}
            tone={
              ratePct === null ? 'accent' : ratePct >= 85 ? 'success' : 'danger'
            }
            height={6}
          />
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          {scanPill(review.securityScanStatus)}
          <Pill tone="muted">
            <Gauge size={10} aria-hidden="true" />
            门禁仅约束公司认证
          </Pill>
        </div>
      </div>

      {review.status === 'pending' && !gate.allowed ? (
        <div
          id={gateId}
          className="flex items-start gap-1.5 text-[11.5px] rounded-md px-2 py-1.5"
          style={{ background: 'var(--warning-soft)', color: 'var(--warning)' }}
        >
          <Lock size={12} className="mt-0.5 shrink-0" aria-hidden="true" />
          <span>
            批准按钮已置灰：{gate.reasons.join('；')}。修正后可重新提交审批。
          </span>
        </div>
      ) : review.targetVisibility === 'company' && review.status === 'pending' ? (
        <div className="text-[10.5px] text-faint flex items-center gap-1.5">
          <ShieldCheck size={11} style={{ color: 'var(--success)' }} aria-hidden="true" />
          已满足公司认证门禁：评测 ≥85% 且静态扫描 passed。
        </div>
      ) : null}
    </div>
  );
}

function DecisionDialog({
  target,
  onClose,
}: {
  target: { review: AssetReview; decision: 'approved' | 'rejected' } | null;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const [comment, setComment] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [apiError, setApiError] = useState<string | null>(null);

  useEffect(() => {
    setComment('');
    setError(null);
    setApiError(null);
  }, [target?.review.id, target?.decision]);

  const mutation = useMutation({
    mutationFn: () =>
      adminApi.decideAsset(target?.review.id as string, target?.decision ?? 'approved', comment.trim()),
    onSuccess: (review) => {
      toast(`已${review.status === 'approved' ? '批准' : '驳回'}「${review.assetName}」`, review.status === 'approved' ? 'success' : 'info');
      void queryClient.invalidateQueries({ queryKey: ['assets'] });
      void queryClient.invalidateQueries({ queryKey: qk.overview });
      void queryClient.invalidateQueries({ queryKey: ['audit'] });
      setComment('');
      setError(null);
      onClose();
    },
    onError: (err) => {
      setApiError(err instanceof ApiError ? err.message : '审核操作失败');
    },
  });

  const gate = target ? evaluatePromotionGate(target.review) : null;

  function submit() {
    if (!target) return;
    const validation = validateDecision(target.decision, comment);
    setError(validation);
    if (validation) return;
    setApiError(null);
    mutation.mutate();
  }

  return (
    <Overlay
      open={Boolean(target)}
      onClose={() => {
        if (!mutation.isPending) {
          setComment('');
          setError(null);
          setApiError(null);
          onClose();
        }
      }}
      title={target?.decision === 'approved' ? '确认批准资产发布' : '驳回资产发布申请'}
      subtitle={target ? `${ASSET_TYPE_LABEL[target.review.assetType]} · ${target.review.assetName} v${target.review.assetVersion}` : undefined}
      maxWidth={480}
      footer={
        <div className="flex justify-end gap-2 ml-auto">
          <Button variant="surface" onClick={onClose} disabled={mutation.isPending}>
            取消
          </Button>
          <Button
            variant={target?.decision === 'approved' ? 'primary' : 'danger-soft'}
            onClick={submit}
            loading={mutation.isPending}
          >
            {target?.decision === 'approved' ? '确认批准' : '确认驳回'}
          </Button>
        </div>
      }
    >
      {apiError ? <InlineError message={apiError} /> : null}

      {target?.decision === 'approved' && gate ? (
        <div className="flex flex-col gap-1.5">
          {gate.checks.map((check) => (
            <div key={check.label} className="flex items-center justify-between text-[11.5px]">
              <span className="inline-flex items-center gap-1.5">
                {check.passed ? (
                  <CheckCircle2 size={12} style={{ color: 'var(--success)' }} aria-hidden="true" />
                ) : (
                  <ShieldAlert size={12} style={{ color: 'var(--danger)' }} aria-hidden="true" />
                )}
                {check.label}
              </span>
              <span className={cn('mono', check.passed ? 'text-secondary' : 'text-danger')}>
                {check.detail}
              </span>
            </div>
          ))}
          <div className="text-[10.5px] text-faint">
            批准后资产将进入 {target.review.targetVisibility === 'company' ? '公司认证' : '部门共享'} 可见范围。
          </div>
        </div>
      ) : null}

      <div>
        <label className="field-label" htmlFor="decision-comment">
          审核意见 {target?.decision === 'rejected' ? <span style={{ color: 'var(--danger)' }}>*</span> : '（可选）'}
        </label>
        <textarea
          id="decision-comment"
          className="textarea"
          rows={3}
          value={comment}
          placeholder={
            target?.decision === 'rejected'
              ? '说明驳回原因，例如：静态扫描发现未声明的外部网络调用…'
              : '补充审批说明（可选）'
          }
          onChange={(e) => setComment(e.target.value)}
          aria-invalid={error ? true : undefined}
        />
        {error ? (
          <p className="field-error" role="alert">
            {error}
          </p>
        ) : null}
      </div>

      {target?.decision === 'rejected' ? (
        <div className="flex items-start gap-1.5 text-[11.5px]" style={{ color: 'var(--warning)' }}>
          <AlertTriangle size={12} className="mt-0.5" aria-hidden="true" />
          驳回后提交人需修复问题并重新提交审核。
        </div>
      ) : null}
    </Overlay>
  );
}

function QuotaDialog({
  target,
  onClose,
}: {
  target: { id: string; name: string; budget: number } | null;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const [value, setValue] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [apiError, setApiError] = useState<string | null>(null);

  useEffect(() => {
    setValue(target ? String(target.budget) : '');
    setError(null);
    setApiError(null);
  }, [target?.id, target?.budget]);

  const mutation = useMutation({
    mutationFn: () => adminApi.updateQuota(target?.id as string, Number(value)),
    onSuccess: (quota) => {
      toast(`${quota.name} 月度预算已更新为 ${formatCny(quota.monthlyBudgetCny, 0)}`, 'success');
      void queryClient.invalidateQueries({ queryKey: qk.quotas });
      void queryClient.invalidateQueries({ queryKey: ['audit'] });
      onClose();
    },
    onError: (err) => setApiError(err instanceof ApiError ? err.message : '预算更新失败'),
  });

  function submit() {
    const validation = validateQuotaBudget(value);
    setError(validation);
    if (validation) return;
    setApiError(null);
    mutation.mutate();
  }

  return (
    <Overlay
      open={Boolean(target)}
      onClose={() => {
        if (!mutation.isPending) onClose();
      }}
      title="调整部门月度预算"
      subtitle={target?.name}
      maxWidth={400}
      footer={
        <div className="flex justify-end gap-2 ml-auto">
          <Button variant="surface" onClick={onClose} disabled={mutation.isPending}>
            取消
          </Button>
          <Button variant="primary" onClick={submit} loading={mutation.isPending}>
            保存预算
          </Button>
        </div>
      }
    >
      {apiError ? <InlineError message={apiError} /> : null}
      <div>
        <label className="field-label" htmlFor="quota-budget">
          月度预算（CNY）
        </label>
        <input
          id="quota-budget"
          className="input mono"
          inputMode="decimal"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          aria-invalid={error ? true : undefined}
          placeholder={target ? String(target.budget) : ''}
        />
        {error ? (
          <p className="field-error" role="alert">
            {error}
          </p>
        ) : (
          <p className="field-hint">用于 LiteLLM 网关配额控制；超限部门将被标记为降级。</p>
        )}
      </div>
    </Overlay>
  );
}

export function AssetsPage() {
  const queryClient = useQueryClient();
  const user = useAuthStore((s) => s.user);
  const isPlatformAdmin = user?.role === 'platform_admin';

  const [status, setStatus] = useState<'all' | AssetReview['status']>('pending');
  const [decisionTarget, setDecisionTarget] = useState<{
    review: AssetReview;
    decision: 'approved' | 'rejected';
  } | null>(null);
  const [quotaTarget, setQuotaTarget] = useState<{
    id: string;
    name: string;
    budget: number;
  } | null>(null);

  const assetsQuery = useQuery({
    queryKey: qk.assets(status === 'all' ? undefined : status),
    queryFn: () => adminApi.assets(status === 'all' ? undefined : status),
  });
  const quotasQuery = useQuery({ queryKey: qk.quotas, queryFn: adminApi.quotas });

  const reviews = assetsQuery.data ?? [];
  const quotas = quotasQuery.data ?? [];
  const pendingCount = reviews.filter((r) => r.status === 'pending').length;
  const blockedCount = reviews.filter(
    (r) => r.status === 'pending' && !evaluatePromotionGate(r).allowed,
  ).length;

  return (
    <>
      <Card>
        <CardHeader
          title="待审核资产队列"
          description="公司认证强制校验黄金评测集通过率（≥85%）与静态安全扫描；服务端会二次校验并返回 409"
          actions={
            <div className="flex items-center gap-2 flex-wrap">
              <Pill tone="muted">
                {pendingCount} 项待审 · {blockedCount} 项未过门禁
              </Pill>
              <Segmented
                ariaLabel="按审核状态筛选"
                value={status}
                onChange={setStatus}
                options={[
                  { value: 'pending', label: '待审核' },
                  { value: 'approved', label: '已批准' },
                  { value: 'rejected', label: '已驳回' },
                  { value: 'all', label: '全部' },
                ]}
              />
            </div>
          }
        />
        <CardBody className="flex flex-col gap-2.5">
          {assetsQuery.isLoading ? (
            <LoadingBlock rows={5} label="正在加载资产审核队列" />
          ) : assetsQuery.isError ? (
            <ErrorState
              message={
                assetsQuery.error instanceof Error
                  ? assetsQuery.error.message
                  : '无法读取资产审核队列'
              }
              onRetry={() => void assetsQuery.refetch()}
            />
          ) : reviews.length === 0 ? (
            <EmptyState
              icon={<FileCheck2 size={18} />}
              title="当前筛选下没有资产"
              description="切换状态筛选查看其他审批记录。"
              compact
            />
          ) : (
            reviews.map((review) => (
              <ReviewCard key={review.id} review={review} onDecide={(r, d) => setDecisionTarget({ review: r, decision: d })} />
            ))
          )}
        </CardBody>
      </Card>

      <Card>
        <CardHeader
          title="部门 LiteLLM 月度预算配额"
          description="超限部门将被网关降级为受限模型；预算调整写入审计日志"
          actions={<Pill tone="muted">共 {quotas.length} 个部门</Pill>}
        />
        <CardBody className="flex flex-col gap-3.5">
          {quotasQuery.isLoading ? (
            <LoadingBlock rows={4} label="正在加载部门配额" />
          ) : quotasQuery.isError ? (
            <ErrorState
              message={
                quotasQuery.error instanceof Error ? quotasQuery.error.message : '无法读取部门配额'
              }
              onRetry={() => void quotasQuery.refetch()}
            />
          ) : quotas.length === 0 ? (
            <EmptyState title="暂无部门配额" compact />
          ) : (
            quotas.map((quota) => {
              const pct = quota.monthlyBudgetCny > 0 ? (quota.usedCny / quota.monthlyBudgetCny) * 100 : 0;
              return (
                <div key={quota.id}>
                  <div className="flex justify-between items-center text-[12px] mb-1.5 gap-2 flex-wrap">
                    <div className="flex items-center gap-2">
                      <strong>{quota.name}</strong>
                      <span className="mono text-[10px] text-faint">{quota.code}</span>
                      <Pill tone="muted">{quota.memberCount} 人</Pill>
                      {quota.degraded ? (
                        <Pill tone="danger" title="已超出月度预算，模型调用被降级">
                          <AlertTriangle size={10} aria-hidden="true" />
                          已降级
                        </Pill>
                      ) : pct >= 90 ? (
                        <Pill tone="warning">接近上限</Pill>
                      ) : null}
                    </div>
                    <div className="flex items-center gap-3">
                      <span className="mono text-[11.5px]">
                        {formatCny(quota.usedCny, 0)} / {formatCny(quota.monthlyBudgetCny, 0)}（
                        {Math.round(pct)}%）
                      </span>
                      {isPlatformAdmin ? (
                        <Button
                          variant="ghost"
                          size="sm"
                          icon={<Pencil size={11} />}
                          onClick={() =>
                            setQuotaTarget({
                              id: quota.id,
                              name: quota.name,
                              budget: quota.monthlyBudgetCny,
                            })
                          }
                          aria-label={`调整 ${quota.name} 月度预算`}
                        >
                          调整
                        </Button>
                      ) : (
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled
                          icon={<Lock size={11} />}
                          title="仅平台管理员可调整部门预算"
                        >
                          仅平台管理员
                        </Button>
                      )}
                    </div>
                  </div>
                  <ProgressBar
                    value={pct}
                    label={`${quota.name} 月度预算使用率`}
                    tone={quota.degraded ? 'danger' : pct >= 80 ? 'warning' : 'accent'}
                  />
                </div>
              );
            })
          )}
        </CardBody>
      </Card>

      <DecisionDialog
        target={decisionTarget}
        onClose={() => {
          setDecisionTarget(null);
          void queryClient.invalidateQueries({ queryKey: ['assets'] });
        }}
      />
      <QuotaDialog target={quotaTarget} onClose={() => setQuotaTarget(null)} />
    </>
  );
}
