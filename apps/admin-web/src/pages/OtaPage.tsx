import { useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  CheckCircle2,
  FileCheck2,
  PackageOpen,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  UploadCloud,
  XCircle,
} from 'lucide-react';
import type { OtaRelease } from '@agentdesk/shared-types';
import { adminApi } from '../lib/api/endpoints';
import { qk } from '../hooks/queries';
import { toast } from '../store/ui';
import { isMockEnabled } from '../lib/runtime';
import { ApiError } from '../lib/api/client';
import {
  clampRollout,
  latestYmlVersionMismatch,
  releaseStatusLabel,
  rolloutLabel,
  validateReleaseForm,
  verifyInstallerSha,
  type ShaCheckResult,
} from '../lib/ota';
import { formatBytes, formatDateTime, truncateMiddle } from '../lib/format';
import { Card, CardBody } from '../components/ui/Card';
import { Button } from '../components/ui/Button';
import { Pill } from '../components/ui/Pill';
import { Segmented } from '../components/ui/Segmented';
import { Checkbox } from '../components/ui/Field';
import { Slider } from '../components/ui/Field';
import { Overlay } from '../components/ui/Overlay';
import { ConfirmDialog } from '../components/ui/ConfirmDialog';
import { ProgressBar } from '../components/ui/Progress';
import { ErrorState, InlineError, LoadingBlock } from '../components/ui/States';

function statusTone(status: OtaRelease['status']) {
  return status === 'published'
    ? 'success'
    : status === 'rolling_out'
      ? 'accent'
      : status === 'rolled_back'
        ? 'warning'
        : 'muted';
}

function FilePicker({
  label,
  hint,
  accept,
  file,
  error,
  onSelect,
  required,
}: {
  label: string;
  hint: string;
  accept: string;
  file: File | null;
  error?: string;
  onSelect: (file: File | null) => void;
  required?: boolean;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const inputId = `file-${label}`;
  return (
    <div>
      <div className="flex items-center justify-between gap-2">
        <label className="field-label mb-0" htmlFor={inputId}>
          {label} {required ? <span style={{ color: 'var(--danger)' }}>*</span> : null}
        </label>
        {file ? (
          <button
            type="button"
            className="text-[11px] text-faint hover:text-ink"
            onClick={() => {
              onSelect(null);
              if (inputRef.current) inputRef.current.value = '';
            }}
          >
            移除
          </button>
        ) : null}
      </div>
      <div
        className="mt-1 rounded-lg px-3 py-2.5 flex items-center justify-between gap-2"
        style={{
          background: 'var(--bg-subtle)',
          border: `1px dashed ${error ? 'var(--danger)' : 'var(--border-strong)'}`,
        }}
      >
        <div className="min-w-0">
          <div className="mono text-[11.5px] truncate" title={file?.name}>
            {file ? file.name : hint}
          </div>
          {file ? (
            <div className="text-[10.5px] text-faint">{formatBytes(file.size)}</div>
          ) : null}
        </div>
        <Button
          variant="surface"
          size="sm"
          onClick={() => inputRef.current?.click()}
          icon={<UploadCloud size={12} />}
        >
          {file ? '重新选择' : '选择文件'}
        </Button>
        <input
          ref={inputRef}
          id={inputId}
          type="file"
          accept={accept}
          className="sr-only"
          aria-label={label}
          onChange={(e) => onSelect(e.target.files?.[0] ?? null)}
        />
      </div>
      {error ? (
        <p className="field-error" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}

function ShaPanel({
  state,
  ymlWarning,
}: {
  state: ShaCheckResult | { status: 'idle' | 'checking'; message: string };
  ymlWarning: string | null;
}) {
  const color =
    state.status === 'match'
      ? 'var(--success)'
      : state.status === 'mismatch'
        ? 'var(--danger)'
        : state.status === 'unverifiable'
          ? 'var(--warning)'
          : 'var(--text-secondary)';
  const Icon =
    state.status === 'match'
      ? CheckCircle2
      : state.status === 'mismatch'
        ? XCircle
        : AlertTriangle;

  return (
    <div
      className="rounded-lg px-3 py-2.5 text-[11.5px]"
      style={{ background: 'var(--bg-subtle)', border: '1px solid var(--border)' }}
      aria-live="polite"
    >
      <div className="flex items-start gap-2">
        <Icon size={14} className="mt-0.5 shrink-0" style={{ color }} aria-hidden="true" />
        <div className="min-w-0">
          <div className="font-semibold" style={{ color }}>
            SHA512 校验 ·{' '}
            {state.status === 'idle'
              ? '等待安装包与 latest.yml'
              : state.status === 'checking'
                ? '计算中…'
                : state.status === 'match'
                  ? '一致'
                  : state.status === 'mismatch'
                    ? '不一致'
                    : '无法校验'}
          </div>
          <div className="text-faint mt-0.5">{state.message}</div>
          {'expected' in state && state.expected ? (
            <div className="mono text-[10px] text-faint mt-1 break-all">
              expected: {truncateMiddle(state.expected, 18, 10)}
            </div>
          ) : null}
          {'actual' in state && state.actual ? (
            <div className="mono text-[10px] text-faint break-all">
              actual:&nbsp;&nbsp;{truncateMiddle(state.actual, 18, 10)}
            </div>
          ) : null}
        </div>
      </div>
      {ymlWarning ? (
        <div className="mt-1.5 inline-flex items-center gap-1" style={{ color: 'var(--warning)' }}>
          <AlertTriangle size={11} aria-hidden="true" />
          {ymlWarning}
        </div>
      ) : null}
    </div>
  );
}

function ReleaseCard({
  release,
  departments,
  onRollback,
}: {
  release: OtaRelease;
  departments: Array<{ id: string; name: string }>;
  onRollback: (release: OtaRelease) => void;
}) {
  const queryClient = useQueryClient();
  const [pct, setPct] = useState(release.rolloutPercentage);
  const [deptIds, setDeptIds] = useState(release.rolloutDeptIds);
  const [force, setForce] = useState(release.isForceUpdate);

  useEffect(() => {
    setPct(release.rolloutPercentage);
    setDeptIds(release.rolloutDeptIds);
    setForce(release.isForceUpdate);
  }, [release.id, release.rolloutPercentage, release.rolloutDeptIds, release.isForceUpdate]);

  const mutation = useMutation({
    mutationFn: () =>
      adminApi.updateRollout(release.id, {
        rolloutPercentage: clampRollout(pct),
        rolloutDeptIds: deptIds,
        isForceUpdate: force,
      }),
    onSuccess: (updated) => {
      toast(`${updated.version} 灰度配置已保存：${rolloutLabel(updated.rolloutPercentage)}`, 'success');
      setPct(updated.rolloutPercentage);
      setDeptIds(updated.rolloutDeptIds);
      setForce(updated.isForceUpdate);
      void queryClient.invalidateQueries({ queryKey: qk.releases });
      void queryClient.invalidateQueries({ queryKey: qk.overview });
      void queryClient.invalidateQueries({ queryKey: ['audit'] });
    },
    onError: (err) => toast(err instanceof ApiError ? err.message : '灰度配置保存失败', 'danger'),
  });

  const dirty =
    clampRollout(pct) !== release.rolloutPercentage ||
    force !== release.isForceUpdate ||
    JSON.stringify([...deptIds].sort()) !== JSON.stringify([...release.rolloutDeptIds].sort());

  const editable = release.status !== 'rolled_back';

  return (
    <Card>
      <CardBody className="flex flex-col gap-3">
        <div className="flex justify-between items-start flex-wrap gap-2.5">
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="mono text-[15px] font-bold">{release.version}</span>
              <Pill tone={statusTone(release.status)}>{releaseStatusLabel(release.status)}</Pill>
              <Pill tone="muted" className="mono">
                {release.channel}
              </Pill>
              <Pill tone={rolloutTone(release.rolloutPercentage)}>
                {rolloutLabel(release.rolloutPercentage)}
              </Pill>
              <span className="text-[11px] text-faint mono">
                {formatDateTime(release.publishedAt ?? release.createdAt)}
              </span>
            </div>
            <p className="text-[12px] text-secondary mt-1 mb-0 max-w-[720px]">
              {release.releaseNotes}
            </p>
            <div className="flex flex-wrap gap-x-4 gap-y-1 mt-2 text-[11px] text-faint mono">
              <span>{release.platform}</span>
              <span>{release.installerName}</span>
              <span>{formatBytes(release.fileSizeBytes)}</span>
              <span title={release.sha512}>
                sha512 {truncateMiddle(release.sha512, 16, 8)}
              </span>
              {release.blockmapName ? <span>blockmap 已上传</span> : null}
            </div>
          </div>
          {release.status === 'published' || release.status === 'rolling_out' ? (
            <Button
              variant="warning-soft"
              onClick={() => onRollback(release)}
              icon={<RotateCcw size={13} />}
            >
              一键回滚
            </Button>
          ) : null}
        </div>

        {editable ? (
          <div
            className="rounded-lg p-3 flex flex-col gap-3"
            style={{ background: 'var(--bg-subtle)', border: '1px solid var(--border)' }}
          >
            <div className="grid gap-3" style={{ gridTemplateColumns: 'minmax(0,1.15fr) minmax(0,1fr)' }}>
              <div>
                <div className="flex items-center justify-between text-[11.5px] mb-1">
                  <label htmlFor={`rollout-${release.id}`}>灰度放量比例</label>
                  <span className="mono font-bold" style={{ color: 'var(--accent)' }}>
                    {clampRollout(pct)}%
                  </span>
                </div>
                <Slider
                  value={clampRollout(pct)}
                  onChange={(v) => setPct(clampRollout(v))}
                  label={`${release.version} 灰度放量比例`}
                />
                <div className="flex items-center justify-between mt-1">
                  <span className="text-[10.5px] text-faint">0% 暂停 · 100% 全量</span>
                  <div className="flex gap-1">
                    <button
                      type="button"
                      className="btn btn-surface btn-sm"
                      onClick={() => setPct(0)}
                    >
                      暂停
                    </button>
                    <button
                      type="button"
                      className="btn btn-surface btn-sm"
                      onClick={() => setPct(100)}
                    >
                      全量
                    </button>
                  </div>
                </div>
              </div>

              <div>
                <span className="field-label">更新方式</span>
                <Segmented
                  ariaLabel={`${release.version} 更新方式`}
                  value={force ? 'force' : 'silent'}
                  onChange={(v) => setForce(v === 'force')}
                  options={[
                    { value: 'silent', label: '静默·退出安装' },
                    { value: 'force', label: '强制更新' },
                  ]}
                />
                <div className="text-[10.5px] text-faint mt-1">
                  {force
                    ? '强制更新会在下次启动前阻断使用，仅用于高危安全修复。'
                    : '静默更新在客户端退出后安装，不打断员工工作。'}
                </div>
              </div>
            </div>

            <div>
              <span className="field-label">灰度部门</span>
              <div className="flex flex-wrap gap-x-4 gap-y-1.5">
                {departments.map((dept) => (
                  <Checkbox
                    key={dept.id}
                    checked={deptIds.includes(dept.id)}
                    onChange={(checked) =>
                      setDeptIds((prev) =>
                        checked ? [...new Set([...prev, dept.id])] : prev.filter((d) => d !== dept.id),
                      )
                    }
                    label={`${dept.name}`}
                  />
                ))}
                {departments.length === 0 ? (
                  <span className="text-[11px] text-faint">暂无可选部门</span>
                ) : null}
              </div>
              {deptIds.length === 0 ? (
                <div className="text-[10.5px] text-faint mt-1">
                  未选择部门时，按设备哈希对全网客户端按比例灰度。
                </div>
              ) : null}
            </div>

            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="text-[10.5px] text-faint">
                {clampRollout(pct) === 0
                  ? '保存后暂停放量，已安装客户端不受影响。'
                  : clampRollout(pct) === 100
                    ? '保存后 status 将变为 published，成为 latest.yml 指针目标。'
                    : '仅命中灰度比例与部门白名单的客户端会收到更新。'}
              </div>
              <div className="flex items-center gap-2">
                {dirty ? <Pill tone="warning">未保存</Pill> : null}
                <Button
                  variant="primary"
                  size="sm"
                  disabled={!dirty}
                  loading={mutation.isPending}
                  onClick={() => mutation.mutate()}
                >
                  应用灰度配置
                </Button>
              </div>
            </div>
          </div>
        ) : null}
      </CardBody>
    </Card>
  );
}

function rolloutTone(pct: number): 'success' | 'accent' | 'muted' {
  if (pct === 100) return 'success';
  if (pct > 0) return 'accent';
  return 'muted';
}

export function OtaPage() {
  const queryClient = useQueryClient();
  const releasesQuery = useQuery({ queryKey: qk.releases, queryFn: adminApi.releases });
  const quotasQuery = useQuery({ queryKey: qk.quotas, queryFn: adminApi.quotas });
  const mock = isMockEnabled();

  const departments = useMemo(
    () => (quotasQuery.data ?? []).map((q) => ({ id: q.id, name: q.name })),
    [quotasQuery.data],
  );
  const releases = releasesQuery.data ?? [];
  const stable = releases.find((r) => r.status === 'published');

  const [rollbackTarget, setRollbackTarget] = useState<OtaRelease | null>(null);
  const rollbackMutation = useMutation({
    mutationFn: (release: OtaRelease) => adminApi.rollbackRelease(release.id),
    onSuccess: (release) => {
      toast(`已回滚 ${release.version}，latest.yml 指针切回 ${stable?.version ?? '稳定版'}`, 'success');
      setRollbackTarget(null);
      void queryClient.invalidateQueries({ queryKey: qk.releases });
      void queryClient.invalidateQueries({ queryKey: qk.overview });
      void queryClient.invalidateQueries({ queryKey: ['audit'] });
    },
    onError: (err) => toast(err instanceof ApiError ? err.message : '回滚失败', 'danger'),
  });

  const [open, setOpen] = useState(false);
  const [syncOpen, setSyncOpen] = useState(false);

  return (
    <>
      <div className="flex justify-between items-center flex-wrap gap-2.5">
        <div>
          <div className="font-bold text-[15px]">Windows 客户端版本与内网 OTA 灰度</div>
          <div className="text-[12px] text-secondary">
            支持 .blockmap 差分增量更新、SHA512 校验与 latest.yml 指针回滚
          </div>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="surface" onClick={() => setSyncOpen(true)} icon={<RefreshCw size={13} />}>
            从 GitHub 同步
          </Button>
          <Button variant="primary" onClick={() => setOpen(true)} icon={<UploadCloud size={13} />}>
            发布新版本
          </Button>
        </div>
      </div>

      {releasesQuery.isLoading ? (
        <Card>
          <LoadingBlock rows={6} label="正在加载版本列表" />
        </Card>
      ) : releasesQuery.isError ? (
        <Card>
          <ErrorState
            message={
              releasesQuery.error instanceof Error
                ? releasesQuery.error.message
                : '无法读取版本列表'
            }
            onRetry={() => void releasesQuery.refetch()}
          />
        </Card>
      ) : releases.length === 0 ? (
        <Card>
          <CardBody className="flex flex-col items-center py-12 gap-2 text-center">
            <PackageOpen size={26} className="text-faint" aria-hidden="true" />
            <div className="font-semibold">尚未发布任何客户端版本</div>
            <div className="text-[11.5px] text-faint">
              上传 .exe / .msi、可选 .blockmap 与 latest.yml 后创建首个灰度版本。
            </div>
            <Button variant="primary" onClick={() => setOpen(true)}>
              发布新版本
            </Button>
          </CardBody>
        </Card>
      ) : (
        <div className="flex flex-col gap-3.5">
          {releases.map((release) => (
            <ReleaseCard
              key={release.id}
              release={release}
              departments={departments}
              onRollback={setRollbackTarget}
            />
          ))}
        </div>
      )}

      <Card>
        <CardBody className="flex flex-wrap items-center gap-x-6 gap-y-2 text-[11.5px] text-secondary">
          <span className="inline-flex items-center gap-1.5">
            <ShieldCheck size={13} style={{ color: 'var(--success)' }} aria-hidden="true" />
            服务端计算 SHA512 并与 latest.yml 交叉校验
          </span>
          <span className="inline-flex items-center gap-1.5">
            <FileCheck2 size={13} style={{ color: 'var(--accent)' }} aria-hidden="true" />
            latest.yml 当前指针：<span className="mono font-semibold text-ink">{stable?.version ?? '—'}</span>
          </span>
          {mock ? <Pill tone="warning">MOCK 上传进度为本地模拟</Pill> : null}
        </CardBody>
      </Card>

      <ReleaseDialog
        open={open}
        onClose={() => setOpen(false)}
        departments={departments}
        onCreated={(release) => {
          setOpen(false);
          toast(
            `${release.version} 已发布至内网更新源（${rolloutLabel(release.rolloutPercentage)}）`,
            'success',
          );
          void queryClient.invalidateQueries({ queryKey: qk.releases });
          void queryClient.invalidateQueries({ queryKey: qk.overview });
          void queryClient.invalidateQueries({ queryKey: ['audit'] });
        }}
      />

      <GithubSyncDialog
        open={syncOpen}
        onClose={() => setSyncOpen(false)}
        onSynced={(message) => {
          setSyncOpen(false);
          toast(message, 'success');
          void queryClient.invalidateQueries({ queryKey: qk.releases });
          void queryClient.invalidateQueries({ queryKey: qk.overview });
          void queryClient.invalidateQueries({ queryKey: ['audit'] });
        }}
      />

      <ConfirmDialog
        open={Boolean(rollbackTarget)}
        title="确认一键回滚全员版本"
        description={
          <>
            将暂停当前灰度发包，并把内网 <span className="mono">latest.yml</span> 指针切回稳定版{' '}
            <strong className="mono">{stable?.version ?? '—'}</strong>。
            <br />
            目标版本：<strong className="mono">{rollbackTarget?.version}</strong>
            。该操作会写入不可变审计日志。
          </>
        }
        confirmLabel="确认回滚"
        loading={rollbackMutation.isPending}
        onConfirm={() => {
          if (rollbackTarget) rollbackMutation.mutate(rollbackTarget);
        }}
        onClose={() => {
          if (!rollbackMutation.isPending) setRollbackTarget(null);
        }}
      >
        <div className="text-[11.5px] text-faint">
          回滚后 <span className="mono">/api/ota/latest.yml</span> 将指向稳定版本，已升级客户端在下次检查时回退。
        </div>
      </ConfirmDialog>
    </>
  );
}

function ReleaseDialog({
  open,
  onClose,
  departments,
  onCreated,
}: {
  open: boolean;
  onClose: () => void;
  departments: Array<{ id: string; name: string }>;
  onCreated: (release: OtaRelease) => void;
}) {
  const [version, setVersion] = useState('v1.3.1');
  const [channel, setChannel] = useState<'stable' | 'beta'>('beta');
  const [notes, setNotes] = useState('');
  const [installer, setInstaller] = useState<File | null>(null);
  const [blockmap, setBlockmap] = useState<File | null>(null);
  const [latestYml, setLatestYml] = useState<File | null>(null);
  const [pct, setPct] = useState(10);
  const [deptIds, setDeptIds] = useState<string[]>([]);
  const [force, setForce] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [apiError, setApiError] = useState<string | null>(null);
  const [sha, setSha] = useState<ShaCheckResult | { status: 'idle' | 'checking'; message: string }>({
    status: 'idle',
    message: '选择安装包与 latest.yml 后自动计算并比对 SHA512',
  });
  const [ymlWarning, setYmlWarning] = useState<string | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [stage, setStage] = useState<'upload' | 'apply'>('upload');

  useEffect(() => {
    let cancelled = false;
    if (!installer || !latestYml) {
      setSha({ status: 'idle', message: '选择安装包与 latest.yml 后自动计算并比对 SHA512' });
      setYmlWarning(null);
      return;
    }
    setSha({ status: 'checking', message: '正在本地计算 SHA-512 并读取 latest.yml…' });
    (async () => {
      try {
        const ymlText = await latestYml.text();
        if (cancelled) return;
        setYmlWarning(latestYmlVersionMismatch(ymlText, version));
        const bytes = await installer.arrayBuffer();
        if (cancelled) return;
        const result = await verifyInstallerSha({ name: installer.name, bytes }, ymlText);
        if (!cancelled) setSha(result);
      } catch (err) {
        if (!cancelled) {
          setSha({
            status: 'unverifiable',
            message: `无法校验：${err instanceof Error ? err.message : String(err)}`,
          });
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [installer, latestYml, version]);

  const submitting = progress !== null;

  function reset() {
    setVersion('v1.3.1');
    setChannel('beta');
    setNotes('');
    setInstaller(null);
    setBlockmap(null);
    setLatestYml(null);
    setPct(10);
    setDeptIds([]);
    setForce(false);
    setErrors({});
    setApiError(null);
    setProgress(null);
    setSha({ status: 'idle', message: '选择安装包与 latest.yml 后自动计算并比对 SHA512' });
    setYmlWarning(null);
  }

  async function submit() {
    setApiError(null);
    const nextErrors = validateReleaseForm({
      version,
      channel,
      releaseNotes: notes,
      rolloutPercentage: pct,
      isForceUpdate: force,
      installerName: installer?.name ?? '',
      latestYmlName: latestYml?.name ?? '',
      blockmapName: blockmap?.name ?? '',
    });
    if (sha.status === 'checking') {
      nextErrors.installer = '请等待 SHA512 校验完成后再提交';
    } else if (sha.status === 'mismatch') {
      nextErrors.installer = 'SHA512 与 latest.yml 不一致，禁止发布';
    }
    if (ymlWarning) nextErrors.version = ymlWarning;
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length > 0 || !installer || !latestYml) return;

    setStage('upload');
    setProgress(0);
    try {
      const created = await adminApi.createRelease(
        {
          version,
          channel,
          releaseNotes: notes,
          installer,
          blockmap,
          latestYml,
        },
        (p) => setProgress(p),
      );
      let finalRelease = created;
      const pctValue = clampRollout(pct);
      if (pctValue > 0 || deptIds.length > 0 || force) {
        setStage('apply');
        finalRelease = await adminApi.updateRollout(created.id, {
          rolloutPercentage: pctValue,
          rolloutDeptIds: deptIds,
          isForceUpdate: force,
        });
      }
      reset();
      onCreated(finalRelease);
    } catch (err) {
      setProgress(null);
      setApiError(err instanceof ApiError ? err.message : '发布失败，请稍后重试');
    }
  }

  return (
    <Overlay
      open={open}
      onClose={() => {
        if (!submitting) {
          setErrors({});
          setApiError(null);
          onClose();
        }
      }}
      title="发布 Windows 客户端新版本（OTA）"
      subtitle="multipart 上传 · 服务端二次校验 SHA512"
      maxWidth={560}
      footer={
        <div className="flex justify-end gap-2 ml-auto">
          <Button variant="surface" onClick={onClose} disabled={submitting}>
            取消
          </Button>
          <Button variant="primary" onClick={() => void submit()} loading={submitting}>
            确认上传并发布
          </Button>
        </div>
      }
    >
      {apiError ? <InlineError message={apiError} /> : null}

      <div className="grid gap-3" style={{ gridTemplateColumns: '1fr 1fr' }}>
        <div>
          <label className="field-label" htmlFor="rel-version">
            版本号 <span style={{ color: 'var(--danger)' }}>*</span>
          </label>
          <input
            id="rel-version"
            className="input mono"
            value={version}
            onChange={(e) => setVersion(e.target.value)}
            aria-invalid={errors.version ? true : undefined}
            placeholder="v1.3.1"
          />
          {errors.version ? (
            <p className="field-error" role="alert">
              {errors.version}
            </p>
          ) : null}
        </div>
        <div>
          <label className="field-label" htmlFor="rel-channel">
            更新通道
          </label>
          <select
            id="rel-channel"
            className="select"
            value={channel}
            onChange={(e) => setChannel(e.target.value === 'stable' ? 'stable' : 'beta')}
          >
            <option value="beta">beta · 灰度通道</option>
            <option value="stable">stable · 稳定通道</option>
          </select>
        </div>
      </div>

      <div>
        <label className="field-label" htmlFor="rel-notes">
          更新日志 <span style={{ color: 'var(--danger)' }}>*</span>
        </label>
        <textarea
          id="rel-notes"
          className="textarea"
          rows={2}
          value={notes}
          placeholder="面向员工可见的更新说明，例如：修复 Playwright 上下文偶发崩溃…"
          onChange={(e) => setNotes(e.target.value)}
          aria-invalid={errors.releaseNotes ? true : undefined}
        />
        {errors.releaseNotes ? (
          <p className="field-error" role="alert">
            {errors.releaseNotes}
          </p>
        ) : null}
      </div>

      <div className="flex flex-col gap-2.5">
        <FilePicker
          label="安装包 installer"
          hint="Bluejay-Setup-x64.exe / .msi，最大 500 MB"
          accept=".exe,.msi"
          file={installer}
          error={errors.installer}
          onSelect={setInstaller}
          required
        />
        <FilePicker
          label="差分块 blockmap（可选）"
          hint="*.exe.blockmap，用于差分增量更新"
          accept=".blockmap"
          file={blockmap}
          error={errors.blockmap}
          onSelect={setBlockmap}
        />
        <FilePicker
          label="更新清单 latest.yml"
          hint="electron-updater generic provider 清单"
          accept=".yml,.yaml"
          file={latestYml}
          error={errors.latestYml}
          onSelect={setLatestYml}
          required
        />
      </div>

      <ShaPanel state={sha} ymlWarning={ymlWarning} />

      <div>
        <div className="flex items-center justify-between text-[11.5px] mb-1">
          <label htmlFor="rel-rollout">初始灰度比例</label>
          <span className="mono font-bold" style={{ color: 'var(--accent)' }}>
            {clampRollout(pct)}%
          </span>
        </div>
        <Slider
          value={clampRollout(pct)}
          onChange={(v) => setPct(clampRollout(v))}
          label="初始灰度比例"
        />
      </div>

      <div>
        <span className="field-label">灰度部门</span>
        <div className="flex flex-wrap gap-x-4 gap-y-1.5">
          {departments.map((dept) => (
            <Checkbox
              key={dept.id}
              checked={deptIds.includes(dept.id)}
              onChange={(checked) =>
                setDeptIds((prev) =>
                  checked ? [...new Set([...prev, dept.id])] : prev.filter((d) => d !== dept.id),
                )
              }
              label={dept.name}
            />
          ))}
        </div>
      </div>

      <div className="flex items-center justify-between gap-3">
        <div>
          <span className="field-label mb-1">更新方式</span>
          <Segmented
            ariaLabel="更新方式"
            value={force ? 'force' : 'silent'}
            onChange={(v) => setForce(v === 'force')}
            options={[
              { value: 'silent', label: '静默·退出安装' },
              { value: 'force', label: '强制更新' },
            ]}
          />
        </div>
        <div className="text-[10.5px] text-faint max-w-[230px]">
          {force
            ? '强制更新将在客户端启动时阻断使用，请仅用于高危安全修复。'
            : '默认静默更新，员工退出客户端后安装。'}
        </div>
      </div>

      {progress !== null ? (
        <div className="rounded-lg px-3 py-2.5" style={{ background: 'var(--accent-soft)' }}>
          <div className="flex justify-between text-[11.5px] mb-1">
            <span>
              {stage === 'upload'
                ? '正在上传至内网对象存储并校验 SHA512…'
                : '正在应用灰度配置…'}
            </span>
            <span className="mono">{progress}%</span>
          </div>
          <ProgressBar value={progress} label="OTA 上传进度" height={6} />
        </div>
      ) : null}
    </Overlay>
  );
}

function GithubSyncDialog({
  open,
  onClose,
  onSynced,
}: {
  open: boolean;
  onClose: () => void;
  onSynced: (message: string) => void;
}) {
  const [repo, setRepo] = useState('');
  const [tag, setTag] = useState('');
  const [autoPublish, setAutoPublish] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (open) {
      setRepo('');
      setTag('');
      setAutoPublish(false);
      setError(null);
      setBusy(false);
    }
  }, [open]);

  async function submit() {
    const value = repo.trim();
    if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(value)) {
      setError('仓库格式必须为 owner/name，例如 libracoder/bluejay');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const result = await adminApi.syncReleaseFromGithub({
        repo: value,
        tag: tag.trim() || undefined,
        channel: 'stable',
        autoPublish,
      });
      if (result.created) {
        onSynced(
          `${result.release.version} 已从 GitHub 同步${
            autoPublish ? '并发布至内网更新源' : '为草稿，可在列表中调整灰度'
          }`,
        );
      } else {
        onSynced(result.reason ?? 'GitHub 版本已存在，无需重复同步');
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '同步失败，请检查网络与仓库权限');
      setBusy(false);
    }
  }

  return (
    <Overlay
      open={open}
      onClose={() => {
        if (!busy) onClose();
      }}
      title="从 GitHub Release 同步客户端版本"
      subtitle="控制面直接拉取安装包并写入内网 OTA 源，员工端随后自动更新"
      maxWidth={520}
      footer={
        <div className="flex justify-end gap-2 ml-auto">
          <Button variant="surface" onClick={onClose} disabled={busy}>
            取消
          </Button>
          <Button variant="primary" onClick={() => void submit()} loading={busy}>
            开始同步
          </Button>
        </div>
      }
    >
      {error ? <InlineError message={error} /> : null}

      <div className="grid gap-3">
        <div>
          <label className="field-label" htmlFor="gh-repo">
            GitHub 仓库 <span style={{ color: 'var(--danger)' }}>*</span>
          </label>
          <input
            id="gh-repo"
            className="input mono"
            placeholder="owner/name，例如 libracoder/bluejay"
            value={repo}
            onChange={(e) => setRepo(e.target.value)}
            disabled={busy}
            autoComplete="off"
          />
          <div className="text-[10.5px] text-faint mt-1">
            读取该仓库的 latest Release，选取 .exe / .msi、.blockmap 与 latest.yml。
          </div>
        </div>

        <div>
          <label className="field-label" htmlFor="gh-tag">
            Release Tag（可选）
          </label>
          <input
            id="gh-tag"
            className="input mono"
            placeholder="留空则同步最新 Release"
            value={tag}
            onChange={(e) => setTag(e.target.value)}
            disabled={busy}
            autoComplete="off"
          />
        </div>

        <div
          className="rounded-lg px-3 py-2.5 text-[11.5px] leading-relaxed"
          style={{ background: 'var(--bg-subtle)' }}
        >
          <Checkbox
            checked={autoPublish}
            onChange={setAutoPublish}
            label="同步后立即全量发布（100% 灰度）"
          />
          <div className="text-[10.5px] text-faint mt-1">
            关闭时仅创建草稿，需在版本列表手动调整灰度；桌面端每 4 小时检查一次更新。
          </div>
        </div>
      </div>
    </Overlay>
  );
}
