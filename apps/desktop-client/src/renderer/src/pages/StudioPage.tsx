import { useState } from 'react';
import type { RoleManifest, Visibility } from '@agentdesk/shared-types';
import type { ManifestIssue } from '@agentdesk/manifest-ast';
import { Beaker, Bug, FileCode2, Plus, Save, Trash2, X } from 'lucide-react';
import { Button, Tabs } from '../components/ui';
import { StepCard, type StepState } from '../components/workbench-parts';

type StudioTab = 'identity' | 'process' | 'tools' | 'delivery';

const EMPTY: RoleManifest = {
  id: 'new-ai-employee',
  name: '新建 AI 员工',
  version: '0.1.0',
  owner: '',
  visibility: 'private',
  status: 'draft',
  persona: { identity: '', communication: '' },
  mission: '',
  process: [{ step: '', skill: '' }],
  deliverables: [''],
  success_metrics: [''],
  tools: { allow: [], deny: [] },
  boundaries: { max_loops: 6, budget_per_task_cny: 3, data_scope: [], write_policy: 'workspace_output_only', approval: { high_risk: [] } },
  triggers: [{ type: 'desktop_chat' }],
  eval: { accept_mode: 'observe', golden_dataset_id: '' },
};

export function StudioPage() {
  const [tab, setTab] = useState<StudioTab>('identity');
  const [view, setView] = useState<'form' | 'yaml'>('form');
  const [m, setM] = useState<RoleManifest>(EMPTY);
  const [toast, setToast] = useState('');
  const [debugOpen, setDebugOpen] = useState(false);
  const [steps, setSteps] = useState<StepState[]>([]);
  const [running, setRunning] = useState(false);
  const [yamlText, setYamlText] = useState('');
  const [yamlErrors, setYamlErrors] = useState<ManifestIssue[]>([]);

  function patch(updater: (draft: RoleManifest) => void) {
    setM((prev) => {
      const next: RoleManifest = JSON.parse(JSON.stringify(prev));
      updater(next);
      return next;
    });
  }

  function showToast(msg: string) {
    setToast(msg);
    setTimeout(() => setToast(''), 2400);
  }

  /** 表单与 YAML 共用同一份强类型 Manifest；YAML 存在语法错误时禁止切回表单视图。 */
  async function switchView(next: 'form' | 'yaml') {
    if (next === view) return;
    try {
      const ast = await import('@agentdesk/manifest-ast');
      if (next === 'yaml') {
        setYamlText(ast.manifestToYaml(m));
        setYamlErrors([]);
        setView('yaml');
        return;
      }
      const result = ast.parseYaml(yamlText);
      if (!result.syntaxOk) {
        setYamlErrors(result.errors);
        showToast('YAML 存在语法错误，已禁止切回表单视图');
        return;
      }
      if (result.data) setM(normalizeManifest(result.data));
      setYamlErrors(result.errors);
      if (!result.valid) showToast('已切回表单，部分字段未通过 Schema 校验，请补全');
      setView('form');
    } catch (err) {
      showToast((err as Error).message || 'YAML 解析器加载失败');
    }
  }

  async function runDebug() {
    setDebugOpen(true);
    setSteps([]);
    setRunning(true);
    for (let i = 0; i < m.process.length; i += 1) {
      const p = m.process[i]!;
      const skillRef = p.skill || `skill-${i}`;
      setSteps((prev) => [...prev.filter((s) => s.skillRef !== skillRef), { key: skillRef, skillRef, title: p.step || `步骤 ${i + 1}`, status: 'running' }]);
      // eslint-disable-next-line no-await-in-loop
      await new Promise((r) => setTimeout(r, 650));
      setSteps((prev) =>
        prev.map((s) => (s.skillRef === skillRef ? { ...s, status: 'success', durationMs: 420 + i * 130, costCny: 0.03 } : s)),
      );
    }
    setRunning(false);
  }

  return (
    <div className="flex-1 flex flex-col min-h-0">
      <div className="px-5 py-3 border-b flex items-center justify-between" style={{ borderColor: 'var(--border)', background: 'var(--bg-surface)' }}>
        <div>
          <div className="text-[15px] font-semibold">构建中心 · AI 员工工坊</div>
          <div className="text-[11.5px] muted">以强类型 Role Manifest 定义员工，支持表单 / YAML 双模编辑与本地试运行</div>
        </div>
        <div className="flex items-center gap-2">
          <div className="inline-flex rounded-[8px] p-0.5" style={{ background: 'var(--bg-muted)' }}>
            {(['form', 'yaml'] as const).map((v) => (
              <button
                key={v}
                onClick={() => switchView(v)}
                className="px-3 py-1 rounded-[6px] text-[12px] font-medium"
                style={view === v ? { background: 'var(--bg-surface)', boxShadow: 'var(--shadow-sm)' } : { color: 'var(--text-muted)' }}
              >
                {v === 'form' ? '表单' : 'YAML'}
              </button>
            ))}
          </div>
          <Button onClick={() => showToast('已保存为本地草稿（未发布到控制面）')}>
            <Save size={13} /> 保存草稿
          </Button>
          <Button variant="primary" onClick={runDebug} disabled={running}>
            <Beaker size={13} /> 本地试运行
          </Button>
        </div>
      </div>

      <div className="flex-1 overflow-auto p-5">
        <div className="max-w-3xl mx-auto">
          {view === 'yaml' ? (
            <div className="card p-0 overflow-hidden">
              <div className="px-3 py-2 border-b flex items-center gap-1.5 text-[12px] secondary" style={{ borderColor: 'var(--border)' }}>
                <FileCode2 size={13} /> role-manifest.yaml（与表单共用同一份强类型 Manifest；语法错误时禁止切回表单）
              </div>
              <textarea
                className="w-full p-4 text-[11px] leading-relaxed mono resize-none outline-none bg-transparent"
                style={{ minHeight: 420, maxHeight: '70vh', fontFamily: 'ui-monospace, monospace' }}
                value={yamlText}
                spellCheck={false}
                onChange={(e) => {
                  const text = e.target.value;
                  setYamlText(text);
                  void import('@agentdesk/manifest-ast')
                    .then((ast) => setYamlErrors(ast.parseYaml(text).errors))
                    .catch(() => setYamlErrors([]));
                }}
                aria-label="Role Manifest YAML"
              />
              {yamlErrors.length ? (
                <div className="px-4 py-2 border-t text-[11px]" style={{ borderColor: 'var(--border)', color: 'var(--danger)', background: 'var(--danger-soft)' }}>
                  {yamlErrors.slice(0, 4).map((err, i) => (
                    <div key={i}>{err.line != null ? `第 ${err.line} 行：` : ''}{err.message}</div>
                  ))}
                </div>
              ) : null}
            </div>
          ) : (
            <div className="card p-4">
              <Tabs<StudioTab>
                value={tab}
                onChange={setTab}
                tabs={[
                  { value: 'identity', label: '身份与使命' },
                  { value: 'process', label: '流程与技能' },
                  { value: 'tools', label: '工具与边界' },
                  { value: 'delivery', label: '交付与评测' },
                ]}
              />
              <div className="pt-4">
                {tab === 'identity' ? <IdentityForm m={m} patch={patch} /> : null}
                {tab === 'process' ? <ProcessForm m={m} patch={patch} /> : null}
                {tab === 'tools' ? <ToolsForm m={m} patch={patch} /> : null}
                {tab === 'delivery' ? <DeliveryForm m={m} patch={patch} /> : null}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Live Debug Drawer */}
      <div
        className="border-t transition-all overflow-hidden"
        style={{ borderColor: 'var(--border)', background: 'var(--bg-surface)', maxHeight: debugOpen ? 320 : 0 }}
      >
        <div className="px-4 py-2 flex items-center justify-between border-b" style={{ borderColor: 'var(--border)' }}>
          <div className="text-[12px] font-semibold inline-flex items-center gap-1.5">
            <Bug size={13} /> Live Debug · 本地模拟执行流
          </div>
          <button onClick={() => setDebugOpen(false)} className="p-1 rounded hover:bg-[var(--bg-muted)]" aria-label="关闭调试抽屉">
            <X size={14} />
          </button>
        </div>
        <div className="p-3 overflow-auto" style={{ maxHeight: 270 }}>
          {steps.length === 0 ? (
            <div className="text-[11.5px] muted">点击「本地试运行」按当前流程逐步模拟执行。</div>
          ) : (
            <div className="flex flex-col gap-2">
              {steps.map((s) => (
                <StepCard key={s.key} step={s} />
              ))}
            </div>
          )}
        </div>
      </div>

      {toast ? (
        <div className="fixed bottom-4 left-1/2 -translate-x-1/2 px-3 py-1.5 rounded-[8px] text-[12px] text-white" style={{ background: 'var(--text-primary)', zIndex: 60 }}>
          {toast}
        </div>
      ) : null}
    </div>
  );
}

type Patch = (updater: (draft: RoleManifest) => void) => void;

function IdentityForm({ m, patch }: { m: RoleManifest; patch: Patch }) {
  return (
    <div className="grid grid-cols-2 gap-3">
      <Lab label="员工 ID（employeeKey）">
        <input className="input" value={m.id} onChange={(e) => patch((d) => { d.id = e.target.value; })} />
      </Lab>
      <Lab label="名称">
        <input className="input" value={m.name} onChange={(e) => patch((d) => { d.name = e.target.value; })} />
      </Lab>
      <Lab label="版本">
        <input className="input" value={m.version} onChange={(e) => patch((d) => { d.version = e.target.value; })} />
      </Lab>
      <Lab label="负责人">
        <input className="input" value={m.owner} onChange={(e) => patch((d) => { d.owner = e.target.value; })} />
      </Lab>
      <Lab label="可见性">
        <select className="input" value={m.visibility} onChange={(e) => patch((d) => { d.visibility = e.target.value as Visibility; })}>
          <option value="private">个人</option>
          <option value="department">部门</option>
          <option value="company">公司</option>
        </select>
      </Lab>
      <Lab label="身份设定（persona.identity）">
        <textarea className="input h-16 resize-none" value={m.persona.identity} onChange={(e) => patch((d) => { d.persona.identity = e.target.value; })} />
      </Lab>
      <Lab label="沟通风格（persona.communication）" full>
        <input className="input" value={m.persona.communication} onChange={(e) => patch((d) => { d.persona.communication = e.target.value; })} />
      </Lab>
      <Lab label="使命（mission）" full>
        <textarea className="input h-16 resize-none" value={m.mission} onChange={(e) => patch((d) => { d.mission = e.target.value; })} />
      </Lab>
    </div>
  );
}

function ProcessForm({ m, patch }: { m: RoleManifest; patch: Patch }) {
  return (
    <div className="flex flex-col gap-2">
      <div className="text-[11px] muted">每一步绑定一个已认证 Skill；顺序即执行顺序。</div>
      {m.process.map((p, i) => (
        <div key={i} className="flex items-center gap-2">
          <span className="mono text-[11px] muted w-4">{i + 1}</span>
          <input
            className="input flex-1"
            placeholder="步骤描述"
            value={p.step}
            onChange={(e) => patch((d) => { d.process[i]!.step = e.target.value; })}
          />
          <input
            className="input w-56 mono"
            placeholder="skill@version"
            value={p.skill}
            onChange={(e) => patch((d) => { d.process[i]!.skill = e.target.value; })}
          />
          <button className="p-1.5 rounded hover:bg-[var(--danger-soft)]" onClick={() => patch((d) => { d.process.splice(i, 1); })} aria-label="删除步骤">
            <Trash2 size={13} />
          </button>
        </div>
      ))}
      <Button className="w-fit" onClick={() => patch((d) => { d.process.push({ step: '', skill: '' }); })}>
        <Plus size={13} /> 添加步骤
      </Button>
    </div>
  );
}

function ToolsForm({ m, patch }: { m: RoleManifest; patch: Patch }) {
  return (
    <div className="flex flex-col gap-3">
      <div className="grid grid-cols-2 gap-3">
        <Lab label="允许的工具（每行一个）">
          <textarea
            className="input h-24 resize-none mono"
            value={m.tools.allow.join('\n')}
            onChange={(e) => patch((d) => { d.tools.allow = e.target.value.split('\n').filter(Boolean); })}
          />
        </Lab>
        <Lab label="禁止的工具（每行一个）">
          <textarea
            className="input h-24 resize-none mono"
            value={m.tools.deny.join('\n')}
            onChange={(e) => patch((d) => { d.tools.deny = e.target.value.split('\n').filter(Boolean); })}
          />
        </Lab>
        <Lab label="最大循环次数">
          <input type="number" className="input" value={m.boundaries.max_loops} onChange={(e) => patch((d) => { d.boundaries.max_loops = Number(e.target.value); })} />
        </Lab>
        <Lab label="单任务预算（元）">
          <input type="number" className="input" value={m.boundaries.budget_per_task_cny} onChange={(e) => patch((d) => { d.boundaries.budget_per_task_cny = Number(e.target.value); })} />
        </Lab>
        <Lab label="写权限策略">
          <select className="input" value={m.boundaries.write_policy} onChange={(e) => patch((d) => { d.boundaries.write_policy = e.target.value as RoleManifest['boundaries']['write_policy']; })}>
            <option value="none">none（只读）</option>
            <option value="workspace_output_only">workspace_output_only（仅 _agent_output）</option>
            <option value="approved_write">approved_write（审批后写）</option>
          </select>
        </Lab>
        <Lab label="数据范围（逗号分隔）">
          <input
            className="input"
            value={m.boundaries.data_scope.join(', ')}
            onChange={(e) => patch((d) => { d.boundaries.data_scope = e.target.value.split(',').map((s) => s.trim()).filter(Boolean); })}
          />
        </Lab>
      </div>
      <Lab label="高风险审批项（每行一个）">
        <textarea
          className="input h-20 resize-none"
          value={(m.boundaries.approval?.high_risk ?? []).join('\n')}
          onChange={(e) => patch((d) => { d.boundaries.approval = { high_risk: e.target.value.split('\n').filter(Boolean) }; })}
        />
      </Lab>
    </div>
  );
}

function DeliveryForm({ m, patch }: { m: RoleManifest; patch: Patch }) {
  return (
    <div className="flex flex-col gap-3">
      <Lab label="交付物（每行一个）">
        <textarea
          className="input h-24 resize-none"
          value={m.deliverables.join('\n')}
          onChange={(e) => patch((d) => { d.deliverables = e.target.value.split('\n').filter(Boolean); })}
        />
      </Lab>
      <Lab label="成功指标（每行一个）">
        <textarea
          className="input h-24 resize-none"
          value={(m.success_metrics ?? []).join('\n')}
          onChange={(e) => patch((d) => { d.success_metrics = e.target.value.split('\n').filter(Boolean); })}
        />
      </Lab>
      <div className="grid grid-cols-2 gap-3">
        <Lab label="采纳模式">
          <select className="input" value={m.eval?.accept_mode ?? 'observe'} onChange={(e) => patch((d) => { d.eval = { ...(d.eval ?? {}), accept_mode: e.target.value as NonNullable<RoleManifest['eval']>['accept_mode'] }; })}>
            <option value="off">off</option>
            <option value="observe">observe</option>
            <option value="auto">auto</option>
          </select>
        </Lab>
        <Lab label="黄金数据集 ID">
          <input className="input" value={m.eval?.golden_dataset_id ?? ''} onChange={(e) => patch((d) => { d.eval = { ...(d.eval ?? {}), golden_dataset_id: e.target.value }; })} />
        </Lab>
      </div>
    </div>
  );
}

function Lab({ label, children, full }: { label: string; children: React.ReactNode; full?: boolean }) {
  return (
    <div className={full ? 'col-span-2 flex flex-col gap-1' : 'flex flex-col gap-1'}>
      <label className="text-[11.5px] font-medium secondary">{label}</label>
      {children}
    </div>
  );
}

/** 将任意（语法合法但可能不完整）的 YAML 数据归一化为完整 RoleManifest，避免表单解引用 undefined 崩溃。 */
function normalizeManifest(input: unknown): RoleManifest {
  const base: RoleManifest = JSON.parse(JSON.stringify(EMPTY)) as RoleManifest;
  const src = (input && typeof input === 'object' ? input : {}) as Record<string, any>;
  const persona = (src.persona && typeof src.persona === 'object' ? src.persona : {}) as Record<string, any>;
  const tools = (src.tools && typeof src.tools === 'object' ? src.tools : {}) as Record<string, any>;
  const b = (src.boundaries && typeof src.boundaries === 'object' ? src.boundaries : {}) as Record<string, any>;
  const ev = (src.eval && typeof src.eval === 'object' ? src.eval : {}) as Record<string, any>;
  const pick = <T extends string>(v: unknown, allowed: readonly T[], fallback: T): T =>
    (typeof v === 'string' && (allowed as readonly string[]).includes(v) ? (v as T) : fallback);
  return {
    id: String(src.id ?? base.id),
    name: String(src.name ?? base.name),
    version: String(src.version ?? base.version),
    owner: String(src.owner ?? base.owner),
    visibility: pick(src.visibility, ['private', 'department', 'company'] as const, base.visibility),
    status: pick(src.status, ['draft', 'reviewing', 'certified', 'retired'] as const, base.status),
    persona: {
      identity: String(persona.identity ?? ''),
      communication: String(persona.communication ?? ''),
    },
    mission: String(src.mission ?? ''),
    process: Array.isArray(src.process) && src.process.length
      ? src.process.map((p: any) => ({ step: String(p?.step ?? ''), skill: String(p?.skill ?? '') }))
      : base.process,
    deliverables: Array.isArray(src.deliverables) ? src.deliverables.map(String) : base.deliverables,
    success_metrics: Array.isArray(src.success_metrics) ? src.success_metrics.map(String) : base.success_metrics,
    tools: {
      allow: Array.isArray(tools.allow) ? tools.allow.map(String) : [],
      deny: Array.isArray(tools.deny) ? tools.deny.map(String) : [],
    },
    boundaries: {
      max_loops: Number.isFinite(b.max_loops) ? Number(b.max_loops) : base.boundaries.max_loops,
      budget_per_task_cny: Number.isFinite(b.budget_per_task_cny) ? Number(b.budget_per_task_cny) : base.boundaries.budget_per_task_cny,
      data_scope: Array.isArray(b.data_scope) ? b.data_scope.map(String) : [],
      write_policy: pick(b.write_policy, ['none', 'workspace_output_only', 'approved_write'] as const, base.boundaries.write_policy),
      approval: { high_risk: Array.isArray(b.approval?.high_risk) ? b.approval.high_risk.map(String) : [] },
    },
    triggers: Array.isArray(src.triggers) && src.triggers.length ? src.triggers : base.triggers,
    eval: {
      accept_mode: pick(ev.accept_mode, ['off', 'observe', 'auto'] as const, 'observe'),
      golden_dataset_id: String(ev.golden_dataset_id ?? ''),
    },
  };
}
