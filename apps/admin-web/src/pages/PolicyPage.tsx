import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  ArrowUpRight,
  Lock,
  RotateCcw,
  Send,
  ShieldCheck,
  Unlock,
} from 'lucide-react';
import { adminApi } from '../lib/api/endpoints';
import { qk } from '../hooks/queries';
import { useAuthStore } from '../store/auth';
import { usePresenceStore } from '../store/presence';
import { toast } from '../store/ui';
import { isMockEnabled } from '../lib/runtime';
import { ApiError } from '../lib/api/client';
import {
  buildScopeDraft,
  companyLockedFields,
  isDirty,
  isFieldDisabled,
  listToText,
  parseListText,
  POLICY_FIELDS,
  POLICY_GROUPS,
  toggleLock,
  validatePolicy,
  withCompanyLocks,
  type ScopeDraft,
} from '../lib/policy';
import { Card, CardBody, CardHeader } from '../components/ui/Card';
import { Button } from '../components/ui/Button';
import { Pill } from '../components/ui/Pill';
import { Segmented } from '../components/ui/Segmented';
import { SelectField, Switch } from '../components/ui/Field';
import { Overlay } from '../components/ui/Overlay';
import { ProgressBar } from '../components/ui/Progress';
import { ErrorState, LoadingBlock, Spinner } from '../components/ui/States';

interface BroadcastInfo {
  version: number;
  total: number;
  scopeLabel: string;
  lockedCount: number;
}

function BroadcastDialog({
  info,
  onClose,
}: {
  info: BroadcastInfo | null;
  onClose: () => void;
}) {
  const mock = isMockEnabled();
  const [acked, setAcked] = useState(0);
  const [log, setLog] = useState<string[]>([]);
  const [done, setDone] = useState(false);

  useEffect(() => {
    if (!info) return;
    if (!mock) {
      setAcked(info.total);
      setDone(true);
      setLog([
        `[WS] policy_update 已推送至 ${info.total} 台在线客户端`,
        '[SYSTEM] ACK 回执由客户端上报，可在全局审计日志中查看',
      ]);
      return;
    }
    setAcked(0);
    setDone(false);
    setLog([`[WS] 正在向 ${info.total} 台在线客户端广播 Policy v${info.version}...`]);
    let current = 0;
    const timer = window.setInterval(() => {
      current = Math.min(info.total, current + Math.max(4, Math.ceil(info.total / 8)));
      setAcked(current);
      setLog((prev) => [...prev, `[ACK] 已确认 ${current}/${info.total} 台客户端热重载完成`]);
      if (current >= info.total) {
        window.clearInterval(timer);
        setDone(true);
      }
    }, 150);
    return () => window.clearInterval(timer);
  }, [info, mock]);

  const pct = info ? (info.total > 0 ? (acked / info.total) * 100 : 0) : 0;

  return (
    <Overlay
      open={Boolean(info)}
      onClose={onClose}
      title={mock ? 'WebSocket 策略广播（模拟）' : '策略广播已下发'}
      subtitle={info ? `${info.scopeLabel} · 强制锁定 ${info.lockedCount} 项` : undefined}
      maxWidth={460}
      footer={
        <div className="flex justify-end ml-auto">
          <Button variant="primary" onClick={onClose}>
            {done ? '完成' : '关闭'}
          </Button>
        </div>
      }
    >
      {info ? (
        <>
          <div className="flex items-center justify-between gap-3">
            <span className="text-[12px] text-secondary">
              {mock ? '客户端 ACK 确认进度（演示数据）' : '在线客户端广播范围'}
            </span>
            <span className="mono text-[18px] font-bold" style={{ color: 'var(--accent)' }}>
              {acked} / {info.total}
            </span>
          </div>
          <ProgressBar value={pct} label="策略广播 ACK 进度" />
          <div
            className="mono text-[11px] leading-relaxed p-3 rounded-lg h-[104px] overflow-y-auto"
            style={{ background: 'var(--code-bg)', color: 'var(--code-text)' }}
            aria-live="polite"
          >
            {log.map((line, i) => (
              <div key={i}>{line}</div>
            ))}
            {!done ? <div className="opacity-60">…</div> : null}
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            <Pill tone="accent" className="mono">
              Policy v{info.version}
            </Pill>
            {done ? <Pill tone="success">广播完成</Pill> : <Pill tone="warning">广播中</Pill>}
            {!mock ? <Pill tone="muted">真实 WS 事件</Pill> : null}
          </div>
        </>
      ) : null}
    </Overlay>
  );
}

export function PolicyPage() {
  const queryClient = useQueryClient();
  const user = useAuthStore((s) => s.user);
  const presence = usePresenceStore();
  const mock = isMockEnabled();

  const policiesQuery = useQuery({ queryKey: qk.policies, queryFn: adminApi.policies });
  const quotasQuery = useQuery({ queryKey: qk.quotas, queryFn: adminApi.quotas });
  const overviewQuery = useQuery({ queryKey: qk.overview, queryFn: adminApi.overview });

  const [scope, setScope] = useState<'company' | 'department'>('company');
  const [deptId, setDeptId] = useState(user?.departmentId ?? '');
  const [draft, setDraft] = useState<ScopeDraft | null>(null);
  const [listText, setListText] = useState<Record<string, string>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [broadcast, setBroadcast] = useState<BroadcastInfo | null>(null);

  const deptOptions = useMemo(
    () => (quotasQuery.data ?? []).map((q) => ({ value: q.id, label: q.name })),
    [quotasQuery.data],
  );

  useEffect(() => {
    if (!deptId && deptOptions.length > 0) setDeptId(deptOptions[0].value);
  }, [deptId, deptOptions]);

  const records = policiesQuery.data;
  const baseline = useMemo(() => {
    if (!records) return null;
    const raw = buildScopeDraft(
      records,
      scope,
      scope === 'department' ? deptId || null : null,
    );
    return scope === 'department' ? withCompanyLocks(records, raw) : raw;
  }, [records, scope, deptId]);

  const companyLocks = useMemo(() => companyLockedFields(records ?? []), [records]);

  useEffect(() => {
    setDraft(baseline);
    setErrors({});
    if (baseline) {
      const text: Record<string, string> = {};
      POLICY_FIELDS.filter((f) => f.kind === 'list').forEach((f) => {
        text[f.key] = listToText(baseline.policy[f.key]);
      });
      setListText(text);
    }
  }, [baseline]);

  const effectiveQuery = useQuery({
    queryKey: qk.effectivePolicy(scope === 'department' ? deptId : null),
    queryFn: () =>
      adminApi.effectivePolicy(scope === 'department' ? deptId || null : null),
    enabled: Boolean(records),
  });

  const onlineClients =
    presence.onlineClients ?? overviewQuery.data?.onlineClients ?? 0;

  const publishMutation = useMutation({
    mutationFn: async () => {
      if (!draft) throw new Error('策略尚未加载');
      return adminApi.publishPolicy({
        scopeType: scope,
        departmentId: scope === 'department' ? deptId : null,
        policy: draft.policy,
        lockedFields: draft.lockedFields,
      });
    },
    onSuccess: (record) => {
      const scopeLabel =
        scope === 'company'
          ? '公司强制策略'
          : `部门默认 · ${deptOptions.find((d) => d.value === deptId)?.label ?? deptId}`;
      setBroadcast({
        version: record.version,
        total: onlineClients,
        scopeLabel,
        lockedCount: record.lockedFields.length,
      });
      toast(`Policy v${record.version} 已下发，正在广播至在线客户端`, 'success');
      void queryClient.invalidateQueries({ queryKey: qk.policies });
      void queryClient.invalidateQueries({ queryKey: ['policies', 'effective'] });
      void queryClient.invalidateQueries({ queryKey: qk.overview });
      void queryClient.invalidateQueries({ queryKey: ['audit'] });
    },
    onError: (err) => {
      toast(err instanceof ApiError ? err.message : '策略下发失败', 'danger');
    },
  });

  function updateField(key: string, value: unknown) {
    setDraft((prev) => (prev ? { ...prev, policy: { ...prev.policy, [key]: value } } : prev));
  }

  function onPublish() {
    if (!draft) return;
    const nextErrors = validatePolicy(draft.policy);
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length > 0) {
      toast('请先修正策略表单中的校验错误', 'danger');
      return;
    }
    publishMutation.mutate();
  }

  function resetDraft() {
    setDraft(baseline);
    setErrors({});
    if (baseline) {
      const text: Record<string, string> = {};
      POLICY_FIELDS.filter((f) => f.kind === 'list').forEach((f) => {
        text[f.key] = listToText(baseline.policy[f.key]);
      });
      setListText(text);
    }
  }

  if (policiesQuery.isLoading) {
    return (
      <Card>
        <LoadingBlock rows={7} label="正在加载托管策略" />
      </Card>
    );
  }

  if (policiesQuery.isError || !draft) {
    return (
      <Card>
        <ErrorState
          message={
            policiesQuery.error instanceof Error ? policiesQuery.error.message : '无法读取策略数据'
          }
          onRetry={() => void policiesQuery.refetch()}
        />
      </Card>
    );
  }

  const dirty = isDirty(
    draft.policy,
    baseline?.policy ?? {},
    draft.lockedFields,
    baseline?.lockedFields ?? [],
  );
  const nextVersion = (baseline?.version ?? 0) + 1;

  return (
    <>
      <Card>
        <CardHeader
          title="内网安全与托管策略配置"
          description="公司强制策略（locked_fields 不可覆盖）> 部门默认策略 > 员工本地偏好"
          actions={
            <div className="flex items-center gap-2 flex-wrap">
              <Pill tone="accent">公司强制 &gt; 部门默认 &gt; 员工偏好</Pill>
              <Pill tone={baseline?.isPublished ? 'success' : 'muted'} className="mono">
                {baseline?.version ? `v${baseline.version}` : '未发布'}
              </Pill>
            </div>
          }
        />
        <CardBody className="flex flex-col gap-4">
          <div className="flex flex-wrap items-end gap-3 pb-4" style={{ borderBottom: '1px solid var(--border)' }}>
            <div>
              <span className="field-label">下发层级</span>
              <Segmented
                ariaLabel="选择策略下发层级"
                value={scope}
                onChange={(next) => {
                  setScope(next);
                  setBroadcast(null);
                }}
                options={[
                  { value: 'company', label: '公司强制' },
                  { value: 'department', label: '部门默认' },
                ]}
              />
            </div>
            {scope === 'department' ? (
              <div style={{ minWidth: 220 }}>
                <SelectField
                  label="目标部门"
                  aria-label="目标部门"
                  value={deptId}
                  onChange={(e) => setDeptId(e.target.value)}
                  options={deptOptions}
                  placeholder="请选择部门"
                  disabled={quotasQuery.isLoading}
                />
              </div>
            ) : null}
            <div className="ml-auto flex items-center gap-2">
              {dirty ? <Pill tone="warning">有未下发变更</Pill> : <Pill tone="muted">与已发布版本一致</Pill>}
              {dirty ? (
                <Button variant="ghost" size="sm" onClick={resetDraft} icon={<RotateCcw size={12} />}>
                  放弃更改
                </Button>
              ) : null}
            </div>
          </div>

          {Object.keys(errors).length > 0 ? (
            <div
              className="flex items-start gap-2 rounded-lg px-3 py-2.5 text-[12px]"
              style={{ background: 'var(--danger-soft)', color: 'var(--danger)' }}
              role="alert"
            >
              <AlertTriangle size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
              <span>存在 {Object.keys(errors).length} 项校验错误，修正后才能下发。</span>
            </div>
          ) : null}

          <div className="flex flex-col gap-3">
            {POLICY_GROUPS.map((group) => {
              const fields = POLICY_FIELDS.filter((f) => f.group === group);
              return (
                <section key={group} aria-label={group}>
                  <h2 className="text-[11px] font-bold uppercase tracking-wider text-faint m-0 mb-1">
                    {group}
                  </h2>
                  {fields.map((field) => {
                    const disabled = isFieldDisabled(scope, field.key, companyLocks);
                    const locked = draft.lockedFields.includes(field.key);
                    const rawValue = draft.policy[field.key];
                    const error = errors[field.key];

                    let control: React.ReactNode;
                    if (field.kind === 'boolean') {
                      const checked = field.invert ? !Boolean(rawValue) : Boolean(rawValue);
                      control = (
                        <Switch
                          checked={checked}
                          disabled={disabled}
                          label={field.label}
                          onChange={(next) =>
                            updateField(field.key, field.invert ? !next : next)
                          }
                        />
                      );
                    } else if (field.kind === 'select') {
                      control = (
                        <select
                          className="select"
                          style={{ width: 230 }}
                          aria-label={field.label}
                          aria-invalid={error ? true : undefined}
                          disabled={disabled}
                          value={String(rawValue ?? '')}
                          onChange={(e) => updateField(field.key, e.target.value)}
                        >
                          {(field.options ?? []).map((o) => (
                            <option key={o.value} value={o.value}>
                              {o.label}
                            </option>
                          ))}
                        </select>
                      );
                    } else if (field.kind === 'list') {
                      control = (
                        <input
                          className="input mono"
                          style={{ width: 260 }}
                          aria-label={field.label}
                          aria-invalid={error ? true : undefined}
                          disabled={disabled}
                          placeholder={field.placeholder}
                          value={listText[field.key] ?? ''}
                          onChange={(e) => {
                            const text = e.target.value;
                            setListText((prev) => ({ ...prev, [field.key]: text }));
                            updateField(field.key, parseListText(text));
                          }}
                        />
                      );
                    } else {
                      control = (
                        <input
                          className="input mono"
                          style={{ width: 260 }}
                          aria-label={field.label}
                          aria-invalid={error ? true : undefined}
                          disabled={disabled}
                          placeholder={field.placeholder}
                          value={String(rawValue ?? '')}
                          onChange={(e) => updateField(field.key, e.target.value)}
                        />
                      );
                    }

                    return (
                      <div
                        key={field.key}
                        className="flex items-center justify-between gap-4 py-3"
                        style={{ borderBottom: '1px solid var(--border)' }}
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="font-semibold text-[12.5px]">{field.label}</span>
                            <span className="mono text-[10px] text-faint">{field.key}</span>
                            {disabled ? (
                              <Pill tone="warning" className="text-[10px]">
                                <Lock size={9} aria-hidden="true" />
                                公司锁定
                              </Pill>
                            ) : null}
                          </div>
                          <p className="text-[11.5px] text-secondary mt-0.5 mb-0 max-w-[460px]">
                            {field.description}
                          </p>
                          {error ? (
                            <p className="field-error" role="alert">
                              {error}
                            </p>
                          ) : null}
                        </div>

                        <div className="flex items-center gap-2.5 shrink-0">
                          {disabled ? null : (
                            <button
                              type="button"
                              className={`lock-btn ${locked ? 'locked' : ''}`}
                              aria-pressed={locked}
                              aria-label={`${locked ? '取消强制锁定' : '强制锁定'}：${field.label}`}
                              onClick={() =>
                                setDraft((prev) =>
                                  prev
                                    ? {
                                        ...prev,
                                        lockedFields: toggleLock(prev.lockedFields, field.key),
                                      }
                                    : prev,
                                )
                              }
                            >
                              {locked ? (
                                <Lock size={10} aria-hidden="true" />
                              ) : (
                                <Unlock size={10} aria-hidden="true" />
                              )}
                              {locked ? '强制锁定' : '允许微调'}
                            </button>
                          )}
                          {control}
                        </div>
                      </div>
                    );
                  })}
                </section>
              );
            })}
          </div>
        </CardBody>
      </Card>

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_330px]">
        <Card>
          <CardHeader
            title="生效策略预览"
            description={
              scope === 'department'
                ? `按「公司锁定 > 部门 > 用户」合并后，${deptOptions.find((d) => d.value === deptId)?.label ?? '所选部门'} 客户端的最终值`
                : '公司层级基础值（部门可在未被锁定的字段上覆盖）'
            }
            actions={
              <Pill tone="accent" className="mono">
                v{effectiveQuery.data?.version ?? baseline?.version ?? '—'}
              </Pill>
            }
          />
          <CardBody>
            {effectiveQuery.isLoading ? (
              <LoadingBlock rows={4} label="正在计算生效策略" />
            ) : effectiveQuery.isError ? (
              <div className="text-[12px] text-danger">
                {effectiveQuery.error instanceof Error
                  ? effectiveQuery.error.message
                  : '无法读取生效策略'}
              </div>
            ) : (
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>字段</th>
                      <th>生效值</th>
                      <th>来源</th>
                    </tr>
                  </thead>
                  <tbody>
                    {POLICY_FIELDS.map((field) => {
                      const value = effectiveQuery.data?.policy[field.key];
                      const source = effectiveQuery.data?.sources[field.key];
                      const display = Array.isArray(value)
                        ? value.length
                          ? value.join(', ')
                          : '（空）'
                        : typeof value === 'boolean'
                          ? value
                            ? '是'
                            : '否'
                          : String(value ?? '—');
                      return (
                        <tr key={field.key}>
                          <td>
                            <span className="font-medium">{field.label}</span>
                            <div className="mono text-[10px] text-faint">{field.key}</div>
                          </td>
                          <td className="mono text-[11.5px] max-w-[240px] break-words">
                            {display}
                          </td>
                          <td>
                            <Pill
                              tone={
                                source === 'company'
                                  ? 'warning'
                                  : source === 'department'
                                    ? 'accent'
                                    : 'muted'
                              }
                            >
                              {source === 'company'
                                ? '公司'
                                : source === 'department'
                                  ? '部门'
                                  : source === 'user'
                                    ? '员工'
                                    : '默认'}
                            </Pill>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </CardBody>
        </Card>

        <Card className="self-start">
          <CardHeader title="下发说明" />
          <CardBody className="flex flex-col gap-3 text-[11.5px] text-secondary">
            <div className="flex items-start gap-2">
              <ShieldCheck size={14} className="mt-0.5 shrink-0" style={{ color: 'var(--accent)' }} aria-hidden="true" />
              <span>
                锁定字段由公司强制下发，桌面端设置页将置灰并显示「由企业管理员托管」，员工与部门均不可覆盖。
              </span>
            </div>
            <div className="flex items-start gap-2">
              <ArrowUpRight size={14} className="mt-0.5 shrink-0" style={{ color: 'var(--accent)' }} aria-hidden="true" />
              <span>
                下发后通过 <span className="mono">/ws/client</span> 广播{' '}
                <span className="mono">policy_update</span>，在线客户端热重载，无需重启。
              </span>
            </div>
            <div className="flex items-center justify-between pt-1">
              <span>当前在线客户端</span>
              <span className="mono font-bold text-ink">{onlineClients} 台</span>
            </div>
            <div className="flex items-center justify-between">
              <span>下一版本</span>
              <span className="mono font-bold text-ink">Policy v{nextVersion}</span>
            </div>
            {mock ? (
              <div style={{ color: 'var(--warning)' }}>MOCK 模式下 ACK 进度为本地演示。</div>
            ) : null}
          </CardBody>
        </Card>
      </div>

      {dirty ? (
        <div className="sticky-bar" role="region" aria-label="待下发策略变更">
          <div className="flex items-center gap-2.5 min-w-0">
            <Pill tone="accent" className="mono">
              Policy v{nextVersion}
            </Pill>
            <span className="text-[12px] text-secondary truncate">
              变更将通过内网 WebSocket 实时广播至{' '}
              <strong className="text-ink">{onlineClients}</strong> 台在线 Windows 客户端并热重载。
            </span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <Button variant="surface" onClick={resetDraft} disabled={publishMutation.isPending}>
              放弃
            </Button>
            <Button
              variant="primary"
              onClick={onPublish}
              loading={publishMutation.isPending}
              icon={publishMutation.isPending ? undefined : <Send size={13} />}
            >
              下发策略到在线客户端
            </Button>
          </div>
        </div>
      ) : null}

      {publishMutation.isPending ? (
        <div className="sr-only" role="status">
          <Spinner label="正在下发策略" />
        </div>
      ) : null}

      <BroadcastDialog info={broadcast} onClose={() => setBroadcast(null)} />
    </>
  );
}
