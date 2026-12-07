import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { AiEmployeeSummary } from '@agentdesk/shared-types';
import { Building2, Lock, Rocket, Search, ShieldCheck, User, Users } from 'lucide-react';
import { getEmployee, listEmployees } from '../lib/backend';
import { Button, Pill, Segmented, Spinner, cn } from '../components/ui';

type Scope = 'company' | 'department' | 'private';

const STATUS_LABEL: Record<string, string> = {
  draft: '草稿',
  reviewing: '审核中',
  certified: '已认证',
  retired: '已下架',
};

export function MarketPage({ onUse }: { onUse: (employeeKey: string) => void }) {
  const [scope, setScope] = useState<Scope | 'all'>('all');
  const [keyword, setKeyword] = useState('');
  const [selectedKey, setSelectedKey] = useState<string>('');

  const listQ = useQuery({
    queryKey: ['employees', scope],
    queryFn: () => listEmployees(scope === 'all' ? undefined : scope),
  });
  const detailQ = useQuery({
    queryKey: ['employee', selectedKey],
    queryFn: () => getEmployee(selectedKey),
    enabled: Boolean(selectedKey),
  });

  const employees = useMemo(() => {
    const all = listQ.data ?? [];
    const kw = keyword.trim().toLowerCase();
    return kw ? all.filter((e) => e.name.toLowerCase().includes(kw) || e.mission.toLowerCase().includes(kw)) : all;
  }, [listQ.data, keyword]);

  const active = detailQ.data;

  return (
    <div className="flex-1 flex min-h-0">
      <div className="flex-1 flex flex-col min-w-0">
        <div className="px-5 py-3 border-b flex items-center justify-between gap-3" style={{ borderColor: 'var(--border)', background: 'var(--bg-surface)' }}>
          <div>
            <div className="text-[15px] font-semibold">AI 员工市场</div>
            <div className="text-[11.5px] muted">公司级 / 部门级 / 个人级三层可见性，按需雇用即可使用</div>
          </div>
          <div className="flex items-center gap-2">
            <div className="relative">
              <Search size={13} className="absolute left-2 top-1/2 -translate-y-1/2 muted" />
              <input
                className="input pl-7 w-52"
                placeholder="搜索名称或使命"
                value={keyword}
                onChange={(e) => setKeyword(e.target.value)}
              />
            </div>
            <Segmented<Scope | 'all'>
              value={scope}
              onChange={(v) => setScope(v)}
              options={[
                { value: 'all', label: '全部' },
                { value: 'company', label: '公司' },
                { value: 'department', label: '部门' },
                { value: 'private', label: '个人' },
              ]}
            />
          </div>
        </div>

        <div className="flex-1 overflow-auto p-5">
          {listQ.isLoading ? <Spinner /> : null}
          {!listQ.isLoading && employees.length === 0 ? (
            <div className="text-[12px] muted text-center py-10">没有匹配的 AI 员工</div>
          ) : null}
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-3">
            {employees.map((e) => (
              <EmployeeCard
                key={e.employeeKey}
                emp={e}
                active={selectedKey === e.employeeKey}
                onOpen={() => setSelectedKey(e.employeeKey)}
                onUse={() => onUse(e.employeeKey)}
              />
            ))}
          </div>
        </div>
      </div>

      {/* 详情栏 */}
      <aside className="w-[400px] shrink-0 border-l overflow-auto" style={{ borderColor: 'var(--border)', background: 'var(--bg-surface)' }}>
        {!selectedKey ? (
          <div className="h-full flex items-center justify-center text-[12px] muted text-center px-8">
            选择左侧任一 AI 员工查看完整 Role Manifest、流程、工具边界与评测配置
          </div>
        ) : detailQ.isLoading ? (
          <Spinner />
        ) : active ? (
          <div className="p-4">
            <div className="flex items-center justify-between">
              <div>
                <div className="text-[14px] font-semibold">{active.name}</div>
                <div className="text-[11px] muted mono">{active.employeeKey} · v{active.version}</div>
              </div>
              <Pill tone={active.status === 'certified' ? 'success' : active.status === 'reviewing' ? 'warning' : 'muted'}>
                {STATUS_LABEL[active.status] ?? active.status}
              </Pill>
            </div>
            <p className="text-[12px] secondary mt-2 leading-relaxed">{active.mission}</p>
            <div className="mt-3 flex gap-2">
              <Button variant="primary" className="flex-1" onClick={() => onUse(active.employeeKey)}>
                <Rocket size={13} /> 在工作台使用
              </Button>
            </div>

            <Section title="审批模式">
              <Pill tone={active.acceptMode === 'auto' ? 'success' : active.acceptMode === 'observe' ? 'info' : 'muted'}>
                {active.acceptMode === 'auto' ? '自动采纳' : active.acceptMode === 'observe' ? '观察模式（人工反馈）' : '人工确认'}
              </Pill>
            </Section>

            <Section title="执行流程">
              <ol className="flex flex-col gap-1.5">
                {active.manifest.process.map((p, i) => (
                  <li key={i} className="text-[11.5px] flex gap-2">
                    <span className="mono shrink-0" style={{ color: 'var(--accent)' }}>{i + 1}.</span>
                    <span>
                      {p.step}
                      <span className="mono muted ml-1">[{p.skill}]</span>
                    </span>
                  </li>
                ))}
              </ol>
            </Section>

            <Section title="工具边界">
              <div className="flex flex-col gap-1">
                {active.manifest.tools.allow.map((t) => (
                  <div key={t} className="text-[11px] inline-flex items-center gap-1" style={{ color: 'var(--success)' }}>
                    <ShieldCheck size={11} /> {t}
                  </div>
                ))}
                {active.manifest.tools.deny.map((t) => (
                  <div key={t} className="text-[11px] inline-flex items-center gap-1" style={{ color: 'var(--danger)' }}>
                    <Lock size={11} /> {t}
                  </div>
                ))}
              </div>
            </Section>

            <Section title="边界约束">
              <div className="grid grid-cols-2 gap-2 text-[11px]">
                <Meta label="最大循环" value={String(active.manifest.boundaries.max_loops)} />
                <Meta label="单任务预算" value={`¥${active.manifest.boundaries.budget_per_task_cny}`} />
                <Meta label="写权限" value={active.manifest.boundaries.write_policy} />
                <Meta label="数据范围" value={active.manifest.boundaries.data_scope.join('、')} />
              </div>
            </Section>

            {active.manifest.boundaries.approval?.high_risk?.length ? (
              <Section title="高风险审批项">
                <ul className="list-disc pl-4 text-[11px] secondary">
                  {active.manifest.boundaries.approval.high_risk.map((h) => (
                    <li key={h}>{h}</li>
                  ))}
                </ul>
              </Section>
            ) : null}

            <Section title="交付物">
              <ul className="list-disc pl-4 text-[11px] secondary">
                {active.manifest.deliverables.map((d) => (
                  <li key={d}>{d}</li>
                ))}
              </ul>
            </Section>

            <Section title="Role Manifest (YAML)">
              <pre className="text-[10.5px] leading-relaxed p-2 rounded-[8px] overflow-auto max-h-64 mono" style={{ background: 'var(--bg-muted)' }}>
                {active.manifestYaml}
              </pre>
            </Section>
          </div>
        ) : null}
      </aside>
    </div>
  );
}

function EmployeeCard({
  emp,
  active,
  onOpen,
  onUse,
}: {
  emp: AiEmployeeSummary;
  active: boolean;
  onOpen: () => void;
  onUse: () => void;
}) {
  const visIcon = emp.visibility === 'company' ? <Building2 size={11} /> : emp.visibility === 'department' ? <Users size={11} /> : <User size={11} />;
  return (
    <div
      className={cn('card p-3.5 cursor-pointer transition-shadow hover:shadow-md', active && 'ring-2')}
      style={active ? ({ boxShadow: '0 0 0 2px var(--accent)' } as React.CSSProperties) : undefined}
      onClick={onOpen}
    >
      <div className="flex items-start justify-between">
        <div className="min-w-0">
          <div className="text-[13px] font-semibold truncate">{emp.name}</div>
          <div className="text-[10.5px] muted mono">{emp.employeeKey} · v{emp.version}</div>
        </div>
        <Pill tone={emp.visibility === 'company' ? 'info' : emp.visibility === 'department' ? 'accent' : 'muted'}>
          <span className="inline-flex items-center gap-1">{visIcon}{emp.visibility === 'company' ? '公司' : emp.visibility === 'department' ? '部门' : '个人'}</span>
        </Pill>
      </div>
      <p className="text-[11.5px] secondary mt-2 line-clamp-2 h-9">{emp.mission}</p>
      <div className="mt-2 flex items-center justify-between">
        <div className="flex items-center gap-1.5">
          <Pill tone={emp.status === 'certified' ? 'success' : emp.status === 'reviewing' ? 'warning' : 'muted'}>
            {STATUS_LABEL[emp.status] ?? emp.status}
          </Pill>
          <span className="text-[10.5px] muted">{emp.departmentName}</span>
        </div>
        <Button
          onClick={(ev) => {
            ev.stopPropagation();
            onUse();
          }}
        >
          使用
        </Button>
      </div>
    </div>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="mt-4">
      <div className="text-[11px] font-semibold muted uppercase tracking-wide mb-1.5">{title}</div>
      {children}
    </div>
  );
}

function Meta({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-[6px] px-2 py-1.5" style={{ background: 'var(--bg-muted)' }}>
      <div className="muted">{label}</div>
      <div className="font-medium truncate" title={value}>{value}</div>
    </div>
  );
}
