import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { Deliverable } from '@agentdesk/shared-types';
import {
  Activity,
  ArrowUp,
  ChevronRight,
  Coins,
  Command as CommandIcon,
  FileText,
  Layers,
  PanelLeftOpen,
  Paperclip,
  Pencil,
  Plus,
  Repeat,
  RotateCcw,
  Settings2,
  ShieldAlert,
  Sparkles,
  Square,
} from 'lucide-react';
import {
  getEmployee,
  listApprovals,
  listConnectors,
  listEmployees,
  listPlugins,
  listSkills,
  listTasks,
} from '../lib/backend';
import { Button, Pill, Spinner, cn } from '../components/ui';
import {
  ApprovalCard,
  ElicitationCard,
  ExecutionTrail,
  StreamingCard,
  type FeedbackVerdict,
} from '../components/workbench-parts';
import { PolicyChip } from '../components/PolicyProvenance';
import { WorkbenchSidebar } from '../components/WorkbenchSidebar';
import { ComposerPlus, type SpaceEntry } from '../components/ComposerPlus';
import { ModePicker, WorkspacePicker, type AgentMode } from '../components/ComposerPickers';
import { SkillManagerDialog } from '../components/SkillManagerDialog';
import { RightPanel, type RightTab } from '../components/RightPanel';
import { CommandPalette, type Command } from '../components/CommandPalette';
import { BluejayMark } from '../components/BluejayMark';
import { Markdown } from '../components/Markdown';
import { Splitter } from '../components/Splitter';
import { applyAgentTheme } from '../lib/agent-theme';
import { clampWidth, loadLayout, saveLayout, type PanelLayout } from '../lib/panel-layout';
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
import { createSkill, deleteSkill, loadSkills, type LocalSkill } from '../lib/skill-store';
import { togglePluginSelection } from '../lib/capability-pack';
import { backgroundRuns, budgetUsage, isWaitingForHuman, runLimits } from '../lib/run-insights';
import { useAppStore } from '../store';

interface AttachedFile {
  name: string;
  path: string;
  text?: string;
}

const SUGGESTIONS = [
  '把本周周会纪要整理成一页行动项清单。',
  '初审这份课题材料，给出是否进入立项评审会的结论。',
  '把这份合同与标准模板逐条比对，标出偏离条款。',
];

export function WorkbenchPage({ initialKey }: { initialKey?: string }) {
  const employeesQ = useQuery({ queryKey: ['employees'], queryFn: () => listEmployees() });
  const skillsQ = useQuery({ queryKey: ['skills'], queryFn: listSkills });
  const connectorsQ = useQuery({ queryKey: ['connectors'], queryFn: listConnectors });
  const pluginsQ = useQuery({ queryKey: ['plugins'], queryFn: listPlugins });
  const tasksQ = useQuery({ queryKey: ['tasks'], queryFn: listTasks, refetchInterval: 5000 });
  const approvalsQ = useQuery({ queryKey: ['approvals'], queryFn: () => listApprovals(), refetchInterval: 5000 });

  const [wbState, setWbState] = useState<WorkbenchState>(() => loadState());
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [layout, setLayout] = useState<PanelLayout>(() => loadLayout());
  const [rightOpen, setRightOpen] = useState(false);
  const [rightTab, setRightTab] = useState<RightTab>('timeline');
  const [draft, setDraft] = useState('');
  const [files, setFiles] = useState<AttachedFile[]>([]);
  const [toast, setToast] = useState('');
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [plusOpen, setPlusOpen] = useState(false);
  const [editingTurn, setEditingTurn] = useState(false);
  const [customSkills, setCustomSkills] = useState<LocalSkill[]>(() => loadSkills());
  const [folders, setFolders] = useState<string[]>([]);
  const [skillDialogOpen, setSkillDialogOpen] = useState(false);
  const [skillCreating, setSkillCreating] = useState(false);

  const fileInput = useRef<HTMLInputElement | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  const employees = employeesQ.data ?? [];
  const skills = skillsQ.data ?? [];
  const connectors = connectorsQ.data ?? [];
  const plugins = pluginsQ.data ?? [];
  const tasks = tasksQ.data ?? [];
  const workbench = findWorkbench(wbState, wbState.activeWorkbenchId) ?? wbState.workbenches[0]!;
  const run = useRun(activeSessionId);
  const policy = useAppStore((s) => s.policy);
  const allRuns = useRunsStore((s) => s.runs);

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

  useEffect(() => {
    saveLayout(layout);
  }, [layout]);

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

  const refreshFolders = useCallback(async () => {
    try {
      setFolders(await window.agentAPI.workspace.getAuthorizedFolders());
    } catch {
      /* 目录读取失败不阻塞对话 */
    }
  }, []);

  useEffect(() => {
    void refreshFolders();
  }, [refreshFolders]);

  // 选中历史会话时按需加载详情到 runs store。
  useEffect(() => {
    if (!activeSessionId) return;
    if (!useRunsStore.getState().runs[activeSessionId]) void useRunsStore.getState().load(activeSessionId);
  }, [activeSessionId]);

  // 新交付物出现时自动展开右侧栏，省掉“去哪里看结果”的一步。
  const deliverableCount = run?.deliverables.length ?? 0;
  useEffect(() => {
    if (!deliverableCount) return;
    const latest = run?.deliverables[deliverableCount - 1];
    if (!latest) return;
    setRightOpen(true);
    setRightTab((cur) => (cur.startsWith('d:') ? cur : `d:${latest.id}`));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deliverableCount, run?.deliverables[deliverableCount - 1]?.id]);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
  }, [run?.messages.length, run?.status, run?.approval?.id]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((v) => !v);
      } else if (e.key === 'Escape') {
        setPaletteOpen(false);
        setPlusOpen(false);
        setRightOpen(false);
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
    setEditingTurn(false);
  }

  function newWorkbench() {
    const name = window.prompt('新建工作台名称', '新工作台')?.trim() || '新工作台';
    const wb = makeWorkbench(name);
    setWbState((prev) => addWorkbench(prev, wb));
    setActiveSessionId(null);
    setRightTab('config');
    setRightOpen(true);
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
    setRightOpen(false);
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

  function pickEmployee(key: string) {
    const e = employees.find((x) => x.employeeKey === key);
    updateCfg({ employeeKeys: [key, ...workbench.config.employeeKeys.filter((k) => k !== key)] });
    showToast(e ? `已加载 AI 员工：${e.name}` : '已切换 AI 员工');
  }

  function toggleSkill(key: string) {
    const on = workbench.config.skillKeys.includes(key);
    updateCfg({
      skillKeys: on
        ? workbench.config.skillKeys.filter((k) => k !== key)
        : [...workbench.config.skillKeys, key],
    });
  }

  function setMode(mode: AgentMode) {
    updateCfg({ mode });
    showToast(
      mode === 'ask' ? '已切换到询问模式：执行前先确认计划' : mode === 'full' ? '已切换到完全模式：尽量减少打断' : '已切换到自主模式',
    );
  }

  /** 加载插件 = 启用其技能；关闭时只移除没有其他已加载插件依赖的技能。 */
  function togglePlugin(key: string) {
    const plugin = plugins.find((p) => p.pluginKey === key);
    if (!plugin) return;
    const on = (workbench.config.pluginKeys ?? []).includes(key);
    const next = togglePluginSelection(
      plugins,
      {
        pluginKeys: workbench.config.pluginKeys ?? [],
        skillKeys: workbench.config.skillKeys,
      },
      key,
    );
    updateCfg(next);
    showToast(on ? `已关闭插件：${plugin.name}` : `已加载插件：${plugin.name}`);
  }

  function toggleCustomSkill(key: string) {
    const loaded = workbench.config.customSkillKeys ?? [];
    updateCfg({
      customSkillKeys: loaded.includes(key) ? loaded.filter((k) => k !== key) : [...loaded, key],
    });
  }

  function createCustomSkill(input: { name: string; description: string; instructions: string }) {
    const skill = createSkill(input);
    setCustomSkills(loadSkills());
    updateCfg({ customSkillKeys: [...(workbench.config.customSkillKeys ?? []), skill.key] });
    showToast(`已创建并加载技能：${skill.name}`);
  }

  function deleteCustomSkill(key: string) {
    deleteSkill(key);
    setCustomSkills(loadSkills());
    updateCfg({ customSkillKeys: (workbench.config.customSkillKeys ?? []).filter((k) => k !== key) });
  }

  async function chooseWorkspace() {
    try {
      const picked = await window.agentAPI.workspace.selectFolder();
      if (!picked) return;
      updateCfg({ workspaceDir: picked });
      await refreshFolders();
      showToast(`工作目录（沙箱）：${picked}`);
    } catch (err) {
      showToast((err as Error).message || '选择工作目录失败');
    }
  }

  const listSpaceFiles = useCallback(async (folder: string): Promise<SpaceEntry[]> => {
    return window.agentAPI.workspace.listFolder(folder);
  }, []);

  async function addSpaceFile(entry: SpaceEntry) {
    let text: string | undefined;
    try {
      text = await window.agentAPI.workspace.readTextFile(entry.path);
    } catch {
      text = undefined;
    }
    // 密级安检在主进程执行：命中密级标记或身份证号时直接拦下，不进模型上下文。
    const inspection = await window.agentAPI.workspace.inspectUpload({ name: entry.name, text });
    if (!inspection.allowed) {
      showToast(inspection.reason);
      return;
    }
    setFiles((prev) => [...prev, { name: entry.name, path: entry.path, text }]);
    showToast(
      inspection.level === 'warn'
        ? inspection.reason
        : text
          ? `已添加 ${entry.name}`
          : `已添加 ${entry.name}（仅路径引用）`,
    );
  }

  function insertGoal(text: string) {
    setDraft((d) => (d.trim() ? `${d.trim()}\n\n${text}` : text));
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
      showToast('请先在输入框的 + 号里选择 AI 员工');
      setPlusOpen(true);
      return;
    }
    if (!workbench.config.workspaceDir) {
      showToast('请先选择工作目录（沙箱），再开始任务');
      return;
    }
    const captured = files;
    const pluginNames = plugins
      .filter((p) => (workbench.config.pluginKeys ?? []).includes(p.pluginKey))
      .map((p) => p.name);
    setDraft('');
    setFiles([]);
    try {
      const id = await useRunsStore.getState().start({
        employeeKey: effectiveKey,
        prompt: text,
        files: captured,
        config: workbench.config,
        manifest,
        pluginNames,
        policyVersion: policy?.version,
      });
      if (id) {
        setWbState((prev) => addSession(prev, workbench.id, id));
        setActiveSessionId(id);
        setRightTab('timeline');
        // 侧栏会话依赖任务列表；新建后立即刷新，避免几秒内显示“还没有会话”。
        void tasksQ.refetch();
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
  }

  async function regenerate() {
    if (!activeSessionId || !canContinue) return;
    try {
      await useRunsStore.getState().followUp(activeSessionId, '', [], 'regenerate');
    } catch (err) {
      showToast((err as Error).message || '重新生成失败');
    }
  }

  function openDeliverable(d: Deliverable) {
    setRightTab(`d:${d.id}`);
    setRightOpen(true);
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
      const inspection = await window.agentAPI.workspace.inspectUpload({ name: file.name, text });
      if (!inspection.allowed) {
        showToast(inspection.reason);
        continue;
      }
      if (inspection.level === 'warn') showToast(inspection.reason);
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
      const ext = d.kind === 'html' ? 'html' : 'md';
      const target = await window.agentAPI.workspace.exportArtifact(folders[0]!, `${d.title}.${ext}`, d.content);
      showToast(`已导出到 ${target}`);
    } catch (err) {
      showToast((err as Error).message || '导出失败');
    }
  }

  // ---------- 派生数据 ----------
  const previewSteps = useMemo(() => buildSopSteps(manifest), [manifest]);
  const steps = run?.steps.length ? run.steps : activeSessionId ? [] : previewSteps;
  const limits = useMemo(() => runLimits(manifest, workbench.config), [manifest, workbench.config]);
  const budget = useMemo(() => budgetUsage(steps, limits.budgetCapCny), [steps, limits.budgetCapCny]);
  const bgRuns = useMemo(
    () => backgroundRuns(allRuns, activeSessionId, workbench.sessionIds),
    [allRuns, activeSessionId, workbench.sessionIds],
  );
  const deliverables = run?.deliverables ?? [];
  const events = run?.events ?? [];
  const approval = run?.approval ?? null;
  const resolved = run?.resolved ?? null;
  const running = run?.running ?? false;
  const status = run?.status ?? '';
  const messages = run?.messages ?? [];
  const hasConversation = messages.length > 0;
  // 上下文额度：按字符估算 token（中文约 1 字 ≈ 1.5 token 的保守估计），对比常见 128k 窗口。
  const ctxChars = messages.reduce(
    (n, m) =>
      n +
      m.content.length +
      (m.inputFiles?.reduce((s, file) => s + (file.text?.length ?? 0), 0) ?? 0),
    0,
  );
  const ctxTokens = Math.ceil(ctxChars / 1.5);
  // 缓存命中：网关若返回 prompt_tokens_details.cached_tokens，会在步骤事件里累积。
  const cachedTokens = events.reduce(
    (n, e) => n + Number((e.payload as Record<string, unknown>).cachedTokens ?? 0),
    0,
  );
  const canContinue = Boolean(
    activeSessionId && run && isTerminalStatus(status) && !running && !approval && !run.elicitation,
  );
  const total = Math.max(manifest?.process?.length ?? 0, steps.length);
  const done = steps.filter((s) => s.status === 'success').length;
  const progress = total ? Math.min(100, Math.round((done / total) * 100)) : 0;
  const pendingCount = (approvalsQ.data ?? []).length;
  const meta = activeSessionId ? wbState.sessionMeta?.[activeSessionId] : undefined;
  const sessionTitleText = activeSessionId
    ? sessionTitle(meta, run?.employeeKey ? (effectiveEmployee?.name ?? '会话') : '会话')
    : '新会话';

  const commands: Command[] = useMemo(() => {
    const viewCmds: Command[] = [
      { id: 'open-timeline', label: '打开：会话时间线', icon: Layers, keywords: 'timeline 执行', run: () => { setRightOpen(true); setRightTab('timeline'); } },
      { id: 'open-audit', label: '打开：留痕', icon: FileText, keywords: 'audit 审计', run: () => { setRightOpen(true); setRightTab('audit'); } },
      { id: 'open-config', label: '打开：工作台设定', icon: Settings2, keywords: 'agent.md skills 预算', run: () => { setRightOpen(true); setRightTab('config'); } },
      { id: 'open-boundary', label: '打开：边界与托管策略', icon: ShieldAlert, keywords: 'boundary policy 边界 策略 锁定 预算', run: () => { setRightOpen(true); setRightTab('boundary'); } },
    ];
    const wbCmds: Command[] = wbState.workbenches.map((w) => ({
      id: `wb-${w.id}`,
      label: `切换工作台：${w.name}`,
      hint: w.id === workbench.id ? '当前' : `${w.sessionIds.length} 会话`,
      keywords: 'workbench 工作台 项目',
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
            icon: Sparkles,
            keywords: `session 会话 ${task.employeeName} ${task.status}`,
            run: () => {
              setWbState((prev) => setActiveWorkbench(prev, w.id));
              setActiveSessionId(taskId);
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
      ...viewCmds,
    ];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wbState, workbench.id, workbench.name, tasks]);

  return (
    <div className="wk">
      {layout.railCollapsed ? (
        <button
          type="button"
          className="wk-rail-open"
          onClick={() => setLayout((l) => ({ ...l, railCollapsed: false }))}
          title="展开左侧工作台"
          aria-label="展开左侧工作台"
        >
          <PanelLeftOpen size={16} />
        </button>
      ) : (
        <>
      <WorkbenchSidebar
        state={wbState}
        activeSessionId={activeSessionId}
        tasks={tasks}
        width={layout.railW}
        brand="Bluejay"
        brandSub="企业工作 Agent"
        onSelectWorkbench={selectWorkbench}
        onNewWorkbench={newWorkbench}
        onDeleteWorkbench={deleteWorkbench}
        onNewSession={newSession}
        onSelectSession={(id) => {
          setActiveSessionId(id);
        }}
        onOpenConfig={() => {
          setRightTab('config');
          setRightOpen(true);
        }}
        onRenameSession={renameSessionTitle}
        onTogglePinSession={pinSession}
        onDeleteSession={deleteSession}
        onCollapse={() => setLayout((l) => ({ ...l, railCollapsed: true }))}
      />
      <Splitter
        side="left"
        label="调整左侧栏宽度"
        onResize={(_side, dx) =>
          setLayout((l) => ({ ...l, railW: clampWidth('left', l.railW + dx) }))
        }
      />
        </>
      )}

      <main className="chat-main">
        <header className="chat-top">
          <div className="chat-top-id">
            <span className={cn('chat-top-avatar', running && 'chat-top-avatar-bird')}>
              {running ? (
                <BluejayMark size={28} withBadge thinking state="running" />
              ) : (
                effectiveEmployee?.name.slice(0, 1) ?? workbench.emoji
              )}
            </span>
            <div className="chat-top-meta">
              <div className="chat-top-line">
                <h1 className="truncate">{sessionTitleText}</h1>
                {status ? <Pill tone={statusTone(status)}>{statusLabel(status)}</Pill> : null}
                {pendingCount ? (
                  <span className="wk-badge" title="待审批">
                    <ShieldAlert size={11} /> {pendingCount}
                  </span>
                ) : null}
              </div>
              <p className="chat-top-sub truncate">
                {effectiveEmployee ? effectiveEmployee.name : '未选择 AI 员工'}
                <span className="chat-top-dot">·</span>
                {workbench.name}
                {workbench.config.skillKeys.length
                  ? ` · ${workbench.config.skillKeys.length} Skills`
                  : ''}
                {workbench.config.pluginKeys?.length ? ` · ${workbench.config.pluginKeys.length} 插件` : ''}
                {workbench.config.workspaceDir
                  ? ` · 📁 ${workbench.config.workspaceDir.split(/[\\/]/).filter(Boolean).at(-1) ?? ''}`
                  : ' · 未选工作目录'}
              </p>
            </div>
          </div>
          <div className="chat-top-tools">
            {activeSessionId ? (
              <button
                type="button"
                className={cn('tl-capsule', running && 'is-live')}
                onClick={() => {
                  setRightTab('timeline');
                  setRightOpen((v) => (rightTab === 'timeline' ? !v : true));
                }}
                title="展开会话时间线"
              >
                <span className="tl-capsule-dot" />
                <span className="tl-capsule-txt">
                  {done}/{total || 0} 步
                </span>
                <ChevronRight size={12} />
              </button>
            ) : null}
            {activeSessionId ? (
              <button
                type="button"
                className={cn('tl-capsule', budget.over && 'is-alert')}
                onClick={() => {
                  setRightTab('boundary');
                  setRightOpen(true);
                }}
                title={`单任务预算 ${budget.label} · 循环上限 ${limits.loopCap} 次`}
              >
                <Coins size={11} />
                <span className="tl-capsule-txt">{budget.label}</span>
              </button>
            ) : null}
            <PolicyChip
              policy={policy}
              onOpenBoundary={() => {
                setRightTab('boundary');
                setRightOpen(true);
              }}
            />
            <Button className="btn-sm" onClick={newSession} title="新会话">
              <Plus size={13} /> 新会话
            </Button>
            <Button className="btn-sm" onClick={() => setPaletteOpen(true)} title="命令面板 Ctrl/⌘ K">
              <CommandIcon size={13} /> <span className="kbd-inline">K</span>
            </Button>
          </div>
        </header>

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

        <div className={cn('chat-body', !activeSessionId && 'is-centered')}>
        <div className="chat-scroll" ref={scrollRef}>
          {activeSessionId && !run ? <Spinner /> : null}

          {!activeSessionId ? (
            <div className="chat-hero">
              <div className="chat-hero-mark">
                <BluejayMark size={54} withBadge={false} />
              </div>
              <h2 className="chat-hero-title">
                Bluejay，<span>我帮你</span>
              </h2>
              <p className="chat-hero-sub">
                {effectiveEmployee
                  ? `当前专家：${effectiveEmployee.name}。说出你的需求，我会按 ${manifest?.process?.length ?? 0} 步 SOP 执行，高风险动作会先征求你的同意。`
                  : '在下面的输入框点击 + 号，搜索并加载一位 AI 员工，然后说出你的需求。'}
              </p>
              {employees.length ? (
                <div className="chat-cats" role="group" aria-label="选择 AI 员工">
                  {employees.slice(0, 6).map((e) => (
                    <button
                      key={e.employeeKey}
                      type="button"
                      className={cn('chat-cat', e.employeeKey === effectiveKey && 'on')}
                      onClick={() => pickEmployee(e.employeeKey)}
                      title={e.mission}
                    >
                      <span className="chat-cat-dot" />
                      {e.name}
                    </button>
                  ))}
                </div>
              ) : null}
              <div className="chat-sugs">
                {SUGGESTIONS.map((s) => (
                  <button key={s} type="button" className="chat-sug" onClick={() => setDraft(s)}>
                    {s}
                    <ChevronRight size={12} />
                  </button>
                ))}
              </div>
            </div>
          ) : null}

          {run && hasConversation ? (
            <div className="chat-thread">
              {messages.map((m) => {
                const isUser = m.role === 'user';
                const turnSteps = steps.filter((s) => (s.turn ?? 1) === m.turnNo);
                const turnDeliverables = deliverables.filter((d) => (d.turn ?? 1) === m.turnNo);
                const lastUserMessage = [...messages].reverse().find((x) => x.role === 'user');
                const lastAssistantMessage = [...messages].reverse().find((x) => x.role === 'assistant');
                const showEdit = isUser && m.id === lastUserMessage?.id && canContinue;
                const showRegenerate = !isUser && m.id === lastAssistantMessage?.id && canContinue;
                return (
                  <div key={m.id} className={cn('chat-turn', isUser ? 'is-user' : 'is-assistant')}>
                    {!isUser ? (
                      <span className={cn('chat-avatar', running && 'chat-avatar-bird')}>
                        {running ? (
                          <BluejayMark size={26} withBadge thinking state="running" />
                        ) : (
                          effectiveEmployee?.name.slice(0, 1) ?? 'B'
                        )}
                      </span>
                    ) : null}
                    <div className="chat-col">
                      {isUser ? (
                        <div className="chat-bubble">
                          <p className="chat-text">{m.content}</p>
                          {m.inputFiles?.length ? (
                            <div className="chat-files">
                              {m.inputFiles.map((f) => (
                                <span key={`${m.id}-${f.path}`} className="chat-file">
                                  <Paperclip size={10} /> {f.name}
                                </span>
                              ))}
                            </div>
                          ) : null}
                        </div>
                      ) : (
                        <div className="chat-bubble">
                          <Markdown text={m.content} />
                        </div>
                      )}

                      {isUser && turnSteps.length ? (
                        <div className="chat-exec">
                          <ExecutionTrail
                            steps={turnSteps}
                            running={running && m.turnNo === run?.turn}
                          />
                        </div>
                      ) : null}

                      {isUser && run?.streaming && run.streaming.turn === m.turnNo ? (
                        <div className="chat-exec is-solo">
                          <StreamingCard title={run.streaming.title} text={run.streaming.text} />
                        </div>
                      ) : null}

                      {!isUser && turnDeliverables.length ? (
                        <div className="chat-artifacts">
                          {turnDeliverables.map((d) => (
                            <button
                              key={d.id}
                              type="button"
                              className={cn('artifact-chip', rightTab === `d:${d.id}` && rightOpen && 'on')}
                              onClick={() => openDeliverable(d)}
                            >
                              <span className="artifact-chip-ic">
                                <FileText size={13} />
                              </span>
                              <span className="artifact-chip-main">
                                <span className="artifact-chip-title truncate">{d.title}</span>
                                <span className="artifact-chip-sub mono">
                                  {d.content.length} 字符 · 点开在右侧查看
                                </span>
                              </span>
                              <ChevronRight size={13} />
                            </button>
                          ))}
                        </div>
                      ) : null}

                      {showEdit || showRegenerate ? (
                        <div className="chat-acts">
                          {showEdit ? (
                            <button type="button" className="chat-act" onClick={() => beginEditMessage(m.content, m.inputFiles)}>
                              <Pencil size={11} /> 编辑
                            </button>
                          ) : null}
                          {showRegenerate ? (
                            <button type="button" className="chat-act" onClick={() => void regenerate()}>
                              <RotateCcw size={11} /> 重新生成
                            </button>
                          ) : null}
                        </div>
                      ) : null}
                    </div>
                  </div>
                );
              })}

              {!hasConversation && steps.length ? (
                <div className="chat-exec is-solo">
                  <ExecutionTrail steps={steps} running={running} />
                </div>
              ) : null}

              {!hasConversation && run?.streaming ? (
                <div className="chat-exec is-solo">
                  <StreamingCard title={run.streaming.title} text={run.streaming.text} />
                </div>
              ) : null}

              {approval ? (
                <ApprovalCard
                  approval={approval}
                  onDecide={(d, c) => activeSessionId && void useRunsStore.getState().decide(activeSessionId, d, c)}
                  busy={false}
                />
              ) : null}
              {resolved ? (
                <ApprovalCard
                  approval={resolved.approval}
                  onDecide={() => undefined}
                  busy
                  resolved={resolved.decision}
                  decisionComment={resolved.comment}
                />
              ) : null}
              {run?.elicitation ? (
                <ElicitationCard
                  elicitation={run.elicitation}
                  busy={running && !isWaitingForHuman(status)}
                  onAnswer={(answer) =>
                    activeSessionId &&
                    void useRunsStore.getState().answerElicitation(
                      activeSessionId,
                      run.elicitation!.id,
                      answer,
                    )
                  }
                />
              ) : null}
              {run?.error ? (
                <div className="run-error" role="alert">
                  {run.error}
                  <button
                    type="button"
                    onClick={() => activeSessionId && useRunsStore.getState().clearError(activeSessionId)}
                  >
                    知道了
                  </button>
                </div>
              ) : null}
            </div>
          ) : null}

          {activeSessionId && run && !hasConversation && !steps.length && !running ? (
            <div className="chat-hero">
              <p className="chat-hero-sub">这个会话还没有内容，描述你的需求即可开始。</p>
            </div>
          ) : null}
        </div>

        <div className="composer-wrap">
          {bgRuns.length ? (
            <div className="bg-tray" role="status">
              <span className="bg-tray-h">
                <Activity size={12} /> {bgRuns.length} 个会话在后台执行
              </span>
              <div className="bg-tray-list">
                {bgRuns.map((r) => {
                  const owner = wbState.workbenches.find((w) => w.sessionIds.includes(r.taskId));
                  return (
                    <button
                      key={r.taskId}
                      type="button"
                      className="bg-tray-item"
                      title="切到该会话查看进度"
                      onClick={() => {
                        if (owner) setWbState((prev) => setActiveWorkbench(prev, owner.id));
                        setActiveSessionId(r.taskId);
                      }}
                    >
                      <span className="bg-tray-dot" />
                      {employees.find((e) => e.employeeKey === r.employeeKey)?.name ?? '会话'} · 第{r.turn}轮
                    </button>
                  );
                })}
              </div>
            </div>
          ) : null}
          <div className="composer-card">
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
              <div className="composer-files">
                {files.map((f, i) => (
                  <span key={`${f.path}-${i}`} className="composer-file">
                    <Paperclip size={11} /> {f.name}
                    <button
                      type="button"
                      onClick={() => setFiles((p) => p.filter((_, j) => j !== i))}
                      aria-label="移除附件"
                    >
                      ×
                    </button>
                  </span>
                ))}
              </div>
            ) : null}

            <textarea
              className="composer-input"
              placeholder={
                editingTurn
                  ? '修改上一轮要求后重新执行…'
                  : activeSessionId
                    ? canContinue
                      ? '继续追问，或要求修改本轮结果…'
                      : approval
                        ? '请先处理上方审批，再继续本轮会话…'
                        : run?.elicitation
                          ? '请先回答上方的澄清问题，再继续本轮会话…'
                          : '本轮执行中…'
                    : effectiveEmployee
                      ? `告诉「${effectiveEmployee.name}」你要完成什么…`
                      : '点击 + 选择 AI 员工，然后说出你的需求…'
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
              <button
                type="button"
                className={cn('composer-plus', plusOpen && 'on')}
                onClick={() => setPlusOpen((v) => !v)}
                title="加载 AI 员工、技能、连接器"
                aria-label="加载 AI 员工、技能、连接器"
                aria-expanded={plusOpen}
              >
                <Plus size={16} />
              </button>
              <input ref={fileInput} type="file" multiple className="hidden" onChange={onPickFiles} />
              <button
                type="button"
                className="composer-tool"
                onClick={() => fileInput.current?.click()}
                title="添加附件"
              >
                <Paperclip size={14} />
              </button>
              <WorkspacePicker
                value={workbench.config.workspaceDir}
                folders={folders}
                onChoose={chooseWorkspace}
                onSelect={(folder) => updateCfg({ workspaceDir: folder })}
                onClear={() => updateCfg({ workspaceDir: undefined })}
                disabled={running}
              />
              <ModePicker value={workbench.config.mode ?? 'auto'} onChange={setMode} disabled={running} />
              <span className="composer-agent">
                <span className="composer-agent-dot" style={{ background: 'var(--grad-accent)' }} />
                {effectiveEmployee?.name ?? '未选择专家'}
              </span>
              {effectiveEmployee ? (
                <span className="composer-policy" title="写权限与单任务预算">
                  <ShieldAlert size={11} />
                  {manifest?.boundaries.write_policy === 'none'
                    ? '只读'
                    : manifest?.boundaries.write_policy === 'approved_write'
                      ? '审批后写入'
                      : '仅产物目录'}
                  {workbench.config.budgetCny > 0 ? (
                    <>
                      <span className="composer-policy-sep">·</span>¥{workbench.config.budgetCny}
                    </>
                  ) : null}
                </span>
              ) : null}
              <span className="sp" />
              {running ? (
                <button
                  type="button"
                  className="composer-send is-stop"
                  onClick={() => activeSessionId && useRunsStore.getState().stop(activeSessionId)}
                  title="终止任务"
                  aria-label="终止任务"
                >
                  <Square size={14} />
                </button>
              ) : (
                <button
                  type="button"
                  className="composer-send"
                  disabled={activeSessionId ? !canContinue : !effectiveKey || !workbench.config.workspaceDir}
                  onClick={() => void send()}
                  title={
                    editingTurn
                      ? '重新执行'
                      : canContinue
                        ? '继续'
                        : !workbench.config.workspaceDir && !activeSessionId
                          ? '请先选择工作目录（沙箱）'
                          : '发送'
                  }
                  aria-label={editingTurn ? '重新执行' : canContinue ? '继续' : '发送'}
                >
                  {editingTurn ? <Repeat size={15} /> : <ArrowUp size={16} />}
                </button>
              )}
            </div>

            <ComposerPlus
              open={plusOpen}
              onClose={() => setPlusOpen(false)}
              employees={employees}
              skills={skills}
              connectors={connectors}
              plugins={plugins}
              customSkills={customSkills}
              employeeKey={effectiveKey}
              skillKeys={workbench.config.skillKeys}
              pluginKeys={workbench.config.pluginKeys ?? []}
              customSkillKeys={workbench.config.customSkillKeys ?? []}
              onPickEmployee={pickEmployee}
              onToggleSkill={toggleSkill}
              onTogglePlugin={togglePlugin}
              onToggleCustomSkill={toggleCustomSkill}
              onAddFiles={() => fileInput.current?.click()}
              folders={folders}
              onListFiles={listSpaceFiles}
              onAddSpaceFile={addSpaceFile}
              onInsertGoal={insertGoal}
              onOpenPlan={() => {
                setRightTab('timeline');
                setRightOpen(true);
              }}
              onSetAskMode={() => setMode('ask')}
              onCreateSkill={() => {
                setPlusOpen(false);
                setSkillCreating(true);
                setSkillDialogOpen(true);
              }}
              onManageSkills={() => {
                setPlusOpen(false);
                setSkillCreating(false);
                setSkillDialogOpen(true);
              }}
            />
          </div>
          <p className="composer-hint">
            {activeSessionId
              ? `同一任务内多轮 · 复用 ${effectiveEmployee?.name ?? '当前员工'} 的 SOP、审批与预算`
              : workbench.config.workspaceDir
                ? '按 Enter 发送 · 工作目录内的读写都受沙箱限制'
                : '开始前请先选择工作目录（沙箱）'}
            {progress ? ` · 本轮 ${progress}%` : ''}
            {activeSessionId && ctxTokens
              ? ` · 上下文 ≈ ${(ctxTokens / 1000).toFixed(1)}k / 128k`
              : ''}
            {cachedTokens ? ` · 缓存命中 ${(cachedTokens / 1000).toFixed(1)}k` : ''}
          </p>
        </div>
        </div>
      </main>

      {rightOpen ? (
        <>
          <Splitter
            side="right"
            label="调整右侧栏宽度"
            onResize={(_side, dx) =>
              setLayout((l) => ({ ...l, rightW: clampWidth('right', l.rightW + dx) }))
            }
          />
          <div className="side-dock-wrap" style={{ width: layout.rightW }}>
            <RightPanel
              tab={rightTab}
              onTab={setRightTab}
              onClose={() => setRightOpen(false)}
              deliverables={deliverables}
              steps={steps}
              events={events}
              running={running}
              feedbacks={run?.feedbacks ?? {}}
              onFeedback={(d, v: FeedbackVerdict, c) =>
                activeSessionId &&
                void useRunsStore.getState().feedback(activeSessionId, v, c, {
                  deliverableId: d.id,
                  stepRef: d.stepRef,
                })
              }
              onExport={onExport}
              config={workbench.config}
              employees={employees}
              skills={skills}
              manifest={manifest}
              onConfigChange={updateCfg}
            />
          </div>
        </>
      ) : null}

      <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} commands={commands} />

      <SkillManagerDialog
        open={skillDialogOpen}
        skills={customSkills}
        defaultCreating={skillCreating}
        onClose={() => setSkillDialogOpen(false)}
        onCreate={createCustomSkill}
        onDelete={deleteCustomSkill}
      />

      {toast ? (
        <div className="wb-toast anim-enter" role="status" aria-live="polite">
          {toast}
        </div>
      ) : null}
    </div>
  );
}
