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
import { Button, EmptyState, Pill, Spinner, cn, fmtDate } from '../components/ui';
import { ApprovalCard, ArtifactPanel, ObserveBar, StepCard, type StepState } from '../components/workbench-parts';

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
      <aside className="w-[248px] shrink-0 flex flex-col min-h-0" style={{ borderRight: '1px solid var(--border)', background: 'var(--bg-surface)' }}>
        <div className="p-2.5 border-b" style={{ borderColor: 'var(--border)' }}>
          <div className="text-[11px] font-semibold muted mb-1.5 flex items-center gap-1">
            <Pin size={11} /> 我的 AI 员工
          </div>
          <div className="flex flex-col gap-1">
            {employeesQ.isLoading ? <Spinner label="" /> : null}
            {employees.slice(0, 6).map((e) => (
              <button
                key={e.employeeKey}
                onClick={() => setSelectedKey(e.employeeKey)}
                className={cn('text-left px-2 py-1.5 rounded-[8px]', selectedKey === e.employeeKey && 'font-semibold')}
                style={{ background: selectedKey === e.employeeKey ? 'var(--accent-soft)' : 'transparent' }}
              >
                <div className="text-[12px] flex items-center justify-between">
                  <span className="truncate">{e.name}</span>
                  <Pill tone={e.visibility === 'company' ? 'info' : e.visibility === 'department' ? 'accent' : 'muted'}>
                    {e.visibility === 'company' ? '公司' : e.visibility === 'department' ? '部门' : '个人'}
                  </Pill>
                </div>
                <div className="text-[10.5px] muted mono">v{e.version} · {e.status}</div>
              </button>
            ))}
          </div>
        </div>
        <div className="p-2.5 flex-1 min-h-0 overflow-auto">
          <div className="text-[11px] font-semibold muted mb-1.5 flex items-center gap-1">
            <Inbox size={11} /> 后台任务收件箱
            {pendingCount ? <Pill tone="danger">{pendingCount} 待审批</Pill> : null}
          </div>
          {(tasksQ.data ?? []).length === 0 ? (
            <div className="text-[11px] muted px-1">暂无任务</div>
          ) : (
            (tasksQ.data ?? []).map((t) => (
              <button
                key={t.id}
                onClick={() => openTask(t)}
                className={cn('w-full text-left px-2 py-1.5 rounded-[8px] mb-1', activeTaskId === t.id && 'font-semibold')}
                style={{ background: activeTaskId === t.id ? 'var(--bg-muted)' : 'transparent' }}
              >
                <div className="text-[12px] truncate">{t.employeeName}</div>
                <div className="flex items-center justify-between mt-0.5">
                  <Pill tone={statusTone(t.status)}>{t.status}</Pill>
                  <span className="text-[10px] muted">{fmtDate(t.createdAt).slice(5, 16)}</span>
                </div>
              </button>
            ))
          )}
        </div>
      </aside>

      {/* 中栏：执行流 */}
      <main className="flex-1 flex flex-col min-w-0 min-h-0">
        <div className="px-4 py-2.5 border-b flex items-center justify-between" style={{ borderColor: 'var(--border)', background: 'var(--bg-surface)' }}>
          <div>
            <div className="text-[13px] font-semibold">{selected?.name ?? '选择 AI 员工'}</div>
            <div className="text-[11px] muted">{selected?.mission}</div>
          </div>
          <div className="flex items-center gap-2">
            {status ? <Pill tone={statusTone(status)}>{status}</Pill> : null}
            <button className="text-[11px] muted underline" onClick={() => setRightOpen((v) => !v)}>
              {rightOpen ? '收起交付物' : '展开交付物'}
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-auto p-4 flex flex-col gap-2">
          {steps.length === 0 && !running ? (
            <EmptyState title="输入需求或拖入本地文件开始任务" hint="示例：请初审本月提交的 SF/DX 课题申报书" />
          ) : null}
          {steps.map((s) => (
            <StepCard key={s.key} step={s} />
          ))}
          {approval ? <ApprovalCard approval={approval} onDecide={onDecide} busy={false} /> : null}
          {deliverables.length ? <ObserveBar onFeedback={onFeedback} disabled={running} /> : null}
          {running ? <div className="text-[11px] muted flex items-center gap-1"><Square size={10} /> 执行中…</div> : null}
        </div>

        <div className="p-3 border-t" style={{ borderColor: 'var(--border)', background: 'var(--bg-surface)' }}>
          {files.length ? (
            <div className="flex flex-wrap gap-1 mb-2">
              {files.map((f, i) => (
                <Pill key={`${f.path}-${i}`} tone="accent">
                  <Paperclip size={10} /> {f.name}
                  <button className="ml-1" onClick={() => setFiles((p) => p.filter((_, j) => j !== i))} aria-label="移除附件">×</button>
                </Pill>
              ))}
            </div>
          ) : null}
          <div className="flex items-end gap-2">
            <textarea
              className="input flex-1 h-16 resize-none"
              placeholder="描述任务目标，或从资源管理器拖入授权目录内的文件…"
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              aria-label="任务输入"
            />
            <input ref={fileInput} type="file" multiple className="hidden" onChange={onPickFiles} />
            <div className="flex flex-col gap-1">
              <Button onClick={() => fileInput.current?.click()}>
                <Paperclip size={13} /> 附件
              </Button>
              <Button variant="primary" disabled={running || !selected} onClick={runTask}>
                <Play size={13} /> 执行
              </Button>
            </div>
          </div>
        </div>
      </main>

      {/* 右栏：交付物 */}
      {rightOpen ? (
        <aside className="w-[380px] shrink-0 min-h-0" style={{ borderLeft: '1px solid var(--border)', background: 'var(--bg-surface)' }}>
          <ArtifactPanel deliverables={deliverables} onExport={onExport} />
        </aside>
      ) : null}

      {toast ? (
        <div className="fixed bottom-4 left-1/2 -translate-x-1/2 px-3 py-1.5 rounded-[8px] text-[12px] text-white" style={{ background: 'var(--text-primary)', zIndex: 60 }}>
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
