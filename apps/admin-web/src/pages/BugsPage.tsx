import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  CheckCircle2,
  Clipboard,
  Download,
  ShieldCheck,
  Wrench,
} from 'lucide-react';
import type { BugDetail, BugStatus } from '@agentdesk/shared-types';
import { adminApi } from '../lib/api/endpoints';
import { qk } from '../hooks/queries';
import { toast } from '../store/ui';
import { ApiError } from '../lib/api/client';
import { formatDateTime, formatInt } from '../lib/format';
import { Card, CardBody, CardHeader } from '../components/ui/Card';
import { Button } from '../components/ui/Button';
import { Pill, SeverityPill } from '../components/ui/Pill';
import { Segmented } from '../components/ui/Segmented';
import { Overlay } from '../components/ui/Overlay';
import { EmptyState, ErrorState, InlineError, LoadingBlock, Spinner } from '../components/ui/States';

const STATUS_LABEL: Record<BugStatus, string> = {
  open: '待排查',
  triaging: '修复中',
  resolved: '已解决',
  ignored: '已忽略',
};

const STATUS_TONE: Record<BugStatus, 'danger' | 'accent' | 'success' | 'muted'> = {
  open: 'danger',
  triaging: 'accent',
  resolved: 'success',
  ignored: 'muted',
};

const SOURCE_LABEL: Record<string, string> = {
  main: 'Main 主进程',
  renderer: 'Renderer 渲染进程',
  local_mcp: 'Local MCP 沙箱',
};

const REDACTION_RE = /(\[已自动脱敏:[^\]]+\])/g;

function Redacted({ text }: { text: string }) {
  const parts = text.split(REDACTION_RE);
  return (
    <>
      {parts.map((part, i) =>
        part.startsWith('[已自动脱敏') ? (
          <mark
            key={i}
            style={{
              background: 'var(--warning-soft)',
              color: 'var(--warning)',
              padding: '1px 5px',
              borderRadius: 4,
              fontWeight: 600,
            }}
          >
            {part}
          </mark>
        ) : (
          <span key={i}>{part}</span>
        ),
      )}
    </>
  );
}

function githubMarkdown(detail: BugDetail): string {
  if (detail.githubIssueMarkdown) return detail.githubIssueMarkdown;
  return [
    `### [${detail.severity}] ${detail.fingerprint}: ${detail.errorMessage}`,
    '',
    `- **Source process**: ${detail.sourceProcess}`,
    `- **Client versions**: ${detail.appVersions.join(', ') || '—'}`,
    `- **OS**: ${detail.osVersion ?? '—'}`,
    `- **Occurrences / affected users**: ${detail.occurrences} / ${detail.affectedUsers}`,
    '',
    '```text',
    detail.stackTrace ?? '(no stack trace)',
    '```',
  ].join('\n');
}

async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* fallback below */
  }
  try {
    const area = document.createElement('textarea');
    area.value = text;
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand('copy');
    area.remove();
    return ok;
  } catch {
    return false;
  }
}

function BugDrawer({
  fingerprint,
  onClose,
}: {
  fingerprint: string | null;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const detailQuery = useQuery({
    queryKey: qk.bug(fingerprint ?? ''),
    queryFn: () => adminApi.bug(fingerprint as string),
    enabled: Boolean(fingerprint),
  });

  const statusMutation = useMutation({
    mutationFn: (status: BugStatus) => adminApi.updateBugStatus(fingerprint as string, status),
    onSuccess: (group) => {
      toast(`${group.fingerprint} 已标记为「${STATUS_LABEL[group.status]}」`, 'success');
      void queryClient.invalidateQueries({ queryKey: ['bugs'] });
      void queryClient.invalidateQueries({ queryKey: qk.overview });
      void queryClient.invalidateQueries({ queryKey: ['audit'] });
    },
    onError: (err) => toast(err instanceof ApiError ? err.message : '状态更新失败', 'danger'),
  });

  async function onExport() {
    if (!detailQuery.data) return;
    try {
      const blob = await adminApi.exportBug(detailQuery.data.fingerprint);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${detailQuery.data.fingerprint}_diag.json`;
      a.click();
      URL.revokeObjectURL(url);
      toast(`已导出脱敏诊断包 ${detailQuery.data.fingerprint}_diag.json`, 'success');
    } catch (err) {
      toast(err instanceof ApiError ? err.message : '导出失败', 'danger');
    }
  }

  async function onCopy() {
    if (!detailQuery.data) return;
    const ok = await copyText(githubMarkdown(detailQuery.data));
    toast(ok ? '已复制 GitHub Issue Markdown 模板到剪贴板' : '复制失败，请检查浏览器剪贴板权限', ok ? 'success' : 'danger');
  }

  const detail = detailQuery.data;

  return (
    <Overlay
      open={Boolean(fingerprint)}
      onClose={onClose}
      variant="drawer"
      title={
        detail ? (
          <span className="flex items-center gap-2 flex-wrap">
            <SeverityPill value={detail.severity} />
            <span className="mono">{detail.fingerprint}</span>
          </span>
        ) : (
          <span className="mono">{fingerprint ?? 'Bug 详情'}</span>
        )
      }
      subtitle={detail?.errorMessage}
      footer={
        detail ? (
          <>
            <div className="flex flex-wrap gap-2">
              {detail.status !== 'triaging' && detail.status !== 'resolved' ? (
                <Button
                  variant="primary"
                  size="sm"
                  loading={statusMutation.isPending}
                  onClick={() => statusMutation.mutate('triaging')}
                  icon={<Wrench size={12} />}
                >
                  标记修复中
                </Button>
              ) : null}
              {detail.status !== 'resolved' ? (
                <Button
                  variant="success-soft"
                  size="sm"
                  loading={statusMutation.isPending}
                  onClick={() => statusMutation.mutate('resolved')}
                  icon={<CheckCircle2 size={12} />}
                >
                  标记已解决
                </Button>
              ) : null}
              {detail.status === 'open' ? (
                <Button
                  variant="ghost"
                  size="sm"
                  loading={statusMutation.isPending}
                  onClick={() => statusMutation.mutate('ignored')}
                >
                  忽略
                </Button>
              ) : null}
            </div>
            <div className="flex gap-2">
              <Button size="sm" onClick={() => void onExport()} icon={<Download size={12} />}>
                导出 .json
              </Button>
              <Button size="sm" onClick={() => void onCopy()} icon={<Clipboard size={12} />}>
                复制 Issue
              </Button>
            </div>
          </>
        ) : null
      }
    >
      {detailQuery.isLoading ? (
        <LoadingBlock rows={6} label="正在加载 Bug 详情" />
      ) : detailQuery.isError ? (
        <InlineError
          message={
            detailQuery.error instanceof Error ? detailQuery.error.message : '无法读取 Bug 详情'
          }
          onRetry={() => void detailQuery.refetch()}
        />
      ) : detail ? (
        <>
          <div
            className="grid gap-2 rounded-[10px] px-3 py-2.5 text-[11.5px]"
            style={{
              gridTemplateColumns: '1fr 1fr',
              background: 'var(--bg-subtle)',
              border: '1px solid var(--border)',
            }}
          >
            <div>
              <span className="text-faint">来源进程：</span>
              <strong className="mono">{SOURCE_LABEL[detail.sourceProcess] ?? detail.sourceProcess}</strong>
            </div>
            <div>
              <span className="text-faint">客户端版本：</span>
              <strong className="mono">{detail.appVersions.join(', ') || '—'}</strong>
            </div>
            <div>
              <span className="text-faint">操作系统：</span>
              <strong className="mono">{detail.osVersion ?? '—'}</strong>
            </div>
            <div>
              <span className="text-faint">频次 / 影响：</span>
              <strong className="mono">
                {detail.occurrences} 次 / {detail.affectedUsers} 人
              </strong>
            </div>
            <div className="col-span-2">
              <span className="text-faint">样本 ID：</span>
              <strong className="mono">{detail.sampleId}</strong>
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between mb-1.5">
              <span className="font-bold text-[12.5px]">完整调用堆栈（Stack Trace）</span>
              <Pill tone="muted">本地已脱敏</Pill>
            </div>
            <pre
              className="mono text-[11px] leading-relaxed p-3 rounded-[10px] overflow-x-auto whitespace-pre-wrap"
              style={{ background: 'var(--code-bg)', color: 'var(--code-text)' }}
            >
              <Redacted text={detail.stackTrace ?? '（无堆栈信息）'} />
            </pre>
          </div>

          <div>
            <div className="flex items-center justify-between mb-2">
              <span className="font-bold text-[12.5px]">脱敏操作轨迹（Breadcrumbs）</span>
              <Pill tone="success">
                <ShieldCheck size={10} aria-hidden="true" />
                已剥离 Token / 路径 / 正文
              </Pill>
            </div>
            <ol
              className="flex flex-col gap-2 list-none p-0 m-0"
              style={{ borderLeft: '2px solid var(--border-strong)', paddingLeft: 12 }}
            >
              {detail.breadcrumbs.length === 0 ? (
                <li className="text-[11.5px] text-faint">无操作轨迹</li>
              ) : (
                detail.breadcrumbs.map((crumb, i) => (
                  <li key={`${crumb.ts}-${i}`} className="text-[12px]">
                    <span className="mono text-faint mr-1.5">
                      {formatDateTime(crumb.ts).slice(11)}
                    </span>
                    <Pill tone="muted" className="mono text-[10px] mr-1.5">
                      {crumb.type}
                    </Pill>
                    <span>
                      <Redacted text={crumb.message} />
                    </span>
                  </li>
                ))
              )}
            </ol>
          </div>

          <div className="text-[10.5px] text-faint">
            最近上报 {formatDateTime(detail.lastSeenAt)} · 指纹由错误码与堆栈归一化生成
          </div>
        </>
      ) : null}
    </Overlay>
  );
}

export function BugsPage() {
  const [source, setSource] = useState<'all' | 'main' | 'renderer' | 'local_mcp'>('all');
  const [status, setStatus] = useState<'all' | BugStatus>('all');
  const [selected, setSelected] = useState<string | null>(null);

  const bugsQuery = useQuery({ queryKey: qk.bugs(), queryFn: () => adminApi.bugs() });
  const bugs = bugsQuery.data ?? [];

  const filtered = bugs.filter(
    (b) => (source === 'all' || b.sourceProcess === source) && (status === 'all' || b.status === status),
  );

  const todayOccurrences = bugs.reduce((sum, b) => sum + b.occurrences, 0);
  const affectedUsers = bugs.reduce((sum, b) => sum + b.affectedUsers, 0);
  const critical = bugs.filter(
    (b) => (b.severity === 'P0' || b.severity === 'P1') && b.status !== 'resolved' && b.status !== 'ignored',
  ).length;

  return (
    <>
      <div className="kpi-grid">
        <Card>
          <CardBody>
            <div className="text-[11.5px] text-secondary">自动上报次数（聚合）</div>
            <div className="mono text-[24px] font-bold mt-1">{formatInt(todayOccurrences)}</div>
          </CardBody>
        </Card>
        <Card>
          <CardBody>
            <div className="text-[11.5px] text-secondary">影响客户端数</div>
            <div className="mono text-[24px] font-bold mt-1">{formatInt(affectedUsers)}</div>
          </CardBody>
        </Card>
        <Card>
          <CardBody>
            <div className="text-[11.5px] text-secondary">待修复 P0 / P1</div>
            <div className="mono text-[24px] font-bold mt-1" style={{ color: 'var(--danger)' }}>
              {formatInt(critical)}
            </div>
          </CardBody>
        </Card>
        <Card>
          <CardBody>
            <div className="text-[11.5px] text-secondary">敏感信息脱敏率</div>
            <div className="mono text-[24px] font-bold mt-1" style={{ color: 'var(--success)' }}>
              100%
            </div>
          </CardBody>
        </Card>
      </div>

      <Card>
        <CardHeader
          title="故障指纹聚合列表"
          description="按 fingerprint 聚合 Main / Renderer / Local MCP 的未捕获异常；点击行查看脱敏诊断"
          actions={
            <div className="flex flex-wrap items-center gap-2">
              <Segmented
                ariaLabel="按来源进程筛选"
                value={source}
                onChange={setSource}
                options={[
                  { value: 'all', label: '全部来源' },
                  { value: 'main', label: 'Main' },
                  { value: 'renderer', label: 'Renderer' },
                  { value: 'local_mcp', label: 'Local MCP' },
                ]}
              />
              <Segmented
                ariaLabel="按处理状态筛选"
                value={status}
                onChange={setStatus}
                options={[
                  { value: 'all', label: '全部状态' },
                  { value: 'open', label: '待排查' },
                  { value: 'triaging', label: '修复中' },
                  { value: 'resolved', label: '已解决' },
                ]}
              />
            </div>
          }
        />
        {bugsQuery.isLoading ? (
          <LoadingBlock rows={5} label="正在加载故障列表" />
        ) : bugsQuery.isError ? (
          <ErrorState
            message={
              bugsQuery.error instanceof Error ? bugsQuery.error.message : '无法读取故障列表'
            }
            onRetry={() => void bugsQuery.refetch()}
          />
        ) : filtered.length === 0 ? (
          <EmptyState
            icon={<CheckCircle2 size={18} />}
            title="没有符合筛选条件的故障"
            description="当前筛选下暂无上报记录。可切换来源或状态查看其他分组。"
            compact
          />
        ) : (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>错误指纹 / 摘要</th>
                  <th>来源进程</th>
                  <th>频次 / 影响</th>
                  <th>客户端版本</th>
                  <th>状态</th>
                  <th>最近上报</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((bug) => (
                  <tr
                    key={bug.fingerprint}
                    className="clickable-row"
                    tabIndex={0}
                    role="button"
                    aria-label={`查看 ${bug.fingerprint} 详情`}
                    onClick={() => setSelected(bug.fingerprint)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        setSelected(bug.fingerprint);
                      }
                    }}
                  >
                    <td>
                      <div className="flex items-center gap-1.5">
                        <SeverityPill value={bug.severity} className="text-[10px]" />
                        <span className="mono font-bold">{bug.fingerprint}</span>
                      </div>
                      <div className="text-[11.5px] text-secondary mt-0.5 max-w-[420px] truncate">
                        {bug.errorMessage}
                      </div>
                    </td>
                    <td>
                      <Pill tone="muted">{SOURCE_LABEL[bug.sourceProcess] ?? bug.sourceProcess}</Pill>
                    </td>
                    <td className="mono whitespace-nowrap">
                      {bug.occurrences} 次 / {bug.affectedUsers} 人
                    </td>
                    <td className="mono text-[11.5px] text-secondary">
                      {bug.appVersions.join(', ')}
                    </td>
                    <td>
                      <Pill tone={STATUS_TONE[bug.status]}>{STATUS_LABEL[bug.status]}</Pill>
                    </td>
                    <td className="text-[11.5px] text-faint whitespace-nowrap">
                      {formatDateTime(bug.lastSeenAt)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <BugDrawer fingerprint={selected} onClose={() => setSelected(null)} />
      {bugsQuery.isFetching && !bugsQuery.isLoading ? (
        <div className="sr-only" role="status">
          <Spinner label="正在刷新故障列表" />
        </div>
      ) : null}
    </>
  );
}
