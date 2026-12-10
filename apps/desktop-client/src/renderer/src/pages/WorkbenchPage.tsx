import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { Deliverable } from '@agentdesk/shared-types';
import {
  Coins,
  Command as CommandIcon,
  MessagesSquare,
  Package,
  Paperclip,
  Pencil,
  PenLine,
  Plus,
  Repeat,
  RotateCcw,
  ScanLine,
  Settings2,
  ShieldAlert,
  Square,
  Sparkles,
  Play,
} from 'lucide-react';
import {
  getEmployee,
  listApprovals,
  listEmployees,
  listSkills,
  listTasks,
} from '../lib/backend';
import { Button, Pill, Spinner, cn, fmtDate } from '../components/ui';
import {
  ApprovalCard,
  ArtifactPanel,
  InlineDeliverable,
  ObserveBar,
  StepCard,
} from '../components/workbench-parts';
import { Board, Block } from '../components/Blackboard';
import { WorkbenchSidebar } from '../components/WorkbenchSidebar';
import { WorkbenchConfig } from '../components/WorkbenchConfig';
import { CommandPalette, type Command } from '../components/CommandPalette';
import { BluejayMark } from '../components/BluejayMark';
import { Markdown } from '../components/Markdown';
import { applyAgentTheme } from '../lib/agent-theme';
import {
  addSession,
  addWorkbench,
  adoptOrphanSessions,
  findWorkbench,
  hideSession,
  loadState,
  makeWorkbench,
  removeWorkbench,
  renameSession,
  saveState,
  sessionTitle,
  setActiveWorkbench,
  togglePinSession,
  updateConfig,
  type WorkbenchState,
} from '../lib/workbench-store';
import { useRun, useRunsStore } from '../lib/runs-store';
import { buildSopSteps } from '../lib/sop';
import { isTerminalStatus, statusLabel, statusTone } from '../lib/task-status';

interface AttachedFile {
  name: string;
  path: string;
  text?: string;
}

type InspectorTab = 'overview' | 'sop' | 'audit';

const STEP_LABEL: Record<string, string> = {
  pending: '待执行',
  running: '执行中',
  success: '完成',
  blocked: '已拦截',
  failed: '失败',
};

export function WorkbenchPage({ initialKey }: { initialKey?: string }) {
  const employeesQ = useQuery({ queryKey: ['employees'], queryFn: () => listEmployees() });
  const skillsQ = useQuery({ queryKey: ['skills'], queryFn: listSkills });
  const tasksQ = useQuery({ queryKey: ['tasks'], queryFn: listTasks, refetchInterval: 5000 });
  const approvalsQ = useQuery({ queryKey: ['approvals'], queryFn: () => listApprovals(), refetchInterval: 5000 });

  const [wbState, setWbState] = useState<WorkbenchState>(() => loadState());
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [focused, setFocused] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [files, setFiles] = useState<AttachedFile[]>([]);
  const [toast, setToast] = useState('');
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>('overview');
  const [editingTurn, setEditingTurn] = useState(false);

  const fileInput = useRef<HTMLInputElement | null>(null);

  const employees = employeesQ.data ?? [];
  const skills = skillsQ.data ?? [];
  const tasks = tasksQ.data ?? [];
  const workbench = findWorkbench(wbState, wbState.activeWorkbenchId) ?? wbState.workbenches[0]!;
  const run = useRun(activeSessionId);

  // 绑定的员工优先；若绑定的 key 在当前市场不存在则回退到第一个员工。
  const boundKey = workbench.config.employeeKeys.find((k) => employees.some((e) => e.employeeKey === k));
  const effectiveKey = run?.employeeKey ?? boundKey ?? employees[0]?.employeeKey;
  const effectiveEmployee = useMemo(
    () => employees.find((e) => e.employeeKey === effectiveKey),
    [employees, effectiveKey],
  );

  const detailQ = useQuery({
    queryKey: ['employee', effectiveKey],
    queryFn: () => getEmployee(effectiveKey!),
    enabled: Boolean(effectiveKey),
  });
  const manifest = detailQ.data?.manifest;

  useEffect(() => {
    saveState(wbState);
  }, [wbState]);

  // 升级兼容：把既有任务挂到当前工作台，避免历史会话消失。
  useEffect(() => {
    const ids = tasks.map((t) => t.id);
    if (!ids.length) return;
    setWbState((prev) => {
      const next = adoptOrphanSessions(prev, ids);
      return next === prev ? prev : next;
    });
  }, [tasks]);

  useEffect(() => {
    if (initialKey) {
      setWbState((prev) => ({
        ...prev,
        workbenches: prev.workbenches.map((w) =>
          w.id === prev.activeWorkbenchId
            ? {
                ...w,
                config: {
                  ...w.config,
                  employeeKeys: [initialKey, ...w.config.employeeKeys.filter((k) => k !== initialKey)],
                },
              }
            : w,
        ),
      }));
    }
  }, [initialKey]);

  useEffect(() => {
    applyAgentTheme(effectiveKey ?? null);
  }, [effectiveKey]);
  useEffect(() => () => applyAgentTheme(null), []);

  // 选中历史会话时按需加载详情到 runs store。
  useEffect(() => {
    if (!activeSessionId) return;
    if (!useRunsStore.getState().runs[activeSessionId]) void useRunsStore.getState().load(activeSessionId);
  }, [activeSessionId]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((v) => !v);
      } else if (e.key === 'Escape') {
        setFocused(null);
        setPaletteOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  function showToast(msg: string) {
    setToast(msg);
    window.setTimeout(() => setToast(''), 2600);
  }

  function selectWorkbench(id: string) {
    setWbState((prev) => setActiveWorkbench(prev, id));
    setActiveSessionId(null);
    setFocused(null);
    setEditingTurn(false);
  }

  function newWorkbench() {
    const name = window.prompt('新建工作台名称', '新工作台')?.trim() || '新工作台';
    const wb = makeWorkbench(name);
    setWbState((prev) => addWorkbench(prev, wb));
    setActiveSessionId(null);
    setFocused('config');
  }

  function deleteWorkbench(id: string) {
    if (wbState.workbenches.length <= 1) {
      showToast('至少保留一个工作台');
      return;
    }
    const wb = findWorkbench(wbState, id);
    if (wb?.sessionIds.length && !window.confirm(`删除「${wb.name}」？其会话记录将不再显示（任务本身不删除）。`)) {
      return;
    }
    setWbState((prev) => removeWorkbench(prev, id));
    if (wb?.id === workbench.id) setActiveSessionId(null);
  }

  function newSession() {
    setActiveSessionId(null);
    setDraft('');
    setFiles([]);
    setEditingTurn(false);
  }

  function renameSessionTitle(taskId: string, name: string) {
    setWbState((prev) => renameSession(prev, taskId, name));
  }

  function pinSession(taskId: string) {
    setWbState((prev) => togglePinSession(prev, taskId));
  }

  function deleteSession(taskId: string) {
    const task = tasks.find((t) => t.id === taskId);
    const meta = wbState.sessionMeta?.[taskId];
    const title = sessionTitle(meta, task?.employeeName ?? '此会话');
    if (!window.confirm(`从「${workbench.name}」移除「${title}」？\n\n仅从工作台隐藏，任务与审计记录仍保留；后台运行的会话不会被停止。`)) {
      return;
    }
    setWbState((prev) => hideSession(prev, workbench.id, taskId));
    if (activeSessionId === taskId) setActiveSessionId(null);
    showToast('已从工作台移除，任务记录仍保留');
  }

  function updateCfg(patch: Parameters<typeof updateConfig>[2]) {
    setWbState((prev) => updateConfig(prev, workbench.id, patch));
  }

  async function send() {
    const text = draft.trim();
    if (!text && files.length === 0) {
      showToast('请输入任务目标或添加附件');
      return;
    }
    if (running) return;
    if (activeSessionId && !run) {
      showToast('会话仍在加载，请稍后再试');
      return;
    }
    // 已完成的会话：默认在当前任务内继续追问，而不是悄悄新建一条任务。
    if (activeSessionId && run) {
      if (!canContinue) {
        showToast(
          approval
            ? '请先处理待审批事项，再继续本轮会话'
            : '本轮仍在执行，请等待结束后再继续',
        );
        return;
      }
      const captured = files;
      const mode = editingTurn ? 'edit' : 'followup';
      setDraft('');
      setFiles([]);
      setEditingTurn(false);
      try {
        await useRunsStore.getState().followUp(activeSessionId, text, captured, mode);
      } catch (err) {
        setDraft(text);
        setFiles(captured);
        setEditingTurn(mode === 'edit');
        showToast((err as Error).message || '继续执行失败');
      }
      return;
    }
    if (!effectiveKey) {
      showToast('请先在「工作台设定」中绑定 AI 员工');
      setFocused('config');
      return;
    }
    const captured = files;
    setDraft('');
    setFiles([]);
    try {
      const id = await useRunsStore.getState().start({
        employeeKey: effectiveKey,
        prompt: text,
        files: captured,
        config: workbench.config,
        manifest,
      });
      if (id) {
        setWbState((prev) => addSession(prev, workbench.id, id));
        setActiveSessionId(id);
      }
    } catch (err) {
      setDraft(text);
      setFiles(captured);
      showToast((err as Error).message || '任务执行失败');
    }
  }

  function beginEditMessage(content: string, inputFiles: Array<{ name: string; path: string; text?: string }> | undefined) {
    setDraft(content);
    setFiles(inputFiles ?? []);
    setEditingTurn(true);
    setFocused('composer');
  }

  async function regenerate() {
    if (!activeSessionId || !canContinue) return;
    try {
      await useRunsStore.getState().followUp(activeSessionId, '', [], 'regenerate');
    } catch (err) {
      showToast((err as Error).message || '重新生成失败');
    }
  }

  function renderDeliverable(d: Deliverable) {
    return (
      <InlineDeliverable
        key={d.id}
        deliverable={d}
        feedback={run?.feedbacks[d.id]}
        disabled={running || !isTerminalStatus(status)}
        onFeedback={(v, c) =>
          activeSessionId &&
          void useRunsStore
            .getState()
            .feedback(activeSessionId, v, c, {
              deliverableId: d.id,
              stepRef: d.stepRef,
            })
        }
      />
    );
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

  // ---------- 派生数据 ----------
  const previewSteps = useMemo(() => buildSopSteps(manifest), [manifest]);
  const steps = run?.steps.length ? run.steps : activeSessionId ? [] : previewSteps;
  const deliverables = run?.deliverables ?? [];
  const events = run?.events ?? [];
  const approval = run?.approval ?? null;
  const resolved = run?.resolved ?? null;
  const running = run?.running ?? false;
  const status = run?.status ?? '';
  const messages = run?.messages ?? [];
  const hasConversation = messages.length > 0;
  const canContinue = Boolean(activeSessionId && run && isTerminalStatus(status) && !running && !approval);
  const latestTurn = run?.turn ?? 1;
  const latestTurnSteps = steps.filter((s) => (s.turn ?? 1) === latestTurn);
  const sopSteps = latestTurnSteps.length ? latestTurnSteps : steps;
  // 实际事件可能多于 manifest 预览（历史会话/兜底步骤），取两者最大值，避免出现 4/2 或 >100%。
  const total = Math.max(manifest?.process?.length ?? 0, steps.length);
  const done = steps.filter((s) => s.status === 'success').length;
  const progress = total ? Math.min(100, Math.round((done / total) * 100)) : 0;
  const cost = steps.reduce((sum, s) => sum + (s.costCny ?? 0), 0);
  const budget = workbench.config.budgetCny;
  const maxLoops = workbench.config.maxLoops;
  const pendingCount = (approvalsQ.data ?? []).length;

  const commands: Command[] = useMemo(() => {
    const focusCmds: Command[] = [
      { id: 'focus-timeline', label: '聚焦：会话时间线', icon: MessagesSquare, keywords: 'timeline 执行', run: () => setFocused('timeline') },
      { id: 'focus-artifacts', label: '聚焦：交付物', icon: Package, run: () => setFocused('artifacts') },
      { id: 'focus-inspector', label: '聚焦：检视台', icon: ScanLine, keywords: 'audit sop', run: () => setFocused('inspector') },
      { id: 'focus-composer', label: '聚焦：任务输入', icon: PenLine, run: () => setFocused('composer') },
      { id: 'focus-config', label: '聚焦：工作台设定', icon: Settings2, keywords: 'agent.md skills', run: () => setFocused('config') },
    ];
    const wbCmds: Command[] = wbState.workbenches.map((w) => ({
      id: `wb-${w.id}`,
      label: `切换工作台：${w.name}`,
      hint: w.id === workbench.id ? '当前' : `${w.sessionIds.length} 会话`,
      keywords: 'workbench 工作台',
      run: () => selectWorkbench(w.id),
    }));
    const sessionCmds: Command[] = wbState.workbenches.flatMap((w) =>
      w.sessionIds.flatMap((taskId) => {
        if (wbState.sessionMeta?.[taskId]?.hiddenAt) return [];
        const task = tasks.find((t) => t.id === taskId);
        if (!task) return [];
        return [
          {
            id: `sess-${taskId}`,
            label: `会话：${sessionTitle(wbState.sessionMeta?.[taskId], task.employeeName)}`,
            hint: w.name,
            icon: MessagesSquare,
            keywords: `session 会话 ${task.employeeName} ${task.status}`,
            run: () => {
              setWbState((prev) => setActiveWorkbench(prev, w.id));
              setActiveSessionId(taskId);
              setFocused(null);
            },
          } satisfies Command,
        ];
      }),
    );
    return [
      { id: 'new-session', label: '新会话', hint: workbench.name, icon: Plus, run: newSession },
      { id: 'new-wb', label: '新建工作台', icon: Sparkles, run: newWorkbench },
      ...wbCmds,
      ...sessionCmds,
      ...focusCmds,
    ];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wbState, workbench.id, workbench.name, tasks]);

  return (
    <div className={cn('wk', focused && 'focusing')}>
      <WorkbenchSidebar
        state={wbState}
        activeSessionId={activeSessionId}
        tasks={tasks}
        onSelectWorkbench={selectWorkbench}
        onNewWorkbench={newWorkbench}
        onDeleteWorkbench={deleteWorkbench}
        onNewSession={newSession}
        onSelectSession={(id) => {
          setActiveSessionId(id);
          setFocused(null);
        }}
        onOpenConfig={() => setFocused('config')}
        onRenameSession={renameSessionTitle}
        onTogglePinSession={pinSession}
        onDeleteSession={deleteSession}
      />

      <main className="wk-main">
        <div className="wk-topbar">
          <div className="wk-top-id" style={{ background: 'var(--grad-accent)' }}>
            {workbench.emoji}
          </div>
          <div className="wk-top-meta">
            <div className="wk-top-line">
              <h1 className="truncate">{workbench.name}</h1>
              {status ? <Pill tone={statusTone(status)}>{statusLabel(status)}</Pill> : null}
              {pendingCount ? (
                <span className="wk-badge" title="待审批">
                  <ShieldAlert size={11} /> {pendingCount}
                </span>
              ) : null}
            </div>
            <p className="wk-top-sub truncate">
              {effectiveEmployee ? `${effectiveEmployee.name} · ${effectiveEmployee.departmentName}` : '未绑定员工'}
              {workbench.config.agentMd ? ' · 已配置 agent.md' : ''}
              {workbench.config.skillKeys.length ? ` · ${workbench.config.skillKeys.length} Skills` : ''}
            </p>
          </div>
          <div className="wk-top-tools">
            <Button className="btn-sm" onClick={newSession} title="新会话">
              <Plus size={13} /> 新会话
            </Button>
            <Button className="btn-sm" onClick={() => setFocused('config')} title="工作台设定">
              <Settings2 size={13} /> 设定
            </Button>
            <Button className="btn-sm" onClick={() => setPaletteOpen(true)} title="命令面板 Ctrl/⌘ K">
              <CommandIcon size={13} /> <span className="kbd-inline">K</span>
            </Button>
          </div>
        </div>

        {employeesQ.isError || (employeesQ.isSuccess && employees.length === 0) ? (
          <div className="conn-banner" role="alert">
            <ShieldAlert size={15} className="shrink-0" />
            <div className="min-w-0 flex-1">
              <b>未能加载 AI 员工列表</b>
              <span>
                {employeesQ.isError
                  ? (employeesQ.error as Error)?.message || '请求失败'
                  : '控制面返回 0 个 AI 员工；请确认员工已在管理端上架，并检查当前账号可见范围。'}
              </span>
              <span className="conn-banner-hint">
                检查登录页的控制面地址与网络后重试；仍失败请查看主进程日志中的 [api] 记录。
              </span>
            </div>
            <Button
              className="btn-sm"
              onClick={() => {
                void employeesQ.refetch();
                void skillsQ.refetch();
              }}
            >
              重试
            </Button>
          </div>
        ) : null}

        <Board focused={focused}>
          {/* 1. 会话时间线 */}
          <Block
            id="timeline"
            title="会话时间线"
            icon={MessagesSquare}
            area="timeline"
            focused={focused}
            onFocusChange={setFocused}
            meta={
              <span className="blk-meta-pill">
                {done}/{total || 0} 步
                {running ? <span className="live-dot" /> : null}
              </span>
            }
          >
            <div className="tl-scroll">
              {activeSessionId && !run ? <Spinner /> : null}
              {!activeSessionId && !previewSteps.length ? (
                <div className="board-empty">
                  <BluejayMark size={48} withBadge={false} className="opacity-20" />
                  <h2>开始本工作台的一次会话</h2>
                  <p>
                    {effectiveEmployee
                      ? `由「${effectiveEmployee.name}」按 ${manifest?.process?.length ?? 0} 步 SOP 执行；高风险动作会停下等你审批。`
                      : '请先在「工作台设定」中绑定 AI 员工。'}
                  </p>
                </div>
              ) : null}

              {!activeSessionId && previewSteps.length ? (
                <>
                  <div className="tl-head">
                    <h2>待执行 SOP</h2>
                    <span className="cnt">
                      来自 manifest · {previewSteps.length} 步
                    </span>
                  </div>
                  <div className="timeline">
                    {previewSteps.map((s) => (
                      <StepCard key={s.key} step={s} />
                    ))}
                  </div>
                </>
              ) : null}

              {run && hasConversation ? (
                <>
                  <div className="tl-head">
                    <h2>会话</h2>
                    <span className="cnt">
                      {messages.filter((m) => m.role === 'user').length} 轮 · {done} / {total || 0} 步
                    </span>
                  </div>
                  <div className="chat-thread">
                    {messages.map((m) => {
                      const isUser = m.role === 'user';
                      const turnSteps = steps.filter((s) => (s.turn ?? 1) === m.turnNo);
                      const turnDeliverables = deliverables.filter(
                        (d) => (d.turn ?? 1) === m.turnNo,
                      );
                      const lastUserMessage = [...messages].reverse().find((x) => x.role === 'user');
                      const lastAssistantMessage = [...messages]
                        .reverse()
                        .find((x) => x.role === 'assistant');
                      const showEdit = isUser && m.id === lastUserMessage?.id && canContinue;
                      const showRegenerate =
                        !isUser && m.id === lastAssistantMessage?.id && canContinue;
                      return (
                        <div
                          key={m.id}
                          className={cn('chat-turn', isUser ? 'is-user' : 'is-assistant')}
                        >
                          <div className="chat-bubble">
                            {isUser ? (
                              <p className="chat-text">{m.content}</p>
                            ) : (
                              <Markdown text={m.content} />
                            )}
                            {m.inputFiles?.length ? (
                              <div className="chat-files">
                                {m.inputFiles.map((f) => (
                                  <span key={`${m.id}-${f.path}`} className="chat-file">
                                    <Paperclip size={10} /> {f.name}
                                  </span>
                                ))}
                              </div>
                            ) : null}
                            {showEdit || showRegenerate ? (
                              <div className="chat-acts">
                                {showEdit ? (
                                  <button
                                    type="button"
                                    className="chat-act"
                                    onClick={() => beginEditMessage(m.content, m.inputFiles)}
                                  >
                                    <Pencil size={11} /> 编辑
                                  </button>
                                ) : null}
                                {showRegenerate ? (
                                  <button
                                    type="button"
                                    className="chat-act"
                                    onClick={() => void regenerate()}
                                  >
                                    <RotateCcw size={11} /> 重新生成
                                  </button>
                                ) : null}
                              </div>
                            ) : null}
                          </div>
                          {isUser && (turnSteps.length || turnDeliverables.length) ? (
                            <div className="chat-exec">
                              <div className="timeline">
                                {turnSteps.map((s) => (
                                  <Fragment key={s.key}>
                                    <StepCard step={s} />
                                    {turnDeliverables
                                      .filter((d) => d.stepRef === s.skillRef)
                                      .map(renderDeliverable)}
                                  </Fragment>
                                ))}
                                {turnDeliverables
                                  .filter(
                                    (d) => !turnSteps.some((s) => s.skillRef === d.stepRef),
                                  )
                                  .map(renderDeliverable)}
                              </div>
                            </div>
                          ) : null}
                        </div>
                      );
                    })}
                  </div>
                </>
              ) : null}

              {run && !hasConversation && steps.length ? (
                <>
                  <div className="tl-head">
                    <h2>执行时间线</h2>
                    <span className="cnt">
                      {done} / {total} 步完成
                    </span>
                  </div>
                  <div className="timeline">
                    {steps.map((s) => {
                      const inline = deliverables.filter((d) => d.stepRef === s.skillRef);
                      return (
                        <Fragment key={s.key}>
                          <StepCard step={s} />
                          {inline.map(renderDeliverable)}
                        </Fragment>
                      );
                    })}
                    {deliverables
                      .filter((d) => !steps.some((s) => s.skillRef === d.stepRef))
                      .map(renderDeliverable)}
                  </div>
                </>
              ) : null}

              {approval ? <ApprovalCard approval={approval} onDecide={(d, c) => activeSessionId && void useRunsStore.getState().decide(activeSessionId, d, c)} busy={false} /> : null}
              {resolved ? (
                <ApprovalCard
                  approval={resolved.approval}
                  onDecide={() => undefined}
                  busy
                  resolved={resolved.decision}
                  decisionComment={resolved.comment}
                />
              ) : null}
              {run?.error ? (
                <div className="run-error" role="alert">
                  {run.error}
                  <button type="button" onClick={() => activeSessionId && useRunsStore.getState().clearError(activeSessionId)}>
                    知道了
                  </button>
                </div>
              ) : null}
              {deliverables.length && status === 'COMPLETED' ? (
                <ObserveBar
                  onFeedback={(v, c) => activeSessionId && void useRunsStore.getState().feedback(activeSessionId, v, c)}
                  disabled={running}
                />
              ) : null}
            </div>
          </Block>

          {/* 2. 交付物 */}
          <Block
            id="artifacts"
            title="交付物"
            icon={Package}
            area="artifacts"
            focused={focused}
            onFocusChange={setFocused}
            meta={deliverables.length ? <span className="blk-meta-pill">{deliverables.length}</span> : null}
          >
            <ArtifactPanel deliverables={deliverables} onExport={onExport} />
          </Block>

          {/* 3. 检视台 */}
          <Block
            id="inspector"
            title="检视台"
            icon={ScanLine}
            area="inspector"
            focused={focused}
            onFocusChange={setFocused}
            meta={events.length ? <span className="blk-meta-pill">{events.length} 留痕</span> : null}
          >
            <div className="insp">
              <div className="insp-tabs" role="tablist">
                {(
                  [
                    { id: 'overview', label: '概览' },
                    { id: 'sop', label: 'SOP' },
                    { id: 'audit', label: '留痕' },
                  ] as Array<{ id: InspectorTab; label: string }>
                ).map((t) => (
                  <button
                    key={t.id}
                    role="tab"
                    aria-selected={inspectorTab === t.id}
                    className={cn(inspectorTab === t.id && 'on')}
                    onClick={() => setInspectorTab(t.id)}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
              <div className="insp-body">
                {inspectorTab === 'overview' ? (
                  <div className="fact-grid">
                    <div className="fact">
                      <div className="fact-k">SOP 进度</div>
                      <div className="fact-v">
                        <span className="num">{done}</span> / {total || 0} 步
                      </div>
                      <div className="bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress}>
                        <i style={{ width: `${progress}%` }} />
                      </div>
                    </div>
                    <div className="fact">
                      <div className="fact-k">
                        <Coins size={11} /> 预算
                      </div>
                      <div className="fact-v">
                        <span className="num">¥{cost.toFixed(2)}</span> <small>/ ¥{budget}</small>
                      </div>
                      <div className={cn('bar', budget > 0 && cost > budget && 'bad')}>
                        <i style={{ width: `${budget > 0 ? Math.min(100, (cost / budget) * 100) : 0}%` }} />
                      </div>
                    </div>
                    <div className="fact">
                      <div className="fact-k">
                        <Repeat size={11} /> 循环上限
                      </div>
                      <div className="fact-v">
                        <span className="num">{maxLoops}</span> <small>次</small>
                      </div>
                    </div>
                    <div className="fact">
                      <div className="fact-k">
                        <ShieldAlert size={11} /> 写权限
                      </div>
                      <div className="fact-v text-[13px]">
                        {manifest?.boundaries.write_policy === 'workspace_output_only'
                          ? '仅产物目录'
                          : manifest?.boundaries.write_policy === 'none'
                            ? '只读'
                            : manifest?.boundaries.write_policy === 'approved_write'
                              ? '审批后写入'
                              : '—'}
                      </div>
                    </div>
                  </div>
                ) : null}

                {inspectorTab === 'sop' ? (
                  <ol className="sop-list">
                    {(manifest?.process ?? []).map((p, i) => {
                      const st = sopSteps[i]?.status ?? 'pending';
                      return (
                        <li key={i}>
                          <span className="n">{i + 1}</span>
                          <span className="min-w-0">
                            <span className="block text-[12.5px]">{p.step}</span>
                            <span className="sk mono">
                              {p.skill} · {STEP_LABEL[st] ?? st}
                            </span>
                          </span>
                        </li>
                      );
                    })}
                    {!manifest?.process?.length ? <p className="hint">该岗位未声明 SOP。</p> : null}
                  </ol>
                ) : null}

                {inspectorTab === 'audit' ? (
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
                      任务开始后，技能调用、工具调用、Guard 拦截与审批决策都会写入仅追加的 session_events 审计流。
                    </div>
                  )
                ) : null}
              </div>
            </div>
          </Block>

          {/* 4. 任务输入 */}
          <Block
            id="composer"
            title="任务输入"
            icon={PenLine}
            area="composer"
            focused={focused}
            onFocusChange={setFocused}
          >
            <div className="composer-block">
              {editingTurn ? (
                <div className="composer-edit-banner" role="status">
                  <Pencil size={12} />
                  <span>正在编辑上一轮要求；发送后会替换该轮并重新执行。</span>
                  <button
                    type="button"
                    onClick={() => {
                      setEditingTurn(false);
                      setDraft('');
                      setFiles([]);
                    }}
                  >
                    取消
                  </button>
                </div>
              ) : null}
              {files.length ? (
                <div className="flex flex-wrap gap-1.5 mb-2">
                  {files.map((f, i) => (
                    <Pill key={`${f.path}-${i}`} tone="accent">
                      <Paperclip size={11} /> {f.name}
                      <button className="ml-1" onClick={() => setFiles((p) => p.filter((_, j) => j !== i))} aria-label="移除附件">
                        ×
                      </button>
                    </Pill>
                  ))}
                </div>
              ) : null}
              <div className="composer-box">
                <textarea
                  className="w-full bg-transparent outline-none resize-none text-[13.5px] leading-relaxed"
                  style={{ minHeight: 56 }}
                  placeholder={
                    editingTurn
                      ? '修改上一轮要求后重新执行…'
                      : activeSessionId
                        ? canContinue
                          ? '继续追问，或要求修改本轮结果…'
                          : approval
                            ? '请先处理上方审批，再继续本轮会话…'
                            : '本轮执行中…'
                        : '描述任务目标，开始本工作台的一次会话…'
                  }
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape' && editingTurn) {
                      e.preventDefault();
                      setEditingTurn(false);
                      setDraft('');
                      setFiles([]);
                      return;
                    }
                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault();
                      void send();
                    }
                  }}
                  disabled={running}
                  aria-label={editingTurn ? '修改上一轮任务输入' : '任务输入'}
                />
                <div className="composer-bar">
                  <input ref={fileInput} type="file" multiple className="hidden" onChange={onPickFiles} />
                  <Button className="btn-sm" onClick={() => fileInput.current?.click()}>
                    <Paperclip size={13} /> 附件
                  </Button>
                  <span className="kbd">
                    <kbd>Enter</kbd> {canContinue ? '继续' : '执行'} · <kbd>Shift</kbd>+<kbd>Enter</kbd> 换行
                  </span>
                  <span className="sp" />
                  {running ? (
                    <Button variant="danger-soft" onClick={() => activeSessionId && useRunsStore.getState().stop(activeSessionId)}>
                      <Square size={13} /> 终止
                    </Button>
                  ) : (
                    <Button
                      variant="primary"
                      disabled={activeSessionId ? !canContinue : !effectiveKey}
                      onClick={() => void send()}
                    >
                      {editingTurn ? (
                        <>
                          <RotateCcw size={13} /> 重新执行
                        </>
                      ) : canContinue ? (
                        <>
                          <Repeat size={13} /> 继续
                        </>
                      ) : (
                        <>
                          <Play size={13} /> 执行
                        </>
                      )}
                    </Button>
                  )}
                </div>
              </div>
              <p className="composer-hint">
                {activeSessionId
                  ? `同一任务内多轮 · 仍复用 ${effectiveEmployee?.name ?? '当前员工'} 的 SOP、审批与预算`
                  : `将生效：${effectiveEmployee?.name ?? '未绑定员工'} · agent.md · ${workbench.config.skillKeys.length} Skills · 循环 ${maxLoops} 次 · 预算 ¥${budget}`}
              </p>
            </div>
          </Block>

          {/* 5. 工作台设定 */}
          <Block
            id="config"
            title="工作台设定"
            icon={Settings2}
            area="config"
            focused={focused}
            onFocusChange={setFocused}
            meta={<span className="blk-meta-pill">{workbench.config.employeeKeys.length} 员工</span>}
          >
            <WorkbenchConfig
              config={workbench.config}
              employees={employees}
              skills={skills}
              manifest={manifest}
              onChange={updateCfg}
            />
          </Block>
        </Board>
      </main>

      <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} commands={commands} />

      {toast ? (
        <div className="wb-toast anim-enter" role="status" aria-live="polite">
          {toast}
        </div>
      ) : null}
    </div>
  );
}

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

function payloadText(e: { seqNo: number; payload: Record<string, unknown>; skillRef: string | null }): string {
  const p = e.payload;
  const v = p.title ?? p.detail ?? p.summary;
  return typeof v === 'string' && v ? v : (e.skillRef ?? '');
}