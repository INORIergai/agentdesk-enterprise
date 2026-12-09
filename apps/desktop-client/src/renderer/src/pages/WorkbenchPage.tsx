import { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { ApprovalDto, Deliverable, SessionEventDto, TaskSummary } from '@agentdesk/shared-types';
import {
  ChevronDown,
  Inbox,
  Maximize2,
  PanelRightClose,
  PanelRightOpen,
  Paperclip,
  Play,
  Square,
} from 'lucide-react';
import {
  createTask,
  decideApproval,
  getEmployee,
  getTask,
  listApprovals,
  listEmployees,
  listTasks,
  observe,
  streamTask,
} from '../lib/backend';
import { Button, Pill, Spinner, cn, fmtDate } from '../components/ui';
import { ApprovalCard, ArtifactPanel, ObserveBar, StepCard, type StepState } from '../components/workbench-parts';
import { Splitter } from '../components/Splitter';
import { BluejayMark } from '../components/BluejayMark';
import { applyAgentTheme, paletteFor } from '../lib/agent-theme';
import { clampWidth, loadLayout, saveLayout, type SplitSide } from '../lib/panel-layout';
import { buildSopSteps, mergeStepEvent } from '../lib/sop';

interface AttachedFile {
  name: string;
  path: string;
  text?: string;
}

type RightTab = 'run' | 'art' | 'audit';
type GroupKey = 'company' | 'department' | 'private';

const STATUS_LABEL: Record<string, string> = {
  CREATED: '已创建',
  RUNNING: '执行中',
  SUSPENDED_WAITING_APPROVAL: '等待审批',
  RESUMING: '恢复中',
  COMPLETED: '已完成',
  FAILED: '失败',
  REJECTED: '已驳回',
  CANCELLED: '已取消',
};

const STEP_LABEL: Record<StepState['status'], string> = {
  pending: '待执行',
  running: '执行中',
  success: '完成',
  blocked: '已拦截',
  failed: '失败',
};

const EVENT_LABEL: Record<string, string> = {
  task_started: '任务开始',
  skill_invoked: '技能调用',
  tool_called: '工具调用',
  guard_blocked: 'Guard 拦截',
  approval_requested: '审批请求',
  approval_decided: '审批决策',
  observe_feedback: '观察反馈',
  task_completed: '任务完成',
  error: '错误',
};

function statusLabel(status: string): string {
  return STATUS_LABEL[status] ?? status;
}

function statusTone(status: string): 'success' | 'warning' | 'danger' | 'accent' | 'muted' {
  if (status === 'COMPLETED') return 'success';
  if (status === 'SUSPENDED_WAITING_APPROVAL') return 'warning';
  if (status === 'REJECTED' || status === 'FAILED') return 'danger';
  if (status === 'RUNNING' || status === 'RESUMING') return 'accent';
  return 'muted';
}

function isTerminalStatus(status: string): boolean {
  return status === 'COMPLETED' || status === 'FAILED' || status === 'REJECTED' || status === 'CANCELLED';
}

function payloadText(e: SessionEventDto): string {
  const p = e.payload as Record<string, unknown>;
  const v = p.title ?? p.detail ?? p.summary;
  return typeof v === 'string' && v ? v : (e.skillRef ?? '');
}

export function WorkbenchPage({ initialKey }: { initialKey?: string }) {
  const employeesQ = useQuery({ queryKey: ['employees'], queryFn: () => listEmployees() });
  const tasksQ = useQuery({ queryKey: ['tasks'], queryFn: listTasks, refetchInterval: 5000 });
  const approvalsQ = useQuery({ queryKey: ['approvals'], queryFn: () => listApprovals(), refetchInterval: 5000 });

  const [selectedKey, setSelectedKey] = useState<string>(initialKey ?? '');
  const [prompt, setPrompt] = useState('');
  const [files, setFiles] = useState<AttachedFile[]>([]);
  const [steps, setSteps] = useState<StepState[]>([]);
  const [deliverables, setDeliverables] = useState<Deliverable[]>([]);
  const [approval, setApproval] = useState<ApprovalDto | null>(null);
  const [resolved, setResolved] = useState<{
    approval: ApprovalDto;
    decision: 'approved' | 'rejected';
    comment: string;
  } | null>(null);
  const [status, setStatus] = useState<string>('');
  const [events, setEvents] = useState<SessionEventDto[]>([]);
  const [activeTaskId, setActiveTaskId] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const [toast, setToast] = useState('');
  const [rightOpen, setRightOpen] = useState(true);
  const [rightTab, setRightTab] = useState<RightTab>('run');
  const [focus, setFocus] = useState(false);
  const [layout, setLayout] = useState(() => loadLayout());
  const [railFold, setRailFold] = useState<Record<GroupKey | 'inbox', boolean>>({
    company: false,
    department: false,
    private: false,
    inbox: false,
  });
  const [rightFold, setRightFold] = useState({ sop: false, budget: false, mandate: false });

  const abortRef = useRef<AbortController | null>(null);
  const fileInput = useRef<HTMLInputElement | null>(null);

  const employees = employeesQ.data ?? [];
  const selected = useMemo(
    () => employees.find((e) => e.employeeKey === selectedKey) ?? employees[0],
    [employees, selectedKey],
  );

  const detailQ = useQuery({
    queryKey: ['employee', selected?.employeeKey],
    queryFn: () => getEmployee(selected!.employeeKey),
    enabled: Boolean(selected?.employeeKey),
  });
  const manifest = detailQ.data?.manifest;

  useEffect(() => {
    if (!selectedKey && employees.length) setSelectedKey(employees[0]!.employeeKey);
  }, [employees, selectedKey]);

  useEffect(() => {
    if (initialKey) setSelectedKey(initialKey);
  }, [initialKey]);

  // 员工维度主题：设置数据集，只改 CSS 变量；离开工作台时清理。
  useEffect(() => {
    applyAgentTheme(selected?.employeeKey ?? null);
  }, [selected?.employeeKey]);
  useEffect(() => () => applyAgentTheme(null), []);

  // 选中员工后按真实 manifest 生成“待执行 SOP”预览（无活动任务时）。
  useEffect(() => {
    if (!activeTaskId) setSteps(buildSopSteps(manifest));
  }, [manifest, activeTaskId]);

  useEffect(() => {
    saveLayout(layout);
  }, [layout]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setFocus(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => () => abortRef.current?.abort(), []);

  function showToast(msg: string) {
    setToast(msg);
    window.setTimeout(() => setToast(''), 2600);
  }

  async function refreshDetail(id: string) {
    try {
      const d = await getTask(id);
      setDeliverables(d.deliverables ?? []);
      setEvents(d.events ?? []);
      setStatus(d.status);
      if (d.pendingApproval) setApproval(d.pendingApproval);
    } catch {
      /* ignore */
    }
  }

  function selectEmployee(key: string) {
    if (running) {
      showToast('任务执行中，暂不能切换岗位');
      return;
    }
    setSelectedKey(key);
    setActiveTaskId(null);
    setStatus('');
    setDeliverables([]);
    setApproval(null);
    setResolved(null);
    setEvents([]);
    setSteps([]);
  }

  async function runTask() {
    if (!selected || running) return;
    if (!prompt.trim() && files.length === 0) {
      showToast('请输入任务目标或添加附件');
      return;
    }
    setSteps(buildSopSteps(manifest));
    setDeliverables([]);
    setApproval(null);
    setResolved(null);
    setEvents([]);
    setStatus('CREATED');
    setRunning(true);
    let createdId: string | null = null;
    try {
      const task = await createTask({ employeeKey: selected.employeeKey, inputFiles: files, prompt });
      createdId = task.id;
      setActiveTaskId(task.id);
      void tasksQ.refetch();
      const ac = new AbortController();
      abortRef.current = ac;
      await streamTask(
        task.id,
        (ev) => {
          if (ev.type === 'step') setSteps((prev) => mergeStepEvent(prev, ev));
          else if (ev.type === 'deliverable')
            setDeliverables((d) => (d.some((x) => x.id === ev.deliverable.id) ? d : [...d, ev.deliverable]));
          else if (ev.type === 'approval') setApproval(ev.approval);
          else if (ev.type === 'status') {
            setStatus(ev.status);
            if (isTerminalStatus(ev.status)) ac.abort();
          }
        },
        ac.signal,
      );
    } catch (err) {
      if ((err as Error).name !== 'AbortError') showToast((err as Error).message || '任务执行失败');
    } finally {
      setRunning(false);
      void tasksQ.refetch();
      void approvalsQ.refetch();
      if (createdId) void refreshDetail(createdId);
    }
  }

  async function onDecide(decision: 'approved' | 'rejected', comment: string) {
    if (!approval) return;
    const current = approval;
    try {
      await decideApproval(current.id, decision, current.version, comment);
      setApproval(null);
      setResolved({ approval: current, decision, comment });
      setStatus(decision === 'approved' ? 'RESUMING' : 'REJECTED');
      showToast(decision === 'approved' ? '已批准，任务继续执行' : '已驳回');
      window.setTimeout(() => setResolved(null), 2800);
      if (activeTaskId) void refreshDetail(activeTaskId);
      void tasksQ.refetch();
      void approvalsQ.refetch();
    } catch (err) {
      showToast((err as Error).message || '审批失败');
    }
  }

  async function onFeedback(verdict: 'accepted' | 'corrected' | 'rejected', correction?: string) {
    if (!activeTaskId) return;
    try {
      await observe(activeTaskId, verdict, correction);
      showToast('反馈已记录为评测样本');
    } catch (err) {
      showToast((err as Error).message || '反馈提交失败');
    }
  }

  async function onPickFiles(e: React.ChangeEvent<HTMLInputElement>) {
    const list = Array.from(e.target.files ?? []);
    const added: AttachedFile[] = [];
    for (const file of list) {
      const path = window.agentAPI.workspace.getPathForFile(file) || file.name;
      let text: string | undefined;
      try {
        text = await file.text();
      } catch {
        text = undefined;
      }
      added.push({ name: file.name, path, text });
    }
    setFiles((prev) => [...prev, ...added]);
    e.target.value = '';
  }

  async function onExport(d: Deliverable) {
    try {
      const folders = await window.agentAPI.workspace.getAuthorizedFolders();
      if (!folders.length) {
        showToast('请先在设置中授权一个工作目录');
        return;
      }
      const target = await window.agentAPI.workspace.exportArtifact(folders[0]!, `${d.title}.md`, d.content);
      showToast(`已导出到 ${target}`);
    } catch (err) {
      showToast((err as Error).message || '导出失败');
    }
  }

  async function openTask(task: TaskSummary) {
    if (running) return;
    setSelectedKey(task.employeeKey);
    setActiveTaskId(task.id);
    setStatus(task.status);
    setResolved(null);
    try {
      const d = await getTask(task.id);
      setDeliverables(d.deliverables ?? []);
      setApproval(d.pendingApproval ?? null);
      setEvents(d.events ?? []);
      const stepEvents = (d.events ?? []).filter((e) => e.eventType === 'skill_invoked');
      setSteps(
        stepEvents.map((e) => ({
          key: e.skillRef ?? String(e.seqNo),
          skillRef: e.skillRef ?? '',
          title: payloadText(e) || e.skillRef || '',
          status: 'success' as const,
        })),
      );
    } catch {
      /* ignore */
    }
  }

  function resizePanel(side: SplitSide, delta: number) {
    setLayout((prev) => {
      const key = side === 'left' ? 'railW' : 'rightW';
      return { ...prev, [key]: clampWidth(side, prev[key] + delta) };
    });
  }

  const groups = useMemo(
    () =>
      (
        [
          { id: 'company' as const, label: '公司', items: employees.filter((e) => e.visibility === 'company') },
          { id: 'department' as const, label: '部门', items: employees.filter((e) => e.visibility === 'department') },
          { id: 'private' as const, label: '个人', items: employees.filter((e) => e.visibility === 'private') },
        ]
      ).filter((g) => g.items.length > 0),
    [employees],
  );

  const pendingCount = (approvalsQ.data ?? []).length;
  const palette = paletteFor(selected?.employeeKey);

  const total = manifest?.process?.length ?? steps.length;
  const done = steps.filter((s) => s.status === 'success').length;
  const progress = total ? Math.round((done / total) * 100) : 0;
  const cost = steps.reduce((sum, s) => sum + (s.costCny ?? 0), 0);
  const budget = manifest?.boundaries?.budget_per_task_cny ?? 0;
  const maxLoops = manifest?.boundaries?.max_loops ?? 0;
  const writePolicy = manifest?.boundaries?.write_policy;
  const highRisk = manifest?.boundaries?.approval?.high_risk ?? [];

  const rightTabs: Array<{ id: RightTab; label: string; n: number }> = [
    { id: 'run', label: '本次执行', n: steps.filter((s) => s.status !== 'pending').length },
    { id: 'art', label: '交付物', n: deliverables.length },
    { id: 'audit', label: '留痕', n: events.length },
  ];

  return (
    <div
      className={cn('wb', focus && 'focus', !rightOpen && 'no-right')}
      style={{ '--rail-w': `${layout.railW}px`, '--right-w': `${layout.rightW}px` } as React.CSSProperties}
    >
      {/* 左栏：AI 员工编队（按可见性分组，可折叠） */}
      <aside className="rail" aria-label="AI 员工编队与任务">
        <div className="rail-groups">
          {groups.map((g) => {
            const fold = railFold[g.id];
            return (
              <div key={g.id} className={cn('rail-sec', fold && 'fold')}>
                <div className="rail-head">
                  <span>{g.label}</span>
                  <span className="cnt">{g.items.length}</span>
                  <button
                    type="button"
                    onClick={() => setRailFold((p) => ({ ...p, [g.id]: !p[g.id] }))}
                    aria-expanded={!fold}
                    aria-label={`${fold ? '展开' : '折叠'}${g.label}分组`}
                  >
                    <ChevronDown size={13} />
                  </button>
                </div>
                {!fold ? (
                  <div className="rail-list" role="list">
                    {g.items.map((e) => {
                      const active = selected?.employeeKey === e.employeeKey;
                      const pal = paletteFor(e.employeeKey);
                      return (
                        <button
                          key={e.employeeKey}
                          type="button"
                          className={cn('emp', active && 'on')}
                          onClick={() => selectEmployee(e.employeeKey)}
                          aria-current={active}
                          title={e.name}
                        >
                          <span className="emp-mark" style={{ background: pal.accent }}>
                            {e.name.slice(0, 1)}
                          </span>
                          <span className="min-w-0">
                            <span className="emp-name">{e.name}</span>
                            <span className="emp-meta">
                              v{e.version} · {e.status}
                            </span>
                          </span>
                        </button>
                      );
                    })}
                  </div>
                ) : null}
              </div>
            );
          })}
          {employeesQ.isLoading ? <Spinner label="" /> : null}
          {employeesQ.isError ? (
            <div
              className="m-[8px] rounded-[10px] p-2.5 text-[12px] leading-relaxed"
              style={{ background: 'var(--danger-soft)', color: 'var(--danger)' }}
            >
              加载 AI 员工失败：{(employeesQ.error as Error)?.message ?? '网络错误'}
              <button className="ml-1 underline" onClick={() => void employeesQ.refetch()}>
                重试
              </button>
            </div>
          ) : null}
        </div>

        <div className={cn('rail-sec grow', railFold.inbox && 'fold')}>
          <div className="rail-head">
            <Inbox size={12} />
            <span>后台任务</span>
            {pendingCount ? (
              <span className="pill" style={{ background: 'var(--danger)', color: '#fff', padding: '0 6px', marginLeft: 4 }}>
                {pendingCount}
              </span>
            ) : null}
            <button
              type="button"
              onClick={() => setRailFold((p) => ({ ...p, inbox: !p.inbox }))}
              aria-expanded={!railFold.inbox}
              aria-label={railFold.inbox ? '展开任务收件箱' : '折叠任务收件箱'}
            >
              <ChevronDown size={13} />
            </button>
          </div>
          {!railFold.inbox ? (
            <div className="rail-list flex-1 min-h-0 overflow-auto">
              {(tasksQ.data ?? []).length === 0 ? (
                <p className="px-4 py-3 text-[12px] muted leading-relaxed">
                  还没有任务。执行一次后，任务会留在这里，可随时回看交付物与审计留痕。
                </p>
              ) : (
                (tasksQ.data ?? []).map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => void openTask(t)}
                    className="inbox-item"
                    aria-current={activeTaskId === t.id}
                    style={{ background: activeTaskId === t.id ? 'var(--accent-soft)' : undefined }}
                  >
                    <span className="inbox-top">
                      <span className="inbox-name">{t.employeeName}</span>
                      <span className="inbox-time">{fmtDate(t.createdAt).slice(5, 16)}</span>
                    </span>
                    <span className="inbox-sub">
                      <Pill tone={statusTone(t.status)}>{statusLabel(t.status)}</Pill>
                      <span className="txt truncate">{t.triggerType}</span>
                    </span>
                  </button>
                ))
              )}
            </div>
          ) : null}
        </div>
      </aside>

      <Splitter side="left" label="调整左栏宽度" onResize={resizePanel} />

      {/* 中栏：任务执行 */}
      <main className="center">
        <div className="wb-head">
          <div className="wb-id" style={{ background: palette.accent }}>
            {selected ? selected.name.slice(0, 1) : 'B'}
          </div>
          <div className="wb-title">
            <h1>
              <span className="truncate">{selected?.name ?? '选择 AI 员工'}</span>
              {status ? <Pill tone={statusTone(status)}>{statusLabel(status)}</Pill> : null}
            </h1>
            <p className="wb-mission">{selected?.mission ?? '从左侧选择一个 AI 员工开始任务'}</p>
          </div>
          <div className="wb-tools">
            <button
              type="button"
              className={cn('btn btn-sm', focus && 'is-on')}
              onClick={() => setFocus((v) => !v)}
              aria-pressed={focus}
              title="专注模式：隐藏左栏 (Esc 退出)"
            >
              <Maximize2 size={13} /> {focus ? '退出专注' : '专注模式'}
            </button>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => setRightOpen((v) => !v)}
              aria-pressed={rightOpen}
              title="折叠/展开检视台"
            >
              {rightOpen ? <PanelRightClose size={13} /> : <PanelRightOpen size={13} />}
              {rightOpen ? '收起检视台' : '展开检视台'}
            </button>
          </div>
        </div>

        <div className="wb-facts">
          <div className="fact">
            <div className="fact-k">SOP 进度</div>
            <div className="fact-v">
              <span className="num">{done}</span> / {total} 步
            </div>
            <div className="bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress}>
              <i style={{ width: `${progress}%` }} />
            </div>
          </div>
          <div className="fact">
            <div className="fact-k">预算</div>
            <div className="fact-v">
              <span className="num">¥{cost.toFixed(2)}</span> <small>/ ¥{budget} 上限</small>
            </div>
            <div className={cn('bar', budget > 0 && cost > budget && 'bad')}>
              <i style={{ width: `${budget > 0 ? Math.min(100, (cost / budget) * 100) : 0}%` }} />
            </div>
          </div>
          <div className="fact">
            <div className="fact-k">循环上限</div>
            <div className="fact-v">
              <span className="num">{maxLoops}</span> <small>次</small>
            </div>
            <p className="hint">超限即由 Guard 终止</p>
          </div>
          <div className="fact">
            <div className="fact-k">写权限</div>
            <div className="fact-v text-[13.5px]">
              {writePolicy === 'workspace_output_only'
                ? '仅产物目录'
                : writePolicy === 'none'
                  ? '只读'
                  : writePolicy === 'approved_write'
                    ? '审批后写入'
                    : '—'}
            </div>
            <p className="hint truncate">
              <span className="mono">_agent_output/</span> · {manifest?.boundaries?.data_scope?.join('、') ?? '—'}
            </p>
          </div>
        </div>

        <div className="wb-body">
          <div className="wb-inner">
            {detailQ.isLoading && !manifest ? <Spinner /> : null}
            {!detailQ.isLoading && steps.length === 0 ? (
              <div className="empty">
                <BluejayMark size={54} withBadge={false} className="opacity-20" />
                <h2>把材料交给它，开始一次任务</h2>
                <p>按左栏 {manifest?.process?.length ?? 0} 步 SOP 执行，高风险动作会停下来等你审批。</p>
                <p className="ex">示例：请初审本月提交的 SF/DX 课题申报书</p>
              </div>
            ) : null}
            {steps.length ? (
              <>
                <div className="tl-head">
                  <h2>执行时间线</h2>
                  <span className="cnt">
                    {done} / {total} 步完成
                  </span>
                </div>
                <div className="timeline">
                  {steps.map((s) => (
                    <StepCard key={s.key} step={s} />
                  ))}
                </div>
              </>
            ) : null}
            {approval ? <ApprovalCard approval={approval} onDecide={onDecide} busy={false} /> : null}
            {resolved ? (
              <ApprovalCard
                approval={resolved.approval}
                onDecide={() => undefined}
                busy
                resolved={resolved.decision}
                decisionComment={resolved.comment}
              />
            ) : null}
            {deliverables.length && status === 'COMPLETED' ? (
              <ObserveBar onFeedback={onFeedback} disabled={running} />
            ) : null}
          </div>
        </div>

        <div className="composer">
          <div className="composer-inner">
            {files.length ? (
              <div className="flex flex-wrap gap-1.5 mb-2">
                {files.map((f, i) => (
                  <Pill key={`${f.path}-${i}`} tone="accent">
                    <Paperclip size={11} /> {f.name}
                    <button
                      className="ml-1"
                      onClick={() => setFiles((p) => p.filter((_, j) => j !== i))}
                      aria-label="移除附件"
                    >
                      ×
                    </button>
                  </Pill>
                ))}
              </div>
            ) : null}
            <div className="composer-box">
              <textarea
                className="w-full bg-transparent outline-none resize-none text-[14px] leading-relaxed"
                style={{ minHeight: 60 }}
                placeholder="描述任务目标，或从资源管理器拖入授权目录内的文件…"
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    void runTask();
                  }
                }}
                disabled={running}
                aria-label="任务输入"
              />
              <div className="composer-bar">
                <input ref={fileInput} type="file" multiple className="hidden" onChange={onPickFiles} />
                <Button className="btn-sm" onClick={() => fileInput.current?.click()}>
                  <Paperclip size={13} /> 附件
                </Button>
                <span className="kbd">
                  <kbd>Enter</kbd> 执行 · <kbd>Shift</kbd>+<kbd>Enter</kbd> 换行
                </span>
                <span className="sp" />
                {running ? (
                  <Button variant="danger-soft" onClick={() => abortRef.current?.abort()}>
                    <Square size={13} /> 终止
                  </Button>
                ) : (
                  <Button variant="primary" disabled={!selected} onClick={() => void runTask()}>
                    <Play size={13} /> 执行
                  </Button>
                )}
              </div>
            </div>
          </div>
        </div>
      </main>

      <Splitter side="right" label="调整右栏宽度" onResize={resizePanel} />

      {/* 右栏：检视台（三标签 + 可折叠区块） */}
      <aside className="right" aria-label="检视台">
        <div className="right-tabs" role="tablist" aria-label="检视台">
          {rightTabs.map((t) => (
            <button
              key={t.id}
              role="tab"
              aria-selected={rightTab === t.id}
              className={cn(rightTab === t.id && 'on')}
              onClick={() => setRightTab(t.id)}
            >
              {t.label}
              <span className="n">{t.n}</span>
            </button>
          ))}
        </div>
        <div className="right-body" role="tabpanel">
          {rightTab === 'run' ? (
            <>
              <Section
                title="SOP 与技能"
                count={manifest?.process?.length ?? 0}
                fold={rightFold.sop}
                onFold={() => setRightFold((p) => ({ ...p, sop: !p.sop }))}
              >
                <ol className="sop-list">
                  {(manifest?.process ?? []).map((p, i) => {
                    const st = steps[i]?.status ?? 'pending';
                    return (
                      <li key={i}>
                        <span className="n">{i + 1}</span>
                        <span className="min-w-0">
                          <span className="block text-[12.5px]">{p.step}</span>
                          <span className="sk mono">
                            {p.skill} · {STEP_LABEL[st]}
                          </span>
                        </span>
                      </li>
                    );
                  })}
                </ol>
              </Section>
              <Section
                title="预算与边界"
                fold={rightFold.budget}
                onFold={() => setRightFold((p) => ({ ...p, budget: !p.budget }))}
              >
                <dl className="kv-list">
                  <div className="kv">
                    <dt>单任务预算</dt>
                    <dd className="mono">¥{budget}</dd>
                  </div>
                  <div className="kv">
                    <dt>最大循环</dt>
                    <dd className="mono">{maxLoops} 次</dd>
                  </div>
                  <div className="kv">
                    <dt>数据范围</dt>
                    <dd>{manifest?.boundaries?.data_scope?.join('、') || '—'}</dd>
                  </div>
                  <div className="kv">
                    <dt>写权限</dt>
                    <dd className="mono">{writePolicy ?? '—'}</dd>
                  </div>
                  <div className="kv">
                    <dt>评测模式</dt>
                    <dd>{manifest?.eval?.accept_mode ?? '—'}</dd>
                  </div>
                  <div className="kv">
                    <dt>黄金集</dt>
                    <dd className="mono">{manifest?.eval?.golden_dataset_id || '—'}</dd>
                  </div>
                </dl>
              </Section>
              <Section
                title="高风险审批项"
                count={highRisk.length}
                fold={rightFold.mandate}
                onFold={() => setRightFold((p) => ({ ...p, mandate: !p.mandate }))}
              >
                {highRisk.length ? (
                  <ul className="high-list">
                    {highRisk.map((x) => (
                      <li key={x}>{x}</li>
                    ))}
                  </ul>
                ) : (
                  <p className="hint">该岗位未声明高风险审批项。</p>
                )}
                <p className="hint mt-2 leading-relaxed">
                  命中即挂起任务等待审批人确认；桌面端与 Teams 的回调使用乐观锁（approvals.version）保证并发幂等。
                </p>
              </Section>
            </>
          ) : null}

          {rightTab === 'art' ? (
            <div className="h-full">
              <ArtifactPanel deliverables={deliverables} onExport={onExport} />
            </div>
          ) : null}

          {rightTab === 'audit' ? (
            events.length ? (
              <div className="evt-list">
                {events.map((e) => (
                  <div className="evt" key={e.seqNo}>
                    <span className="seq">#{e.seqNo}</span>
                    <span className="min-w-0">
                      <span className="ty">{EVENT_LABEL[e.eventType] ?? e.eventType}</span>
                      <span className="ty muted font-normal"> · {e.actorType}</span>
                      <div className="ds">{payloadText(e)}</div>
                      <div className="tm">
                        {fmtDate(e.createdAt)}
                        {e.costCny ? ` · ¥${e.costCny.toFixed(3)}` : ''}
                      </div>
                    </span>
                  </div>
                ))}
              </div>
            ) : (
              <div className="right-empty">
                <b>还没有留痕</b>
                任务开始后，每一次技能调用、工具调用、Guard 拦截与审批决策都会写入仅追加的 session_events 审计流。
              </div>
            )
          ) : null}
        </div>
      </aside>

      {toast ? (
        <div className="wb-toast anim-enter" role="status" aria-live="polite">
          {toast}
        </div>
      ) : null}
    </div>
  );
}

function Section({
  title,
  count,
  fold,
  onFold,
  children,
}: {
  title: string;
  count?: number;
  fold: boolean;
  onFold: () => void;
  children: React.ReactNode;
}) {
  return (
    <div className={cn('right-sec', fold && 'fold')}>
      <button type="button" onClick={onFold} aria-expanded={!fold}>
        <ChevronDown size={12} className="ic" />
        <span>{title}</span>
        {count != null ? <span className="cnt">{count}</span> : null}
      </button>
      {!fold ? <div className="right-sec-body">{children}</div> : null}
    </div>
  );
}
