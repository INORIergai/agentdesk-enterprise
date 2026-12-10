import { useEffect, useMemo, useState } from 'react';
import type { TaskSummary } from '@agentdesk/shared-types';
import {
  Check,
  ChevronDown,
  PanelLeftClose,
  Pencil,
  Pin,
  PinOff,
  Plus,
  Search,
  Settings2,
  Trash2,
  X,
} from 'lucide-react';
import { cn, Pill, fmtDate } from './ui';
import type { SessionMeta, Workbench, WorkbenchState } from '../lib/workbench-store';
import { sessionTitle } from '../lib/workbench-store';
import { isActiveStatus, statusLabel, statusTone } from '../lib/task-status';

const COLLAPSE_KEY = ['bluejay', 'workbench.collapsed', 'v1'].join('.');

function loadCollapsed(): string[] {
  try {
    const raw = JSON.parse(window.localStorage.getItem(COLLAPSE_KEY) ?? '[]') as unknown;
    return Array.isArray(raw) ? raw.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

/**
 * 工作台导航：左侧按项目分栏收纳会话，当前项目展开、其余可单独展开/收起；
 * 整个左侧栏也能一键收纳。支持会话搜索、重命名、置顶与从工作台移除。
 */
export function WorkbenchSidebar({
  state,
  activeSessionId,
  tasks,
  width,
  brand,
  brandSub,
  onSelectWorkbench,
  onNewWorkbench,
  onDeleteWorkbench,
  onNewSession,
  onSelectSession,
  onOpenConfig,
  onRenameSession,
  onTogglePinSession,
  onDeleteSession,
  onCollapse,
}: {
  state: WorkbenchState;
  activeSessionId: string | null;
  tasks: TaskSummary[];
  /** 可拖拽宽度（由页面持有并持久化） */
  width?: number;
  brand?: string;
  brandSub?: string;
  /** 收纳整个左侧工作台 */
  onCollapse?: () => void;
  onSelectWorkbench: (id: string) => void;
  onNewWorkbench: () => void;
  onDeleteWorkbench: (id: string) => void;
  onNewSession: () => void;
  onSelectSession: (taskId: string) => void;
  onOpenConfig: () => void;
  onRenameSession: (taskId: string, name: string) => void;
  onTogglePinSession: (taskId: string) => void;
  onDeleteSession: (taskId: string) => void;
}) {
  const byId = useMemo(() => new Map(tasks.map((t) => [t.id, t])), [tasks]);
  const [query, setQuery] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editValue, setEditValue] = useState('');
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set(loadCollapsed()));
  /** 非当前项目的临时展开；不写入持久化，避免下次启动铺满会话列表 */
  const [peeked, setPeeked] = useState<Set<string>>(new Set());

  function toggleGroup(id: string, active: boolean) {
    if (active) {
      setCollapsed((prev) => {
        const next = new Set(prev);
        if (next.has(id)) next.delete(id);
        else next.add(id);
        try {
          window.localStorage.setItem(COLLAPSE_KEY, JSON.stringify([...next]));
        } catch {
          /* 存储不可用时静默降级 */
        }
        return next;
      });
      return;
    }
    setPeeked((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  // 「最近」：跨项目按创建时间倒序，和常规 Agent 客户端一样先给最近对话的入口。
  const recent = useMemo(() => {
    const rows: Array<{ task: TaskSummary; wb: Workbench }> = [];
    for (const wb of state.workbenches) {
      for (const id of wb.sessionIds) {
        const task = byId.get(id);
        if (!task || state.sessionMeta?.[id]?.hiddenAt) continue;
        rows.push({ task, wb });
      }
    }
    rows.sort((a, b) => b.task.createdAt.localeCompare(a.task.createdAt));
    return rows.slice(0, 6);
  }, [state, byId]);

  useEffect(() => {
    setEditingId(null);
    setQuery('');
  }, [state.activeWorkbenchId]);

  function beginRename(t: TaskSummary, meta: SessionMeta | undefined) {
    setEditingId(t.id);
    setEditValue(sessionTitle(meta, t.employeeName));
  }

  function commitRename() {
    if (!editingId) return;
    onRenameSession(editingId, editValue);
    setEditingId(null);
  }

  const keyword = query.trim().toLowerCase();

  return (
    <aside
      className="wk-side"
      aria-label="工作台与会话"
      style={width ? { width, flexBasis: width } : undefined}
    >
      {brand ? (
        <div className="wk-brand">
          <span className="wk-brand-mark" aria-hidden>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none">
              <path d="M4 15c2.2-6.8 5.1-10 9.2-9.4 4 .6 6.2 3.8 6.8 8.4-2.4-2.2-4.5-3.1-6.5-2.7 2.9.9 4.6 2.5 5.4 4.9-4.4-1.6-8.6-1.9-12.4-.7" stroke="url(#bjg)" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
              <defs>
                <linearGradient id="bjg" x1="4" y1="6" x2="21" y2="18" gradientUnits="userSpaceOnUse">
                  <stop stopColor="#2f6bfa" />
                  <stop offset=".55" stopColor="#38bdf8" />
                  <stop offset="1" stopColor="#7c83ff" />
                </linearGradient>
              </defs>
            </svg>
          </span>
          <div className="min-w-0">
            <div className="wk-brand-name">{brand}</div>
            {brandSub ? <div className="wk-brand-sub truncate">{brandSub}</div> : null}
          </div>
          {onCollapse ? (
            <button
              type="button"
              className="icon-btn sm wk-brand-collapse"
              onClick={onCollapse}
              title="收纳左侧工作台"
              aria-label="收纳左侧工作台"
            >
              <PanelLeftClose size={14} />
            </button>
          ) : null}
        </div>
      ) : null}

      <button type="button" className="wk-newtask" onClick={onNewSession}>
        <Plus size={15} /> 新建任务
      </button>

      {recent.length ? (
        <div className="wk-recent">
          <div className="wk-recent-t">最近</div>
          {recent.map(({ task, wb }) => {
            const title = sessionTitle(state.sessionMeta?.[task.id], task.employeeName);
            return (
              <button
                key={task.id}
                type="button"
                className={cn('wk-recent-item', activeSessionId === task.id && 'on')}
                onClick={() => {
                  onSelectWorkbench(wb.id);
                  onSelectSession(task.id);
                }}
                title={`${title} · ${wb.name}`}
              >
                <span className="wk-recent-name truncate">{title}</span>
                {isActiveStatus(task.status) ? <span className="live-dot" /> : null}
                <span className="wk-recent-time">{fmtDate(task.createdAt).slice(5, 10)}</span>
              </button>
            );
          })}
        </div>
      ) : null}

      <div className="wk-side-head">
        <div>
          <div className="wk-side-kicker">PROJECTS</div>
          <h2 className="wk-side-title">工作台</h2>
        </div>
        <button type="button" className="icon-btn" onClick={onNewWorkbench} title="新建工作台" aria-label="新建工作台">
          <Plus size={16} />
        </button>
      </div>

      <div className="wk-wb-list">
        {state.workbenches.map((wb) => {
          const active = wb.id === state.activeWorkbenchId;
          const open = active ? !collapsed.has(wb.id) : peeked.has(wb.id);
          const sessions = wb.sessionIds.map((id) => byId.get(id)).filter((t): t is TaskSummary => Boolean(t));
          const runningCount = sessions.filter((t) => isActiveStatus(t.status)).length;
          const visible = sessions.filter((t) => {
            if (!keyword) return true;
            const meta = state.sessionMeta?.[t.id];
            return (
              sessionTitle(meta, t.employeeName).toLowerCase().includes(keyword) ||
              t.employeeName.toLowerCase().includes(keyword) ||
              t.id.toLowerCase().includes(keyword)
            );
          });
          visible.sort((a, b) => {
            const pa = state.sessionMeta?.[a.id]?.pinnedAt;
            const pb = state.sessionMeta?.[b.id]?.pinnedAt;
            if (Boolean(pa) !== Boolean(pb)) return pa ? -1 : 1;
            if (pa && pb) return pb.localeCompare(pa);
            return b.createdAt.localeCompare(a.createdAt);
          });
          return (
            <div key={wb.id} className={cn('wk-wb', active && 'active')}>
              <div className="wk-wb-row">
                <button
                  type="button"
                  className="wk-wb-main"
                  onClick={() => onSelectWorkbench(wb.id)}
                  aria-current={active}
                  title={wb.name}
                >
                  <span className="wk-wb-emoji" aria-hidden>
                    {wb.emoji}
                  </span>
                  <span className="wk-wb-name truncate">{wb.name}</span>
                  {wb.sessionIds.length ? <span className="wk-wb-cnt">{wb.sessionIds.length}</span> : null}
                </button>
                <button
                  type="button"
                  className={cn('wk-wb-chev-btn', open && 'open')}
                  onClick={() => toggleGroup(wb.id, active)}
                  aria-expanded={open}
                  aria-label={`${open ? '收起' : '展开'}工作台 ${wb.name}`}
                  title={open ? '收起' : '展开'}
                >
                  <ChevronDown size={13} className={cn('wk-wb-chev', open && 'open')} />
                </button>
                {active ? (
                  <button
                    type="button"
                    className="icon-btn sm"
                    onClick={onOpenConfig}
                    title="工作台设定（员工 / Skills / agent.md）"
                    aria-label="工作台设定"
                  >
                    <Settings2 size={14} />
                  </button>
                ) : null}
                <button
                  type="button"
                  className="icon-btn sm danger-hover"
                  onClick={() => onDeleteWorkbench(wb.id)}
                  title="删除工作台"
                  aria-label={`删除工作台 ${wb.name}`}
                >
                  <Trash2 size={14} />
                </button>
              </div>

              {open ? (
                <div className="wk-sessions">
                  {sessions.length > 0 ? (
                    <label className="wk-sess-search">
                      <Search size={12} aria-hidden />
                      <input
                        value={query}
                        onChange={(e) => setQuery(e.target.value)}
                        placeholder="搜索会话"
                        aria-label="搜索本工作台会话"
                      />
                      {query ? (
                        <button
                          type="button"
                          className="wk-sess-search-clear"
                          onClick={() => setQuery('')}
                          aria-label="清空搜索"
                        >
                          <X size={11} />
                        </button>
                      ) : null}
                    </label>
                  ) : null}

                  {sessions.length === 0 ? (
                    <p className="wk-sessions-empty">
                      还没有会话。描述一个目标，本工作台会按它的员工与 agent.md 开始。
                    </p>
                  ) : visible.length === 0 ? (
                    <p className="wk-sessions-empty">没有匹配「{query.trim()}」的会话。</p>
                  ) : (
                    <div role="list">
                      {visible.map((t) => {
                        const meta = state.sessionMeta?.[t.id];
                        const pinned = Boolean(meta?.pinnedAt);
                        const title = sessionTitle(meta, t.employeeName);
                        const editing = editingId === t.id;
                        return (
                          <div
                            key={t.id}
                            role="listitem"
                            className={cn('wk-sess-wrap', activeSessionId === t.id && 'on', pinned && 'pinned')}
                          >
                            {editing ? (
                              <form
                                className="wk-sess-edit"
                                onSubmit={(e) => {
                                  e.preventDefault();
                                  commitRename();
                                }}
                              >
                                <input
                                  autoFocus
                                  value={editValue}
                                  onChange={(e) => setEditValue(e.target.value)}
                                  onKeyDown={(e) => {
                                    if (e.key === 'Escape') {
                                      e.preventDefault();
                                      setEditingId(null);
                                    }
                                  }}
                                  onBlur={commitRename}
                                  maxLength={80}
                                  aria-label="会话名称"
                                />
                                <button type="submit" className="icon-btn sm" aria-label="保存名称">
                                  <Check size={13} />
                                </button>
                              </form>
                            ) : (
                              <>
                                <button
                                  type="button"
                                  className={cn('wk-sess', activeSessionId === t.id && 'on')}
                                  onClick={() => {
                                    if (!active) onSelectWorkbench(wb.id);
                                    onSelectSession(t.id);
                                  }}
                                  aria-current={activeSessionId === t.id}
                                >
                                  <span className="wk-sess-top">
                                    <span className="wk-sess-name truncate">
                                      {pinned ? <Pin size={10} className="wk-sess-pin" aria-hidden /> : null}
                                      {title}
                                    </span>
                                    <Pill tone={statusTone(t.status)}>{statusLabel(t.status)}</Pill>
                                  </span>
                                  <span className="wk-sess-sub">
                                    <span className="truncate">
                                      {t.id === activeSessionId ? '当前会话' : t.employeeName}
                                    </span>
                                    <span className="wk-sess-time">{fmtDate(t.createdAt).slice(5, 16)}</span>
                                  </span>
                                </button>
                                <div className="wk-sess-actions">
                                  <button
                                    type="button"
                                    className="wk-sess-act"
                                    onClick={() => onTogglePinSession(t.id)}
                                    title={pinned ? '取消置顶' : '置顶会话'}
                                    aria-label={pinned ? `取消置顶 ${title}` : `置顶 ${title}`}
                                  >
                                    {pinned ? <PinOff size={12} /> : <Pin size={12} />}
                                  </button>
                                  <button
                                    type="button"
                                    className="wk-sess-act"
                                    onClick={() => beginRename(t, meta)}
                                    title="重命名会话"
                                    aria-label={`重命名 ${title}`}
                                  >
                                    <Pencil size={12} />
                                  </button>
                                  <button
                                    type="button"
                                    className="wk-sess-act danger-hover"
                                    onClick={() => onDeleteSession(t.id)}
                                    title="从工作台移除（任务记录保留）"
                                    aria-label={`移除会话 ${title}`}
                                  >
                                    <Trash2 size={12} />
                                  </button>
                                </div>
                              </>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                  {runningCount > 0 ? (
                    <p className="wk-sessions-live">
                      <span className="live-dot" /> {runningCount} 个会话在后台运行
                    </p>
                  ) : null}
                </div>
              ) : null}
            </div>
          );
        })}
      </div>

      <div className="wk-side-foot">
        <span className="wk-side-footline">Ctrl/⌘ K 快速切换</span>
      </div>
    </aside>
  );
}
