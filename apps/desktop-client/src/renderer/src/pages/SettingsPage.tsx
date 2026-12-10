import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { UpdateStatus } from '../../../shared/ipc';
import { Cable, FolderOpen, Gauge, Info, KeyRound, Network, Plus, Puzzle, ShieldCheck, Trash2, UserCheck } from 'lucide-react';
import {
  getApproverSetting,
  listConnectors,
  listSkills,
  setApprover,
  usageStats,
} from '../lib/backend';
import { useAppStore } from '../store';
import { Button, Pill, Progress, Spinner, cn } from '../components/ui';

type Section =
  | 'connectors'
  | 'gateway'
  | 'skills'
  | 'plugins'
  | 'workspace'
  | 'browser'
  | 'approval'
  | 'usage'
  | 'about';

const NAV: Array<{ key: Section; label: string; icon: React.ElementType }> = [
  { key: 'connectors', label: 'MCP 连接器', icon: Cable },
  { key: 'gateway', label: '模型网关', icon: Network },
  { key: 'skills', label: '技能库', icon: KeyRound },
  { key: 'plugins', label: '插件 / 命令 / Hooks', icon: Puzzle },
  { key: 'workspace', label: '工作目录授权', icon: FolderOpen },
  { key: 'browser', label: '浏览器白名单', icon: ShieldCheck },
  { key: 'approval', label: '审批与边界', icon: UserCheck },
  { key: 'usage', label: '用量与成本', icon: Gauge },
  { key: 'about', label: '关于与更新', icon: Info },
];

export function SettingsPage() {
  const [section, setSection] = useState<Section>('connectors');
  return (
    <div className="flex-1 flex min-h-0">
      <aside className="w-[208px] shrink-0 border-r p-2" style={{ borderColor: 'var(--border)', background: 'var(--bg-rail)' }}>
        <div className="text-[12px] font-semibold muted px-2 py-1.5">设置</div>
        {NAV.map((n) => {
          const Icon = n.icon;
          return (
            <button
              key={n.key}
              onClick={() => setSection(n.key)}
              className={cn('w-full text-left px-2.5 py-2 rounded-[8px] text-[13px] flex items-center gap-2', section === n.key && 'font-semibold')}
              style={{ background: section === n.key ? 'var(--accent-soft)' : 'transparent', color: section === n.key ? 'var(--accent)' : 'var(--text-secondary)' }}
            >
              <Icon size={13} /> {n.label}
            </button>
          );
        })}
      </aside>
      <div className="flex-1 overflow-auto p-5">
        {section === 'connectors' ? <Connectors /> : null}
        {section === 'gateway' ? <ModelGateway /> : null}
        {section === 'skills' ? <Skills /> : null}
        {section === 'plugins' ? <Plugins /> : null}
        {section === 'workspace' ? <Workspace /> : null}
        {section === 'browser' ? <BrowserAllowlist /> : null}
        {section === 'approval' ? <Approvals /> : null}
        {section === 'usage' ? <Usage /> : null}
        {section === 'about' ? <About /> : null}
      </div>
    </div>
  );
}

function Panel({ title, desc, children }: { title: string; desc?: string; children: React.ReactNode }) {
  return (
    <div className="max-w-4xl">
      <div className="text-[15px] font-semibold">{title}</div>
      {desc ? <div className="text-[12.5px] muted mt-0.5 mb-3">{desc}</div> : <div className="mb-3" />}
      {children}
    </div>
  );
}

function Connectors() {
  const q = useQuery({ queryKey: ['connectors'], queryFn: listConnectors });
  if (q.isLoading) return <Spinner />;
  return (
    <Panel title="MCP 连接器" desc="所有工具调用必须经 MCP 契约；打“模拟”标记的连接器当前使用内置桩，未配置真实内网地址。">
      <div className="flex flex-col gap-2">
        {(q.data ?? []).map((c) => (
          <div key={c.id} className="card p-3 flex items-center justify-between">
            <div>
              <div className="text-[13.5px] font-medium flex items-center gap-2">
                {c.name}
                {c.mock ? <Pill tone="warning">模拟 · 未配置真实地址</Pill> : null}
              </div>
              <div className="text-[12px] muted mono mt-0.5">{c.toolKey} · {c.transportType} · {c.endpointOrCmd}</div>
            </div>
            <div className="flex items-center gap-2">
              <Pill tone={c.riskLevel === 'high' ? 'danger' : c.riskLevel === 'medium' ? 'warning' : 'success'}>{c.riskLevel}</Pill>
              <Pill tone={c.status === 'active' ? 'success' : 'muted'}>{c.status}</Pill>
            </div>
          </div>
        ))}
      </div>
    </Panel>
  );
}

function Skills() {
  const q = useQuery({ queryKey: ['skills'], queryFn: listSkills });
  if (q.isLoading) return <Spinner />;
  return (
    <Panel title="技能库" desc="技能采用 SKILL.md 格式并绑定版本；仅“已认证”技能可被流程引用。">
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-2">
        {(q.data ?? []).map((s) => (
          <div key={s.id} className="card p-3">
            <div className="flex items-center justify-between">
              <div className="text-[13.5px] font-medium">{s.name}</div>
              <Pill tone={s.status === 'certified' ? 'success' : s.status === 'reviewing' ? 'warning' : 'muted'}>{s.status}</Pill>
            </div>
            <div className="text-[12px] muted mono mt-0.5">{s.skillKey}@{s.version}</div>
            <div className="mt-1.5 flex items-center gap-2 text-[12px]">
              <Pill tone={s.riskLevel === 'high' ? 'danger' : s.riskLevel === 'medium' ? 'warning' : 'success'}>风险 {s.riskLevel}</Pill>
              <Pill tone={s.securityScanStatus === 'passed' ? 'success' : s.securityScanStatus === 'failed' ? 'danger' : 'warning'}>
                安全扫描 {s.securityScanStatus}
              </Pill>
            </div>
            {s.requiredMcpKeys.length ? (
              <div className="text-[12px] muted mt-1">依赖 MCP：{s.requiredMcpKeys.join('、')}</div>
            ) : null}
          </div>
        ))}
      </div>
    </Panel>
  );
}

function Plugins() {
  const items = [
    { name: 'sfdx-project-reviewer', kind: '技能包', desc: 'SF/DX 课题初审四步流水线（解析→查重→ROI→意见书）' },
    { name: 'local-filesystem', kind: 'MCP 服务', desc: '只读访问授权目录，写入限制在 _agent_output/ 内' },
    { name: 'local-playwright', kind: 'MCP 服务', desc: '内网页面访问，域名受托管策略白名单约束' },
    { name: '/review-contract', kind: '自定义命令', desc: '一键对当前任务执行合同条款比对' },
    { name: 'session-audit-hook', kind: 'Hook', desc: '每次任务结束后写入仅追加的 session_events 审计流' },
  ];
  return (
    <Panel title="插件 / 命令 / Hooks" desc="内网分发，全部来自可信来源；不支持外部插件市场直连。">
      <div className="flex flex-col gap-2">
        {items.map((it) => (
          <div key={it.name} className="card p-3 flex items-center justify-between">
            <div>
              <div className="text-[13.5px] font-medium mono">{it.name}</div>
              <div className="text-[12px] muted mt-0.5">{it.desc}</div>
            </div>
            <Pill tone="accent">{it.kind}</Pill>
          </div>
        ))}
      </div>
    </Panel>
  );
}

function Workspace() {
  const [folders, setFolders] = useState<string[]>([]);
  const [msg, setMsg] = useState('');
  useEffect(() => {
    window.agentAPI.workspace.getAuthorizedFolders().then(setFolders).catch(() => setFolders([]));
  }, []);
  async function add() {
    const p = await window.agentAPI.workspace.selectFolder();
    if (p) setFolders((prev) => (prev.includes(p) ? prev : [...prev, p]));
  }
  async function revoke(p: string) {
    await window.agentAPI.workspace.revokeFolder(p);
    setFolders((prev) => prev.filter((x) => x !== p));
  }
  return (
    <Panel title="工作目录授权" desc="AI 员工仅能读取已授权目录；所有产物写入固定子目录 _agent_output/，不会污染其他文件。">
      <div className="flex flex-col gap-2">
        {folders.length === 0 ? <div className="text-[13px] muted">尚未授权任何目录</div> : null}
        {folders.map((f) => (
          <div key={f} className="card p-3 flex items-center justify-between">
            <div className="mono text-[12.5px] truncate">{f}</div>
            <button className="p-1.5 rounded hover:bg-[var(--danger-soft)]" onClick={() => revoke(f)} aria-label="撤销授权">
              <Trash2 size={13} />
            </button>
          </div>
        ))}
        <Button className="w-fit" onClick={add}>
          <Plus size={13} /> 授权新目录
        </Button>
        <div className="text-[12px] muted mt-1">
          产物统一写入：<span className="mono">&lt;授权目录&gt;/_agent_output/</span>
        </div>
        {msg ? <div className="text-[12px]" style={{ color: 'var(--success)' }}>{msg}</div> : null}
        <button className="hidden" onClick={() => setMsg('')} aria-hidden />
      </div>
    </Panel>
  );
}

/**
 * 审批与边界：说明什么会触发人工审批，并让员工自己选择审批人。
 * 选择权归员工；未设置时回退部门管理员，管理员可在管理端代设。
 */
function Approvals() {
  const q = useQuery({ queryKey: ['approver-setting'], queryFn: getApproverSetting });
  const [picked, setPicked] = useState('');
  const [msg, setMsg] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (q.data) setPicked(q.data.approverId ?? '');
  }, [q.data]);

  async function save(approverId: string) {
    setSaving(true);
    setMsg('');
    try {
      const next = await setApprover(approverId || null);
      setPicked(next.approverId ?? '');
      setMsg(next.approverName ? `已保存：审批人 ${next.approverName}` : '已保存：未指定审批人，将回退到部门管理员');
      void q.refetch();
    } catch (err) {
      setMsg((err as Error).message || '保存失败');
    } finally {
      setSaving(false);
    }
  }

  return (
    <Panel
      title="审批与边界"
      desc="只有涉及企业系统的写入/删除/外发才需要人工审批；沙箱内的产物、草稿、读取都不再打断你。"
    >
      <div className="grid gap-3 md:grid-cols-2">
        <div className="card p-3.5">
          <div className="text-[13px] font-semibold">触发审批的动作</div>
          <ul className="mt-2 text-[12.5px] leading-relaxed muted space-y-1">
            <li>· 回写/删除企业系统数据（课题库、ERP、工单、台账）</li>
            <li>· 对外发送、群发广播、通知</li>
            <li>· 越出授权沙箱的路径操作、破坏性 git 操作</li>
          </ul>
        </div>
        <div className="card p-3.5">
          <div className="text-[13px] font-semibold">不触发审批</div>
          <ul className="mt-2 text-[12.5px] leading-relaxed muted space-y-1">
            <li>· 授权目录内的读取、解析、查重</li>
            <li>· 产物写入 <span className="mono">_agent_output/</span>、草稿、预览</li>
            <li>· 内网站点访问（由域名白名单负责拦截）</li>
          </ul>
        </div>
      </div>

      <div className="card p-3.5 mt-3">
        <div className="text-[13px] font-semibold">我的审批人</div>
        <div className="text-[12px] muted mt-1">
          优先级：你选择的人 → 部门管理员 → 平台管理员。管理员可在管理端为你代设，你随时可以在这里改回来。
        </div>
        {q.isLoading ? (
          <Spinner />
        ) : (
          <>
            <div className="mt-2.5 flex items-center gap-2">
              <select
                className="input flex-1"
                value={picked}
                disabled={saving}
                onChange={(e) => setPicked(e.target.value)}
                aria-label="选择审批人"
              >
                <option value="">未指定（回退部门管理员）</option>
                {(q.data?.candidates ?? []).map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} · {c.departmentName} · {c.role === 'dept_admin' ? '部门管理员' : c.role === 'platform_admin' ? '平台管理员' : '同事'}
                  </option>
                ))}
              </select>
              <Button
                variant="primary"
                disabled={saving || picked === (q.data?.approverId ?? '')}
                onClick={() => void save(picked)}
              >
                保存
              </Button>
            </div>
            <div className="mt-2 text-[12px] muted">
              当前：{q.data?.approverName ?? '未指定（执行到企业写入时会找部门管理员）'}
            </div>
          </>
        )}
        {msg ? (
          <div className="mt-2 text-[12px]" style={{ color: 'var(--success)' }}>
            {msg}
          </div>
        ) : null}
      </div>
    </Panel>
  );
}

function ModelGateway() {
  const policy = useAppStore((s) => s.policy);
  const gateway = String(policy?.policy['llm.gatewayUrl'] ?? '（未配置）');
  const model = String(policy?.policy['llm.defaultModel'] ?? '—');
  const locked = policy?.lockedFields.includes('llm.gatewayUrl');
  return (
    <Panel
      title="模型网关"
      desc="控制面调用模型服务的统一入口。地址、模型与 API Key 由企业管理员统一管理，客户端只读。"
    >
      <div className="card p-4">
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="text-[12px] muted">当前网关地址</div>
            <div className="mono text-[13px] mt-0.5 break-all">{gateway}</div>
          </div>
          <Pill tone={locked ? 'warning' : 'success'}>{locked ? '由企业管理员托管' : '策略已下发'}</Pill>
        </div>
        <div className="mt-3 text-[12px] muted">
          默认模型：<span className="mono" style={{ color: 'var(--text-secondary)' }}>{model}</span>
        </div>
        <div
          className="mt-4 rounded-[10px] p-3 text-[12.5px] leading-relaxed"
          style={{ background: 'var(--accent-soft)', color: 'var(--text-secondary)' }}
        >
          如需修改，请前往 <b>Bluejay Admin → 模型网关配置</b> 保存地址、模型与 API Key。
          保存后会立即同步到本客户端的有效策略中，无需重新发布策略或手工改配置。
        </div>
      </div>
    </Panel>
  );
}

function BrowserAllowlist() {
  const policy = useAppStore((s) => s.policy);
  const domains = (policy?.policy['browser.domainAllowlist'] as string[] | undefined) ?? [];
  const locked = policy?.lockedFields.includes('browser.domainAllowlist');
  return (
    <Panel title="浏览器域名白名单" desc="本地浏览器沙箱仅能访问以下内网域名；公司托管策略锁定项客户端不可修改。">
      <div className="card p-3">
        {locked ? (
          <div
            className="mb-2 flex items-start gap-2 rounded-[10px] p-2.5 text-[12px] leading-relaxed"
            style={{ background: 'var(--warning-soft)', color: 'var(--warning)' }}
          >
            <ShieldCheck size={13} className="mt-0.5 shrink-0" />
            <span>
              <b>由企业管理员托管</b> · 该白名单由公司策略强制锁定，客户端不可修改；
              如需调整，请在管理端「策略中心」更新后重新发布。
            </span>
          </div>
        ) : null}
        <div className="flex flex-wrap gap-1.5">
          {domains.length === 0 ? <span className="text-[13px] muted">未配置白名单</span> : null}
          {domains.map((d) => (
            <Pill key={d} tone={locked ? 'muted' : 'accent'}>{d}</Pill>
          ))}
        </div>
        <input
          className="input mt-3"
          placeholder={locked ? '已锁定，不可编辑' : '添加域名后回车'}
          disabled={locked}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !locked) (e.target as HTMLInputElement).value = '';
          }}
        />
      </div>
    </Panel>
  );
}

function Usage() {
  const q = useQuery({ queryKey: ['usage'], queryFn: usageStats });
  if (q.isLoading) return <Spinner />;
  const data = q.data;
  if (!data) return null;
  const maxCount = Math.max(1, ...data.heatmap.map((d) => d.count));
  const maxCost = Math.max(0.01, ...data.trend.map((d) => d.costCny));
  return (
    <Panel title="用量与成本" desc="按日统计任务量与 token 成本，用于部门预算与 ROI 复盘。">
      <div className="flex gap-3 mb-4">
        <Stat label="累计任务" value={String(data.totalTasks)} />
        <Stat label="累计成本" value={`¥${data.totalCostCny.toFixed(2)}`} />
      </div>
      <div className="card p-3 mb-3">
        <div className="text-[12.5px] font-medium secondary mb-2">近 21 周活跃热力图</div>
        <div className="flex flex-wrap gap-1" style={{ maxWidth: 520 }}>
          {data.heatmap.map((d) => {
            const t = d.count / maxCount;
            return (
              <span
                key={d.day}
                title={`${d.day}: ${d.count} 次`}
                className="h-3.5 w-3.5 rounded-[3px]"
                style={{ background: `rgba(79,70,229,${0.12 + t * 0.8})` }}
              />
            );
          })}
        </div>
      </div>
      <div className="card p-3">
        <div className="text-[12.5px] font-medium secondary mb-2">近 14 天成本趋势</div>
        <div className="flex items-end gap-1 h-24">
          {data.trend.map((d) => (
            <div key={d.day} className="flex-1 flex flex-col items-center justify-end" title={`${d.day}: ¥${d.costCny.toFixed(2)} · ${d.tokens} tok`}>
              <div className="w-full rounded-t-[3px]" style={{ height: `${(d.costCny / maxCost) * 100}%`, background: 'var(--accent)', minHeight: 2 }} />
            </div>
          ))}
        </div>
      </div>
    </Panel>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="card px-3 py-2 flex-1">
      <div className="text-[12px] muted">{label}</div>
      <div className="text-[20px] font-semibold">{value}</div>
    </div>
  );
}

function About() {
  const info = useAppStore((s) => s.info);
  const [status, setStatus] = useState<UpdateStatus | null>(null);
  const [health, setHealth] = useState<{ filesystem: string; playwright: string; cli: string } | null>(null);

  useEffect(() => {
    window.agentAPI.updater.getStatus().then(setStatus).catch(() => setStatus(null));
    window.agentAPI.localMcp.getHealthStatus().then(setHealth).catch(() => setHealth(null));
  }, []);

  async function check() {
    const s = await window.agentAPI.updater.check();
    setStatus(s);
  }

  return (
    <Panel title="关于与更新" desc="全内网离线更新通道（generic 源指向内网 OTA 服务），不上报任何遥测。">
      <div className="card p-4 flex flex-col gap-2">
        <Row k="应用版本" v={info?.version ?? '-'} />
        <Row k="平台 / 架构" v={`${info?.platform ?? '-'} / ${info?.arch ?? '-'}`} />
        <Row k="控制面地址" v={info?.controlPlaneUrl || '（模拟）'} />
        <Row k="设备 ID" v={info?.deviceId ?? '-'} />
        <Row k="运行模式" v={info?.mock ? '演示（Mock）' : '生产'} />
      </div>

      <div className="card p-4 mt-3">
        <div className="flex items-center justify-between">
          <div className="text-[13.5px] font-medium">更新状态</div>
          <Button onClick={check}>检查更新</Button>
        </div>
        <div className="text-[12.5px] muted mt-2">
          当前：{status ? labelForUpdate(status.state) : '未知'}
          {status?.version ? ` · 最新 ${status.version}` : ''}
        </div>
        {status?.state === 'downloading' && status.progress != null ? (
          <div className="mt-2">
            <Progress value={status.progress} />
          </div>
        ) : null}
        {status?.state === 'downloaded' ? (
          <Button variant="primary" className="mt-2" onClick={() => window.agentAPI.updater.install()}>
            立即安装并重启
          </Button>
        ) : status?.state === 'available' || status?.state === 'downloading' ? (
          <div className="text-[12px] muted mt-2">正在后台下载更新，完成后可安装（退出应用时也会自动安装）。</div>
        ) : null}
      </div>

      <div className="card p-4 mt-3">
        <div className="text-[13.5px] font-medium mb-2">本地工具健康</div>
        <div className="flex gap-2">
          <HealthPill label="文件系统" s={health?.filesystem} />
          <HealthPill label="浏览器" s={health?.playwright} />
          <HealthPill label="CLI" s={health?.cli} />
        </div>
      </div>
    </Panel>
  );
}

function Row({ k, v }: { k: string; v: string }) {
  return (
    <div className="flex items-center justify-between text-[13px]">
      <span className="muted">{k}</span>
      <span className="mono">{v}</span>
    </div>
  );
}

function HealthPill({ label, s }: { label: string; s?: string }) {
  const tone = s === 'ready' ? 'success' : s === 'running' ? 'accent' : s === 'error' ? 'danger' : 'muted';
  return (
    <Pill tone={tone}>
      {label} · {s ?? '未知'}
    </Pill>
  );
}

function labelForUpdate(s: string): string {
  switch (s) {
    case 'idle': return '空闲';
    case 'checking': return '检查中…';
    case 'available': return '有可用更新';
    case 'not-available': return '已是最新版本';
    case 'downloading': return '下载中…';
    case 'downloaded': return '已下载，等待安装';
    case 'error': return '检查失败';
    case 'disabled': return '更新通道未启用';
    case 'mock': return '演示模式（跳过真实更新）';
    default: return s;
  }
}
