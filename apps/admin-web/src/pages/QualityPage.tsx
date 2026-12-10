import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { BarChart3, RefreshCw, ThumbsDown, ThumbsUp, Wand2 } from 'lucide-react';
import { adminApi } from '../lib/api/endpoints';
import { qk } from '../hooks/queries';
import { formatDateTime, formatInt, formatPercent } from '../lib/format';
import { Card, CardBody, CardHeader } from '../components/ui/Card';
import { Button } from '../components/ui/Button';
import { Pill } from '../components/ui/Pill';
import { Segmented } from '../components/ui/Segmented';
import { EmptyState, ErrorState, LoadingBlock } from '../components/ui/States';

type RangeValue = '7' | '30' | '90';

const RANGE_OPTIONS: Array<{ value: RangeValue; label: string }> = [
  { value: '7', label: '近 7 天' },
  { value: '30', label: '近 30 天' },
  { value: '90', label: '近 90 天' },
];

function RateBar({ value, tone }: { value: number | null; tone: 'success' | 'warning' | 'danger' }) {
  const pct = value === null ? 0 : Math.max(0, Math.min(100, value * 100));
  const color =
    tone === 'success' ? 'var(--success)' : tone === 'warning' ? 'var(--warning)' : 'var(--danger)';
  return (
    <div className="flex items-center gap-2 min-w-[104px]">
      <div
        className="flex-1 rounded-full overflow-hidden"
        style={{ height: 5, background: 'var(--bg-muted)' }}
        aria-hidden="true"
      >
        <div style={{ width: `${pct}%`, height: '100%', background: color, borderRadius: 99 }} />
      </div>
      <span className="mono text-[11px] font-semibold" style={{ color }}>
        {formatPercent(value)}
      </span>
    </div>
  );
}

function TotalCell({ value }: { value: number }) {
  return <span className="mono text-[12px] font-semibold">{formatInt(value)}</span>;
}

export function QualityPage() {
  const [range, setRange] = useState<RangeValue>('30');
  const days = Number(range);
  const query = useQuery({
    queryKey: qk.evalQuality(days),
    queryFn: () => adminApi.evalQuality({ days }),
    staleTime: 30_000,
  });

  const report = query.data;
  const totals = report?.totals;

  return (
    <>
      <div
        className="rounded-[10px] px-3.5 py-2.5 flex items-start gap-2 text-[12px]"
        style={{
          background: 'var(--accent-soft)',
          border: '1px solid var(--accent-border)',
          color: 'var(--text-secondary)',
        }}
        role="note"
      >
        <BarChart3 size={15} className="mt-0.5 shrink-0" style={{ color: 'var(--accent)' }} aria-hidden="true" />
        <div>
          数据来自客户端「采纳 / 修正 / 点踩」反馈（<span className="mono">eval_samples</span>）。
          页面只展示聚合指标，不展示输入快照与交付物正文；采纳率 = 采纳样本 ÷ 全部样本，修正率与点踩率同理。
        </div>
      </div>

      <div className="kpi-grid">
        <Card>
          <CardBody>
            <div className="text-[11.5px] text-secondary">反馈样本</div>
            <div className="mono text-[24px] font-bold mt-1">{formatInt(totals?.total ?? 0)}</div>
            <div className="text-[10.5px] text-faint mt-1">近 {days} 天 · 含交付物与整任务反馈</div>
          </CardBody>
        </Card>
        <Card>
          <CardBody>
            <div className="text-[11.5px] text-secondary flex items-center gap-1.5">
              <ThumbsUp size={12} style={{ color: 'var(--success)' }} aria-hidden="true" />
              采纳率
            </div>
            <div className="mono text-[24px] font-bold mt-1" style={{ color: 'var(--success)' }}>
              {formatPercent(totals?.acceptRate ?? null)}
            </div>
            <div className="text-[10.5px] text-faint mt-1">{formatInt(totals?.accepted ?? 0)} 条采纳</div>
          </CardBody>
        </Card>
        <Card>
          <CardBody>
            <div className="text-[11.5px] text-secondary flex items-center gap-1.5">
              <Wand2 size={12} style={{ color: 'var(--warning)' }} aria-hidden="true" />
              修正率
            </div>
            <div className="mono text-[24px] font-bold mt-1" style={{ color: 'var(--warning)' }}>
              {formatPercent(totals?.correctionRate ?? null)}
            </div>
            <div className="text-[10.5px] text-faint mt-1">{formatInt(totals?.corrected ?? 0)} 条修正</div>
          </CardBody>
        </Card>
        <Card>
          <CardBody>
            <div className="text-[11.5px] text-secondary flex items-center gap-1.5">
              <ThumbsDown size={12} style={{ color: 'var(--danger)' }} aria-hidden="true" />
              点踩率
            </div>
            <div className="mono text-[24px] font-bold mt-1" style={{ color: 'var(--danger)' }}>
              {formatPercent(totals?.rejectRate ?? null)}
            </div>
            <div className="text-[10.5px] text-faint mt-1">{formatInt(totals?.rejected ?? 0)} 条点踩</div>
          </CardBody>
        </Card>
      </div>

      <Card>
        <CardHeader
          title="AI 员工质量"
          description={
            report
              ? `按员工聚合；统计生成于 ${formatDateTime(report.generatedAt)}`
              : '按员工聚合采纳 / 修正 / 点踩'
          }
          actions={
            <div className="flex items-center gap-2 flex-wrap">
              <Segmented
                value={range}
                onChange={setRange}
                options={RANGE_OPTIONS}
                ariaLabel="统计时间范围"
              />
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

        {query.isLoading ? <LoadingBlock rows={5} /> : null}
        {query.isError ? (
          <ErrorState
            message={(query.error as Error).message}
            onRetry={() => void query.refetch()}
          />
        ) : null}
        {report && report.totals.total === 0 ? (
          <EmptyState
            title={`近 ${days} 天还没有反馈样本`}
            description="客户端在任务完成后可对交付物「采纳 / 修正 / 点踩」，也可对整个任务提交观察结论；样本会沉淀在这里。"
            icon={<BarChart3 size={18} />}
          />
        ) : null}

        {report && report.totals.total > 0 ? (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>AI 员工</th>
                  <th>当前上架版本</th>
                  <th>样本</th>
                  <th>采纳 / 修正 / 点踩</th>
                  <th>采纳率</th>
                  <th>点踩率</th>
                  <th>最近反馈</th>
                </tr>
              </thead>
              <tbody>
                {report.employees.map((row) => (
                  <tr key={row.employeeKey}>
                    <td>
                      <div className="font-semibold text-[12.5px]">{row.employeeName}</div>
                      <div className="mono text-[10.5px] text-faint mt-0.5">{row.employeeKey}</div>
                    </td>
                    <td>
                      {row.employeeVersion ? (
                        <span className="mono text-[11.5px]">{row.employeeVersion}</span>
                      ) : (
                        <span className="text-[11px] text-faint">未知</span>
                      )}
                    </td>
                    <td>
                      <TotalCell value={row.total} />
                    </td>
                    <td>
                      <span className="mono text-[11.5px]">
                        <span style={{ color: 'var(--success)' }}>{row.accepted}</span>
                        {' / '}
                        <span style={{ color: 'var(--warning)' }}>{row.corrected}</span>
                        {' / '}
                        <span style={{ color: 'var(--danger)' }}>{row.rejected}</span>
                      </span>
                    </td>
                    <td>
                      <RateBar value={row.acceptRate} tone="success" />
                    </td>
                    <td>
                      <RateBar value={row.rejectRate} tone="danger" />
                    </td>
                    <td className="text-[11px] text-faint whitespace-nowrap">
                      {formatDateTime(row.lastFeedbackAt)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}
      </Card>

      {report && report.totals.total > 0 ? (
        <div className="grid gap-4 xl:grid-cols-2">
          <Card>
            <CardHeader
              title="按 Manifest 版本"
              description="输出反馈所属员工版本；历史样本缺少版本时回退到当前上架版本"
              actions={<Pill tone="muted">{report.versions.length} 个版本</Pill>}
            />
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>员工 / 版本</th>
                    <th>样本</th>
                    <th>采纳率</th>
                    <th>修正率</th>
                    <th>点踩率</th>
                  </tr>
                </thead>
                <tbody>
                  {report.versions.map((row) => (
                    <tr key={`${row.employeeKey}@${row.employeeVersion}`}>
                      <td>
                        <div className="text-[12px] font-semibold">{row.employeeName}</div>
                        <div className="mono text-[10.5px] text-faint mt-0.5">
                          {row.employeeKey} · v{row.employeeVersion}
                        </div>
                      </td>
                      <td>
                        <TotalCell value={row.total} />
                      </td>
                      <td>
                        <RateBar value={row.acceptRate} tone="success" />
                      </td>
                      <td>
                        <RateBar value={row.correctionRate} tone="warning" />
                      </td>
                      <td>
                        <RateBar value={row.rejectRate} tone="danger" />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>

          <Card>
            <CardHeader
              title="按 SOP 步骤"
              description="定位到具体 Skill 的反馈；「整任务」为未绑定交付物的任务级观察"
              actions={<Pill tone="muted">{report.skills.length} 个步骤</Pill>}
            />
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>SOP 步骤</th>
                    <th>样本</th>
                    <th>采纳率</th>
                    <th>修正率</th>
                    <th>点踩率</th>
                  </tr>
                </thead>
                <tbody>
                  {report.skills.map((row) => (
                    <tr key={row.stepSkill ?? '__task__'}>
                      <td>
                        {row.stepSkill ? (
                          <span className="mono text-[11.5px] break-all">{row.stepSkill}</span>
                        ) : (
                          <Pill tone="muted">整任务</Pill>
                        )}
                      </td>
                      <td>
                        <TotalCell value={row.total} />
                      </td>
                      <td>
                        <RateBar value={row.acceptRate} tone="success" />
                      </td>
                      <td>
                        <RateBar value={row.correctionRate} tone="warning" />
                      </td>
                      <td>
                        <RateBar value={row.rejectRate} tone="danger" />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        </div>
      ) : null}
    </>
  );
}
