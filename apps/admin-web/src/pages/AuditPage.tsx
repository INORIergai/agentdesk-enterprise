import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  RefreshCw,
  Search,
  ShieldAlert,
  X,
} from 'lucide-react';
import type { AuditLogEntry } from '@agentdesk/shared-types';
import { adminApi } from '../lib/api/endpoints';
import { qk } from '../hooks/queries';
import { formatDateTime } from '../lib/format';
import { Card, CardHeader } from '../components/ui/Card';
import { Button } from '../components/ui/Button';
import { Pill, SeverityPill } from '../components/ui/Pill';
import { Segmented } from '../components/ui/Segmented';
import { EmptyState, ErrorState, LoadingBlock } from '../components/ui/States';

const RISK_LABEL: Record<string, string> = { low: '低', medium: '中', high: '高' };

function toStartIso(date: string): string | undefined {
  if (!date) return undefined;
  const d = new Date(`${date}T00:00:00`);
  return Number.isNaN(d.getTime()) ? undefined : d.toISOString();
}

function toEndIso(date: string): string | undefined {
  if (!date) return undefined;
  const d = new Date(`${date}T23:59:59.999`);
  return Number.isNaN(d.getTime()) ? undefined : d.toISOString();
}

function AuditRow({ entry }: { entry: AuditLogEntry }) {
  const [expanded, setExpanded] = useState(false);
  return (
    <>
      <tr className="clickable-row" onClick={() => setExpanded((v) => !v)}>
        <td className="mono text-[11.5px] text-faint whitespace-nowrap">
          {formatDateTime(entry.createdAt)}
        </td>
        <td>
          <div className="flex items-center gap-1.5 flex-wrap">
            <Pill tone={entry.source === 'admin' ? 'accent' : 'muted'}>
              {entry.source === 'admin' ? '管理端' : '会话事件'}
            </Pill>
            <span className="text-[11.5px]">{entry.actorName ?? 'System'}</span>
          </div>
        </td>
        <td>
          <div className="font-semibold text-[12px]">{entry.action}</div>
          <div className="text-[11px] text-faint truncate max-w-[360px]">
            {entry.targetType ? `${entry.targetType} · ` : ''}
            {entry.targetId ?? '—'}
          </div>
        </td>
        <td>
          <SeverityPill value={entry.riskLevel} />
          <span className="ml-1 text-[10.5px] text-faint">{RISK_LABEL[entry.riskLevel]}</span>
        </td>
        <td>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            aria-expanded={expanded}
            aria-label={`${expanded ? '收起' : '展开'} ${entry.action} 详情`}
            onClick={(e) => {
              e.stopPropagation();
              setExpanded((v) => !v);
            }}
          >
            <ChevronDown
              size={13}
              style={{ transform: expanded ? 'rotate(180deg)' : undefined, transition: 'transform 0.15s' }}
              aria-hidden="true"
            />
            {expanded ? '收起' : '详情'}
          </button>
        </td>
      </tr>
      {expanded ? (
        <tr>
          <td colSpan={5} style={{ background: 'var(--bg-subtle)' }}>
            <pre
              className="mono text-[11px] leading-relaxed p-3 rounded-lg overflow-x-auto m-0"
              style={{ background: 'var(--code-bg)', color: 'var(--code-text)' }}
            >
              {JSON.stringify(entry.detail, null, 2)}
            </pre>
            <div className="text-[10.5px] text-faint mt-1.5">
              事件 ID {entry.id} · only-append 不可修改/删除
            </div>
          </td>
        </tr>
      ) : null}
    </>
  );
}

export function AuditPage() {
  const [source, setSource] = useState<'all' | 'admin' | 'session'>('all');
  const [searchText, setSearchText] = useState('');
  const [appliedAction, setAppliedAction] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [limit, setLimit] = useState(20);
  const [offset, setOffset] = useState(0);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setAppliedAction(searchText.trim());
      setOffset(0);
    }, 350);
    return () => window.clearTimeout(timer);
  }, [searchText]);

  const dateError =
    fromDate && toDate && new Date(fromDate).getTime() > new Date(toDate).getTime()
      ? '开始日期不能晚于结束日期'
      : null;

  const query = useQuery({
    queryKey: qk.audit({ source, action: appliedAction, from: fromDate, to: toDate, limit, offset }),
    queryFn: () =>
      adminApi.audit({
        source: source === 'all' ? '' : source,
        action: appliedAction,
        from: toStartIso(fromDate),
        to: toEndIso(toDate),
        limit,
        offset,
      }),
    enabled: !dateError,
  });

  const total = query.data?.total ?? 0;
  const items = query.data?.items ?? [];
  const page = Math.floor(offset / limit) + 1;
  const totalPages = Math.max(1, Math.ceil(total / limit));
  const start = total === 0 ? 0 : offset + 1;
  const end = Math.min(offset + limit, total);

  const resetFilters = () => {
    setSource('all');
    setSearchText('');
    setAppliedAction('');
    setFromDate('');
    setToDate('');
    setOffset(0);
  };

  return (
    <Card>
      <CardHeader
        title="全局审计日志"
        description="only-append 不可变事件流，合并 admin_audit_logs 与 session_events；覆盖策略下发、OTA、通知、Bug 与高风险动作"
        actions={
          <div className="flex items-center gap-2">
            <Pill tone="muted">
              <ShieldAlert size={10} aria-hidden="true" />
              不可篡改
            </Pill>
            <Button
              variant="surface"
              size="sm"
              onClick={() => void query.refetch()}
              icon={<RefreshCw size={12} />}
              loading={query.isFetching}
            >
              刷新
            </Button>
          </div>
        }
      />

      <div className="px-4.5 py-3 border-b border-line flex flex-wrap items-end gap-2.5" style={{ padding: '12px 18px' }}>
        <div>
          <span className="field-label">事件来源</span>
          <Segmented
            ariaLabel="按事件来源筛选"
            value={source}
            onChange={(v) => {
              setSource(v);
              setOffset(0);
            }}
            options={[
              { value: 'all', label: '全部' },
              { value: 'admin', label: '管理端' },
              { value: 'session', label: '会话事件' },
            ]}
          />
        </div>

        <div style={{ minWidth: 220 }}>
          <label className="field-label" htmlFor="audit-search">
            搜索摘要 / 操作人 / 目标
          </label>
          <div className="relative">
            <Search
              size={13}
              className="absolute left-2.5 top-1/2 -translate-y-1/2 text-faint"
              aria-hidden="true"
            />
            <input
              id="audit-search"
              className="input"
              style={{ paddingLeft: 28, paddingRight: searchText ? 28 : undefined }}
              value={searchText}
              placeholder="例如：策略下发、Bug、admin@corp.local"
              onChange={(e) => setSearchText(e.target.value)}
            />
            {searchText ? (
              <button
                type="button"
                className="absolute right-2 top-1/2 -translate-y-1/2 text-faint hover:text-ink"
                onClick={() => setSearchText('')}
                aria-label="清空搜索"
              >
                <X size={13} aria-hidden="true" />
              </button>
            ) : null}
          </div>
        </div>

        <div>
          <label className="field-label" htmlFor="audit-from">
            开始日期
          </label>
          <input
            id="audit-from"
            type="date"
            className="input mono"
            style={{ width: 150 }}
            value={fromDate}
            onChange={(e) => {
              setFromDate(e.target.value);
              setOffset(0);
            }}
          />
        </div>
        <div>
          <label className="field-label" htmlFor="audit-to">
            结束日期
          </label>
          <input
            id="audit-to"
            type="date"
            className="input mono"
            style={{ width: 150 }}
            value={toDate}
            onChange={(e) => {
              setToDate(e.target.value);
              setOffset(0);
            }}
          />
        </div>

        <div>
          <label className="field-label" htmlFor="audit-limit">
            每页
          </label>
          <select
            id="audit-limit"
            className="select"
            style={{ width: 88 }}
            value={limit}
            onChange={(e) => {
              setLimit(Number(e.target.value));
              setOffset(0);
            }}
          >
            <option value={20}>20 条</option>
            <option value={50}>50 条</option>
          </select>
        </div>

        <Button variant="ghost" size="sm" onClick={resetFilters} className="ml-auto">
          重置筛选
        </Button>
      </div>

      {dateError ? (
        <div className="px-4 py-2 text-[12px]" style={{ color: 'var(--danger)' }} role="alert">
          {dateError}
        </div>
      ) : null}

      {query.isLoading ? (
        <LoadingBlock rows={8} label="正在加载审计日志" />
      ) : query.isError ? (
        <ErrorState
          message={query.error instanceof Error ? query.error.message : '无法读取审计日志'}
          onRetry={() => void query.refetch()}
        />
      ) : items.length === 0 ? (
        <EmptyState
          title="没有匹配的审计事件"
          description="调整来源、搜索词或日期范围后重试。审计事件不可删除。"
          action={
            <Button variant="surface" size="sm" onClick={resetFilters}>
              重置筛选
            </Button>
          }
        />
      ) : (
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>时间戳</th>
                <th>来源 / 操作人</th>
                <th>事件摘要 / 目标</th>
                <th>风险等级</th>
                <th>详情</th>
              </tr>
            </thead>
            <tbody>
              {items.map((entry) => (
                <AuditRow key={`${entry.source}-${entry.id}`} entry={entry} />
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div
        className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 border-t border-line"
        style={{ padding: '12px 18px' }}
      >
        <span className="text-[11.5px] text-faint mono">
          {start}–{end} / 共 {total} 条 · 第 {page} / {totalPages} 页
        </span>
        <div className="flex items-center gap-1.5">
          <Button
            variant="surface"
            size="sm"
            disabled={offset <= 0 || query.isFetching}
            onClick={() => setOffset(Math.max(0, offset - limit))}
            icon={<ChevronLeft size={12} />}
          >
            上一页
          </Button>
          <Button
            variant="surface"
            size="sm"
            disabled={offset + limit >= total || query.isFetching}
            onClick={() => setOffset(offset + limit)}
          >
            下一页
            <ChevronRight size={12} />
          </Button>
        </div>
      </div>
    </Card>
  );
}
