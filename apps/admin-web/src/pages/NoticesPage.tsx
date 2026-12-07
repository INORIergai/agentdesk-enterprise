import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  CheckCircle2,
  Megaphone,
  Monitor,
  RotateCcw,
  Send,
} from 'lucide-react';
import type { BroadcastNotice, NoticeDisplay } from '@agentdesk/shared-types';
import { adminApi } from '../lib/api/endpoints';
import { qk } from '../hooks/queries';
import { toast } from '../store/ui';
import { ApiError } from '../lib/api/client';
import { validateNotice, toIsoOrNull } from '../lib/validation';
import { formatDateTime, formatInt, readRate } from '../lib/format';
import { Card, CardBody, CardHeader } from '../components/ui/Card';
import { Button } from '../components/ui/Button';
import { Pill } from '../components/ui/Pill';
import { Segmented } from '../components/ui/Segmented';
import { Checkbox, SelectField, Switch } from '../components/ui/Field';
import { ConfirmDialog } from '../components/ui/ConfirmDialog';
import { ProgressBar } from '../components/ui/Progress';
import { EmptyState, ErrorState, InlineError, LoadingBlock } from '../components/ui/States';

const DISPLAY_LABEL: Record<NoticeDisplay, string> = {
  banner: '顶部全局横幅',
  modal: '强提醒弹窗',
  tray: 'Windows 系统托盘通知',
};

const SEVERITY_LABEL = {
  info: '普通通知',
  warning: '维护预警',
  critical: '紧急安全公告',
} as const;

const STATUS_LABEL: Record<BroadcastNotice['status'], string> = {
  active: '生效中',
  recalled: '已撤回',
  expired: '已过期',
};

function severityColor(severity: 'info' | 'warning' | 'critical'): string {
  return severity === 'critical'
    ? 'var(--danger)'
    : severity === 'warning'
      ? 'var(--warning)'
      : 'var(--accent)';
}

function severitySoft(severity: 'info' | 'warning' | 'critical'): string {
  return severity === 'critical'
    ? 'var(--danger-soft)'
    : severity === 'warning'
      ? 'var(--warning-soft)'
      : 'var(--accent-soft)';
}

function NoticePreview({
  title,
  content,
  displayType,
  severity,
}: {
  title: string;
  content: string;
  displayType: NoticeDisplay;
  severity: 'info' | 'warning' | 'critical';
}) {
  const color = severityColor(severity);
  const soft = severitySoft(severity);
  const t = title || '（请输入通知标题）';
  const c = content || '通知正文预览将在此实时显示…';

  return (
    <div className="win-mockup">
      <div className="win-titlebar">
        <span>AgentDesk Enterprise · Windows 11</span>
        <span className="mono" aria-hidden="true">
          ─　□　✕
        </span>
      </div>

      {displayType === 'banner' ? (
        <>
          <div
            className="px-3 py-2 flex items-center justify-between gap-2 text-[11.5px]"
            style={{ background: soft, borderBottom: `1px solid ${color}` }}
          >
            <div className="flex items-center gap-1.5 min-w-0">
              <span className="pill" style={{ background: color, color: '#fff', fontSize: 10 }}>
                {SEVERITY_LABEL[severity]}
              </span>
              <strong className="truncate">{t}</strong>
            </div>
            <span className="text-faint" aria-hidden="true">
              ✕
            </span>
          </div>
          <div className="flex-1 p-4 text-faint text-[11.5px]">
            <div className="mb-2 font-semibold text-secondary">SF/DX 课题初审员 · 工作台</div>
            <div className="h-2.5 w-[65%] rounded skeleton mb-1.5" />
            <div className="h-2.5 w-[45%] rounded skeleton" />
            <div className="mt-4 text-[10.5px] text-faint">通知正文：{c}</div>
          </div>
        </>
      ) : displayType === 'modal' ? (
        <div
          className="flex-1 flex items-center justify-center p-4"
          style={{ background: 'rgba(15,23,42,0.35)' }}
        >
          <div
            className="w-full max-w-[300px] rounded-[10px] overflow-hidden"
            style={{
              background: 'var(--bg-surface)',
              border: `1px solid ${color}`,
              boxShadow: 'var(--shadow-md)',
            }}
          >
            <div
              className="px-3 py-2.5 font-bold text-[12px]"
              style={{ background: soft, color }}
            >
              {SEVERITY_LABEL[severity]} · {t}
            </div>
            <div className="p-3 text-[11.5px] text-secondary whitespace-pre-wrap break-words">
              {c}
            </div>
            <div
              className="px-3 py-2 text-right"
              style={{ borderTop: '1px solid var(--border)' }}
            >
              <span className="btn btn-primary btn-sm">我知道了</span>
            </div>
          </div>
        </div>
      ) : (
        <div className="flex-1 relative p-3.5">
          <div className="text-[11px] text-faint">Windows 11 桌面右下角系统托盘区域</div>
          <div
            className="absolute right-3 bottom-3 w-[270px] rounded-[9px] px-3 py-2.5"
            style={{
              background: 'var(--bg-surface)',
              border: '1px solid var(--border-strong)',
              borderLeft: `4px solid ${color}`,
              boxShadow: 'var(--shadow-md)',
            }}
          >
            <div className="text-[10.5px] text-faint mb-0.5">
              AgentDesk Enterprise · 刚刚
            </div>
            <div className="font-bold text-[12px] mb-0.5 truncate">{t}</div>
            <div
              className="text-[11px] text-secondary"
              style={{
                display: '-webkit-box',
                WebkitLineClamp: 2,
                WebkitBoxOrient: 'vertical',
                overflow: 'hidden',
              }}
            >
              {c}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export function NoticesPage() {
  const queryClient = useQueryClient();
  const noticesQuery = useQuery({ queryKey: qk.notices, queryFn: adminApi.notices });
  const quotasQuery = useQuery({ queryKey: qk.quotas, queryFn: adminApi.quotas });

  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [displayType, setDisplayType] = useState<NoticeDisplay>('banner');
  const [severity, setSeverity] = useState<'info' | 'warning' | 'critical'>('info');
  const [targetScope, setTargetScope] = useState<'all' | 'departments'>('all');
  const [deptIds, setDeptIds] = useState<string[]>([]);
  const [expiresAt, setExpiresAt] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [lastResult, setLastResult] = useState<BroadcastNotice | null>(null);
  const [recallTarget, setRecallTarget] = useState<BroadcastNotice | null>(null);
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'recalled'>('all');

  const departments = useMemo(
    () => (quotasQuery.data ?? []).map((q) => ({ id: q.id, name: q.name, members: q.memberCount })),
    [quotasQuery.data],
  );

  const createMutation = useMutation({
    mutationFn: () =>
      adminApi.createNotice({
        title: title.trim(),
        content: content.trim(),
        displayType,
        severity,
        targetScope,
        targetDeptIds: targetScope === 'departments' ? deptIds : [],
        expiresAt: toIsoOrNull(expiresAt),
      }),
    onSuccess: (notice) => {
      setLastResult(notice);
      toast(`通知已送达 ${notice.deliveredCount ?? 0}/${notice.targetCount ?? 0} 台客户端`, 'success');
      setTitle('');
      setContent('');
      setExpiresAt('');
      setErrors({});
      void queryClient.invalidateQueries({ queryKey: qk.notices });
      void queryClient.invalidateQueries({ queryKey: qk.overview });
      void queryClient.invalidateQueries({ queryKey: ['audit'] });
    },
    onError: (err) => {
      toast(err instanceof ApiError ? err.message : '通知推送失败', 'danger');
    },
  });

  const recallMutation = useMutation({
    mutationFn: (notice: BroadcastNotice) => adminApi.recallNotice(notice.id),
    onSuccess: (notice) => {
      toast(`已撤回通知「${notice.title}」`, 'success');
      setRecallTarget(null);
      void queryClient.invalidateQueries({ queryKey: qk.notices });
      void queryClient.invalidateQueries({ queryKey: ['audit'] });
    },
    onError: (err) => toast(err instanceof ApiError ? err.message : '撤回失败', 'danger'),
  });

  function submit() {
    const nextErrors = validateNotice({
      title,
      content,
      displayType,
      severity,
      targetScope,
      targetDeptIds: deptIds,
      expiresAt,
    });
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length > 0) return;
    createMutation.mutate();
  }

  const notices = noticesQuery.data ?? [];
  const filtered = notices.filter((n) => {
    if (statusFilter === 'all') return true;
    if (statusFilter === 'active') return n.status === 'active';
    return n.status === 'recalled' || n.status === 'expired';
  });

  return (
    <>
      <div className="split-col">
        <Card>
          <CardHeader
            title="撰写全员客户端通知"
            description="通过 /ws/client 实时推送；离线客户端上线后从 /client/notices/pending 拉取"
            actions={<Pill tone="accent">WebSocket 实时送达</Pill>}
          />
          <CardBody className="flex flex-col gap-3">
            {createMutation.isError ? (
              <InlineError
                message={
                  createMutation.error instanceof Error
                    ? createMutation.error.message
                    : '通知推送失败'
                }
              />
            ) : null}

            <div>
              <label className="field-label" htmlFor="notice-title">
                通知标题 <span style={{ color: 'var(--danger)' }}>*</span>
              </label>
              <input
                id="notice-title"
                className="input"
                value={title}
                maxLength={80}
                placeholder="例如：本周六 02:00 内网 LiteLLM 网关例行升级通知"
                aria-invalid={errors.title ? true : undefined}
                onChange={(e) => setTitle(e.target.value)}
              />
              <div className="flex justify-between">
                {errors.title ? (
                  <p className="field-error" role="alert">
                    {errors.title}
                  </p>
                ) : (
                  <span />
                )}
                <span className="text-[10.5px] text-faint mt-1">{title.length}/60</span>
              </div>
            </div>

            <div>
              <label className="field-label" htmlFor="notice-content">
                通知正文 <span style={{ color: 'var(--danger)' }}>*</span>
              </label>
              <textarea
                id="notice-content"
                className="textarea"
                rows={3}
                value={content}
                maxLength={520}
                placeholder="说明影响范围、时间窗口与员工需要采取的动作…"
                aria-invalid={errors.content ? true : undefined}
                onChange={(e) => setContent(e.target.value)}
              />
              <div className="flex justify-between">
                {errors.content ? (
                  <p className="field-error" role="alert">
                    {errors.content}
                  </p>
                ) : (
                  <span />
                )}
                <span className="text-[10.5px] text-faint mt-1">{content.length}/500</span>
              </div>
            </div>

            <div className="grid gap-2" style={{ gridTemplateColumns: 'repeat(3, 1fr)' }}>
              <SelectField
                label="展示形式"
                value={displayType}
                onChange={(e) => setDisplayType(e.target.value as NoticeDisplay)}
                options={[
                  { value: 'banner', label: '顶部全局横幅' },
                  { value: 'modal', label: '强提醒弹窗' },
                  { value: 'tray', label: '系统托盘通知' },
                ]}
              />
              <SelectField
                label="重要级别"
                value={severity}
                onChange={(e) =>
                  setSeverity(e.target.value as 'info' | 'warning' | 'critical')
                }
                options={[
                  { value: 'info', label: '普通通知' },
                  { value: 'warning', label: '维护预警' },
                  { value: 'critical', label: '紧急安全公告' },
                ]}
              />
              <SelectField
                label="目标范围"
                value={targetScope}
                onChange={(e) => setTargetScope(e.target.value as 'all' | 'departments')}
                options={[
                  { value: 'all', label: '全员客户端' },
                  { value: 'departments', label: '指定部门' },
                ]}
              />
            </div>

            {targetScope === 'departments' ? (
              <div>
                <span className="field-label">目标部门</span>
                <div className="flex flex-wrap gap-x-4 gap-y-1.5">
                  {departments.map((dept) => (
                    <Checkbox
                      key={dept.id}
                      checked={deptIds.includes(dept.id)}
                      onChange={(checked) =>
                        setDeptIds((prev) =>
                          checked
                            ? [...new Set([...prev, dept.id])]
                            : prev.filter((d) => d !== dept.id),
                        )
                      }
                      label={`${dept.name}（${dept.members} 人）`}
                    />
                  ))}
                </div>
                {errors.targetDeptIds ? (
                  <p className="field-error" role="alert">
                    {errors.targetDeptIds}
                  </p>
                ) : null}
              </div>
            ) : null}

            <div>
              <label className="field-label" htmlFor="notice-expire">
                过期时间（可选）
              </label>
              <input
                id="notice-expire"
                type="datetime-local"
                className="input"
                value={expiresAt}
                aria-invalid={errors.expiresAt ? true : undefined}
                onChange={(e) => setExpiresAt(e.target.value)}
              />
              {errors.expiresAt ? (
                <p className="field-error" role="alert">
                  {errors.expiresAt}
                </p>
              ) : null}
            </div>

            <div
              className="flex items-center justify-between rounded-lg px-2.5 py-2"
              style={{ background: 'var(--bg-subtle)' }}
            >
              <span className="text-[12px]">离线客户端上线后自动补发</span>
              <Switch checked disabled label="离线客户端上线后自动补发（由客户端拉取待读通知实现）" onChange={() => undefined} />
            </div>

            {createMutation.isPending ? (
              <div
                className="rounded-lg px-3 py-2.5 text-[12px]"
                style={{ background: 'var(--accent-soft)' }}
                role="status"
              >
                <div className="flex justify-between mb-1">
                  <span>正在通过 WebSocket 推送至在线客户端…</span>
                </div>
                <ProgressBar value={70} label="通知推送进行中" height={6} />
              </div>
            ) : null}

            {lastResult ? (
              <div
                className="rounded-lg px-3 py-2.5 text-[12px]"
                style={{
                  background: 'var(--success-soft)',
                  border: '1px solid rgba(4,120,87,0.25)',
                }}
                role="status"
              >
                <div className="flex items-center gap-1.5 font-semibold" style={{ color: 'var(--success)' }}>
                  <CheckCircle2 size={13} aria-hidden="true" />
                  已推送「{lastResult.title}」
                </div>
                <div className="text-[11px] text-secondary mt-1 mono">
                  送达 {formatInt(lastResult.deliveredCount)}/{formatInt(lastResult.targetCount)} · 已读{' '}
                  {formatInt(lastResult.readCount)}
                </div>
                <ProgressBar
                  value={
                    lastResult.targetCount
                      ? ((lastResult.deliveredCount ?? 0) / lastResult.targetCount) * 100
                      : 0
                  }
                  label="通知送达进度"
                  height={5}
                  className="mt-1.5"
                />
              </div>
            ) : null}

            <Button
              variant="primary"
              onClick={submit}
              loading={createMutation.isPending}
              icon={<Send size={13} />}
              className="w-full"
              style={{ padding: '9px' }}
            >
              立即推送至客户端
            </Button>
          </CardBody>
        </Card>

        <Card className="flex flex-col">
          <CardHeader
            title="员工 Windows 桌面端实时预览"
            description="预览随表单与展示形式实时变化"
            actions={<Pill tone="muted">{DISPLAY_LABEL[displayType]}</Pill>}
          />
          <CardBody className="flex-1 flex flex-col justify-center">
            <NoticePreview
              title={title}
              content={content}
              displayType={displayType}
              severity={severity}
            />
            <div className="flex items-center gap-2 mt-3 text-[10.5px] text-faint">
              <Monitor size={11} aria-hidden="true" />
              预览仅模拟客户端展示，不代表最终字体渲染。
            </div>
          </CardBody>
        </Card>
      </div>

      <Card>
        <CardHeader
          title="历史通知推送记录"
          description="送达 / 已读统计来自客户端回执"
          actions={
            <Segmented
              ariaLabel="按通知状态筛选"
              value={statusFilter}
              onChange={setStatusFilter}
              options={[
                { value: 'all', label: '全部' },
                { value: 'active', label: '生效中' },
                { value: 'recalled', label: '已撤回' },
              ]}
            />
          }
        />
        {noticesQuery.isLoading ? (
          <LoadingBlock rows={4} label="正在加载通知记录" />
        ) : noticesQuery.isError ? (
          <ErrorState
            message={
              noticesQuery.error instanceof Error
                ? noticesQuery.error.message
                : '无法读取通知记录'
            }
            onRetry={() => void noticesQuery.refetch()}
          />
        ) : filtered.length === 0 ? (
          <EmptyState
            icon={<Megaphone size={18} />}
            title="暂无匹配的通知记录"
            description="调整状态筛选，或在左侧撰写并推送第一条全员通知。"
            compact
          />
        ) : (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>通知标题</th>
                  <th>展示形式 / 级别</th>
                  <th>目标范围</th>
                  <th>送达 / 已读回执</th>
                  <th>发送时间</th>
                  <th>状态 / 操作</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((notice) => {
                  const rate = readRate(notice.readCount, notice.deliveredCount);
                  return (
                    <tr key={notice.id}>
                      <td style={{ maxWidth: 280 }}>
                        <div className="font-semibold">{notice.title}</div>
                        <div className="text-[11px] text-faint truncate max-w-[280px]">
                          {notice.content}
                        </div>
                      </td>
                      <td>
                        <Pill tone="muted">{DISPLAY_LABEL[notice.displayType]}</Pill>{' '}
                        <Pill
                          tone={
                            notice.severity === 'critical'
                              ? 'danger'
                              : notice.severity === 'warning'
                                ? 'warning'
                                : 'accent'
                          }
                        >
                          {SEVERITY_LABEL[notice.severity]}
                        </Pill>
                      </td>
                      <td>
                        {notice.targetScope === 'all'
                          ? '全员客户端'
                          : `指定部门（${notice.targetDeptIds.length}）`}
                      </td>
                      <td className="mono" style={{ minWidth: 170 }}>
                        <div className="text-[11.5px]">
                          已送达 {formatInt(notice.deliveredCount)}/{formatInt(notice.targetCount)} ·
                          已读 {formatInt(notice.readCount)}
                        </div>
                        <div className="flex items-center gap-2 mt-1">
                          <ProgressBar
                            value={
                              notice.targetCount
                                ? ((notice.deliveredCount ?? 0) / notice.targetCount) * 100
                                : 0
                            }
                            label={`${notice.title} 送达进度`}
                            height={4}
                            className="w-[110px]"
                          />
                          <span className="text-[10px] text-faint">
                            {rate === null ? '—' : `${(rate * 100).toFixed(0)}% 已读`}
                          </span>
                        </div>
                      </td>
                      <td className="mono text-[11.5px] text-faint whitespace-nowrap">
                        {formatDateTime(notice.publishedAt)}
                      </td>
                      <td>
                        <div className="flex items-center gap-2">
                          <Pill
                            tone={
                              notice.status === 'active'
                                ? 'success'
                                : notice.status === 'recalled'
                                  ? 'muted'
                                  : 'warning'
                            }
                          >
                            {STATUS_LABEL[notice.status]}
                          </Pill>
                          {notice.status === 'active' ? (
                            <Button
                              variant="danger-soft"
                              size="sm"
                              onClick={() => setRecallTarget(notice)}
                              icon={<RotateCcw size={11} />}
                            >
                              撤回
                            </Button>
                          ) : null}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <ConfirmDialog
        open={Boolean(recallTarget)}
        title="确认撤回通知"
        description={
          <>
            将向在线客户端广播 <span className="mono">notice_recall</span>，并在离线客户端下次上线时停止展示「
            {recallTarget?.title}」。
          </>
        }
        confirmLabel="确认撤回"
        loading={recallMutation.isPending}
        onConfirm={() => {
          if (recallTarget) recallMutation.mutate(recallTarget);
        }}
        onClose={() => {
          if (!recallMutation.isPending) setRecallTarget(null);
        }}
      >
        <div className="flex items-start gap-1.5 text-[11.5px]" style={{ color: 'var(--warning)' }}>
          <AlertTriangle size={12} className="mt-0.5" aria-hidden="true" />
          撤回不可恢复，但历史记录与审计日志会保留。
        </div>
      </ConfirmDialog>
    </>
  );
}
