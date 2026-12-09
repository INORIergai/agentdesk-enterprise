import { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { ApprovalDto, Deliverable, StreamEvent, TaskSummary } from '@agentdesk/shared-types';
import { Inbox, Paperclip, Play, Pin, Square } from 'lucide-react';
import {
  createTask,
  decideApproval,
  getTask,
  listApprovals,
  listEmployees,
  listTasks,
  observe,
  streamTask,
} from '../lib/backend';
import { Button, Pill, Spinner, cn, fmtDate } from '../components/ui';
import { ApprovalCard, ArtifactPanel, ObserveBar, StepCard, type StepState } from '../components/workbench-parts';
import { BluejayMark } from '../components/BluejayMark';

interface AttachedFile {
  name: string;
  path: string;
  text?: string;
}

export function WorkbenchPage({ initialKey }: { initialKey?: string }) {
  const employeesQ = useQuery({ queryKey: ['employees'], queryFn: () => listEmployees() });
  const tasksQ = useQuery({ queryKey: ['tasks'], queryFn: listTasks, refetchInterval: 5000 });
  const approvalsQ = useQuery({ queryKey: ['approvals'], queryFn: () => listApprovals() });

  const [selectedKey, setSelectedKey] = useState<string>(initialKey ?? '');
  const [prompt, setPrompt] = useState('');
  const [files, setFiles] = useState<AttachedFile[]>([]);
  const [steps, setSteps] = useState<StepState[]>([]);
  const [deliverables, setDeliverables] = useState<Deliverable[]>([]);
  const [approval, setApproval] = useState<ApprovalDto | null>(null);
  const [status, setStatus] = useState<string>('');
  const [activeTaskId, setActiveTaskId] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const [toast, setToast] = useState('');
  const [rightOpen, setRightOpen] = useState(true);
  const abortRef = useRef<AbortController | null>(null);
  const fileInput = useRef<HTMLInputElement | null>(null);

  const employees = employeesQ.data ?? [];
  const selected = useMemo(
    () => employees.find((e) => e.employeeKey === selectedKey) ?? employees[0],
    [employees, selectedKey],
  );

  useEffect(() => {
    if (!selectedKey && employees.length) setSelectedKey(employees[0]!.employeeKey);
  }, [employees, selectedKey]);

  useEffect(() => {
    if (initialKey) setSelectedKey(initialKey);
  }, [initialKey]);

  useEffect(() => () => abortRef.current?.abort(), []);

  function showToast(msg: string) {
    setToast(msg);
    setTimeout(() => setToast(''), 2600);
  }

  function upsertStep(ev: Extract<StreamEvent, { type: 'step' }>) {
    setSteps((prev) => {
      const idx = prev.findIndex((s) => s.skillRef === ev.skillRef);
      const next: StepState = {
        key: ev.skillRef,
        skillRef: ev.skillRef,
        title: ev.title,
        status: ev.status,
        durationMs: ev.durationMs ?? (idx >= 0 ? prev[idx]!.durationMs : undefined),
        costCny: ev.costCny ?? (idx >= 0 ? prev[idx]!.costCny : undefined),
        detail: ev.detail ?? (idx >= 0 ? prev[idx]!.detail : undefined),
      };
      if (idx >= 0) {
        const copy = [...prev];
        copy[idx] = next;
        return copy;
      }
      return [...prev, next];
    });
  }

  async function runTask() {
    if (!selected) return;
    setSteps([]);
    setDeliverables([]);
    setApproval(null);
    setStatus('CREATED');
    setRunning(true);
    try {
      const task = await createTask({ employeeKey: selected.employeeKey, inputFiles: files, prompt });
      setActiveTaskId(task.id);
      tasksQ.refetch();
      const ac = new AbortController();
      abortRef.current = ac;
      await streamTask(
        task.id,
        (ev) => {
          if (ev.type === 'step') upsertStep(ev);
          else if (ev.type === 'deliverable') setDeliverables((d) => [...d, ev.deliverable]);
          else if (ev.type === 'approval') setApproval(ev.approval);
          else if (ev.type === 'status') {
            setStatus(ev.status);
            // 服务端 SSE 在任务终态后仍可能保持连接（心跳），此处主动收流以结束 running 态。
            if (isTerminalStatus(ev.status)) ac.abort();
          }
        },
        ac.signal,
      );
    } catch (err) {
      if ((err as Error).name !== 'AbortError') showToast((err as Error).message || '任务执行失败');
    } finally {
      setRunning(false);
      tasksQ.refetch();
      approvalsQ.refetch();
    }
  }

  async function onDecide(decision: 'approved' | 'rejected', comment: string) {
    if (!approval) return;
    try {
      await decideApproval(approval.id, decision, approval.version, comment);
      setApproval(null);
      setStatus(decision === 'approved' ? 'COMPLETED' : 'REJECTED');
      showToast(decision === 'approved' ? '已批准，任务继续执行' : '已驳回');
      if (activeTaskId) {
        const detail = await getTask(activeTaskId);
        if (detail.deliverables?.length) setDeliverables(detail.deliverables);
      }
      tasksQ.refetch();
      approvalsQ.refetch();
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
    setActiveTaskId(task.id);
    setStatus(task.status);
    try {
      const detail = await getTask(task.id);
      setDeliverables(detail.deliverables ?? []);
      setApproval(detail.pendingApproval ?? null);
      const stepEvents = detail.events.filter((e) => e.eventType === 'skill_invoked');
      setSteps(
        stepEvents.map((e) => ({
          key: e.skillRef ?? String(e.seqNo),
          skillRef: e.skillRef ?? '',
          title: String((e.payload as Record<string, unknown>)?.title ?? e.skillRef ?? ''),
          status: 'success' as const,
        })),
      );
    } catch {
      /* ignore */
    }
  }

  const pendingCount = (approvalsQ.data ?? []).length;

  return (
    <div className="flex-1 flex min-h-0">
      {/* 左栏：AI 员工 + 任务收件箱 */}
      <aside className="rail">
        <div className="rail-section">
          <div className="sec-head">
            <Pin size={12} /> 我的 AI 员工
          </div>
          <div className="flex flex-col">
            {employeesQ.isLoading ? <Spinner label="" /> : null}
            {employeesQ.isError ? (
              <div
                className="rounded-[10px] p-2.5 text-[12px] leading-relaxed"
                style={{ background: 'var(--danger-soft)', color: 'var(--danger)' }}
              >
                加载 AI 员工失败：{(employeesQ.error as Error)?.message ?? '网络错误'}
                <button className="ml-1 underline" onClick={() => void employeesQ.refetch()}>
                  重试
                </button>
              </div>
            ) : null}
            {employees.slice(0, 6).map((e, i) => {
              const active = selectedKey === e.employeeKey;
              return (
                <button
                  key={e.employeeKey}
                  onClick={() => setSelectedKey(e.employeeKey)}
                  className={cn('emp-item', active && 'active')}
                >
                  <div className={cn('avatar', `av-${i % 4}`)}>{e.name.slice(0, 1)}</div>
                  <div className="min-w-0 flex-1">
                    <div className="text-[13.5px] font-semibold truncate">{e.name}</div>
                    <div className="text-[11.5px] muted mono mt-0.5">v{e.version} · {e.status}</div>
                  </div>
                  <Pill tone={e.visibility === 'company' ? 'info' : e.visibility === 'department' ? 'accent' : 'muted'}>
                    {e.visibility === 'company' ? '公司' : e.visibility === 'department' ? '部门' : '个人'}
                  </Pill>
                </button>
              );
            })}
          </div>
        </div>
        <div className="rail-section grow">
          <div className="sec-head">
            <Inbox size={12} /> 后台任务收件箱
            {pendingCount ? (
              <span className="pill ml-auto" style={{ background: 'var(--danger)', color: '#fff', padding: '1px 7px' }}>
                {pendingCount} 待审批
              </span>
            ) : null}
          </div>
          <div className="flex-1 min-h-0 overflow-auto">
            {(tasksQ.data ?? []).length === 0 ? (
              <div className="text-[12px] muted px-1">暂无任务</div>
            ) : (
              (tasksQ.data ?? []).map((t) => (
                <button
                  key={t.id}
                  onClick={() => openTask(t)}
                  className={cn('task-item', activeTaskId === t.id && 'font-semibold')}
                  style={{ background: activeTaskId === t.id ? 'var(--accent-soft)' : undefined }}
                >
                  <div className="text-[13px] truncate">{t.employeeName}</div>
                  <div className="flex items-center justify-between mt-1">
                    <Pill tone={statusTone(t.status)}>{t.status}</Pill>
                    <span className="text-[11.5px] muted">{fmtDate(t.createdAt).slice(5, 16)}</span>
                  </div>
                </button>
              ))
            )}
          </div>
        </div>
      </aside>

      {/* 中栏：执行流 */}
      <main className="flex-1 flex flex-col min-w-0 min-h-0" style={{ background: 'var(--bg-panel)' }}>
        <div
          className="h-[60px] flex-shrink-0 px-5 border-b flex items-center justify-between gap-3"
          style={{ borderColor: 'var(--border)', background: 'var(--bg-rail)', backdropFilter: 'blur(12px)' }}
        >
          <div className="min-w-0">
            <div className="text-[15px] font-semibold flex items-center gap-2">
              {selected?.name ?? '选择 AI 员工'}
              {status ? <Pill tone={statusTone(status)}>{status}</Pill> : null}
            </div>
            <div className="text-[12px] muted truncate mt-0.5" style={{ maxWidth: 560 }}>
              {selected?.mission}
            </div>
          </div>
          <button
            className="text-[12px] muted inline-flex items-center gap-1 hover:text-[var(--accent)]"
            onClick={() => setRightOpen((v) => !v)}
          >
            {rightOpen ? '收起交付物 ›' : '‹ 展开交付物'}
          </button>
        </div>

        <div className="flex-1 overflow-auto px-6 py-5">
          <div className="mx-auto w-full" style={{ maxWidth: 860 }}>
            {steps.length === 0 && !running ? (
              <div className="flex flex-col items-center justify-center text-center py-16 gap-3">
                <BluejayMark size={60} withBadge={false} className="opacity-20" />
                <div className="text-[15px] font-semibold secondary">输入需求或拖入本地文件开始任务</div>
                <div className="text-[12.5px] muted">示例：请初审本月提交的 SF/DX 课题申报书</div>
              </div>
            ) : steps.length ? (
              <>
                <div className="text-[11.5px] font-bold uppercase tracking-wide muted ml-[34px] mb-3">
                  执行时间线
                </div>
                <div className="timeline">
                  {steps.map((s) => (
                    <StepCard key={s.key} step={s} />
                  ))}
                </div>
              </>
            ) : null}
            {approval ? <ApprovalCard approval={approval} onDecide={onDecide} busy={false} /> : null}
            {deliverables.length ? <ObserveBar onFeedback={onFeedback} disabled={running} /> : null}
            {running ? (
              <div className="mt-3 text-[12px] muted flex items-center gap-1.5">
                <Square size={10} /> 执行中…
              </div>
            ) : null}
          </div>
        </div>

        <div className="flex-shrink-0 px-5 pt-3 pb-4 border-t" style={{ borderColor: 'var(--border)', background: 'var(--bg-panel)' }}>
          <div className="mx-auto w-full" style={{ maxWidth: 860 }}>
            {files.length ? (
              <div className="flex flex-wrap gap-1.5 mb-2">
                {files.map((f, i) => (
                  <Pill key={`${f.path}-${i}`} tone="accent">
                    <Paperclip size={11} /> {f.name}
                    <button className="ml-1" onClick={() => setFiles((p) => p.filter((_, j) => j !== i))} aria-label="移除附件">×</button>
                  </Pill>
                ))}
              </div>
            ) : null}
            <div className="composer-box">
              <textarea
                className="w-full bg-transparent outline-none resize-none text-[14px] leading-relaxed"
                style={{ minHeight: 56 }}
                placeholder="描述任务目标，或从资源管理器拖入授权目录内的文件…"
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                aria-label="任务输入"
              />
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <input ref={fileInput} type="file" multiple className="hidden" onChange={onPickFiles} />
                  <Button className="btn-sm" onClick={() => fileInput.current?.click()}>
                    <Paperclip size={13} /> 附件
                  </Button>
                  <span className="text-[11.5px] muted">Enter 执行 · Shift+Enter 换行</span>
                </div>
                <Button variant="primary" disabled={running || !selected} onClick={runTask}>
                  <Play size={13} /> 执行
                </Button>
              </div>
            </div>
          </div>
        </div>
      </main>

      {/* 右栏：交付物 */}
      {rightOpen ? (
        <aside
          className="w-[360px] shrink-0 min-h-0 flex flex-col"
          style={{ borderLeft: '1px solid var(--border)', background: 'var(--bg-panel)' }}
        >
          <div className="h-[60px] flex-shrink-0 flex items-center justify-between px-4 border-b" style={{ borderColor: 'var(--border)' }}>
            <div className="text-[14px] font-semibold">交付物</div>
            <span className="pill" style={{ background: 'var(--bg-subtle)', color: 'var(--text-secondary)' }}>
              {deliverables.length}
            </span>
          </div>
          <div className="flex-1 min-h-0">
            <ArtifactPanel deliverables={deliverables} onExport={onExport} />
          </div>
        </aside>
      ) : null}

      {toast ? (
        <div
          className="fixed bottom-4 left-1/2 -translate-x-1/2 px-3.5 py-2 rounded-[10px] text-[12.5px] text-white anim-enter"
          style={{ background: 'var(--text-primary)', zIndex: 60, boxShadow: 'var(--shadow-md)' }}
        >
          {toast}
        </div>
      ) : null}
    </div>
  );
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
