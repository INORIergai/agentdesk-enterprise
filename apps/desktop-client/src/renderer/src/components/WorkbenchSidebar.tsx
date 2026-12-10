import type { TaskSummary } from '@agentdesk/shared-types';
import { ChevronDown, Plus, Settings2, Trash2 } from 'lucide-react';
import { cn, Pill, fmtDate } from './ui';
import type { WorkbenchState } from '../lib/workbench-store';
import { isTerminalStatus, statusLabel, statusTone } from '../lib/task-status';

/**
 * 工作台导航：左侧列出所有工作台（即不同黑板），当前工作台展开其会话历史。
 * 交互对齐 Claude：顶部「新建工作台」，每个工作台下「新会话」+ 历史会话。
 */
export function WorkbenchSidebar({
  state,
  activeSessionId,
  tasks,
  onSelectWorkbench,
  onNewWorkbench,
  onDeleteWorkbench,
  onNewSession,
  onSelectSession,
  onOpenConfig,
}: {
  state: WorkbenchState;
  activeSessionId: string | null;
  tasks: TaskSummary[];
  onSelectWorkbench: (id: string) => void;
  onNewWorkbench: () => void;
  onDeleteWorkbench: (id: string) => void;
  onNewSession: () => void;
  onSelectSession: (taskId: string) => void;
  onOpenConfig: () => void;
}) {
  const byId = new Map(tasks.map((t) => [t.id, t]));

  return (
    <aside className="wk-side" aria-label="工作台与会话">
      <div className="wk-side-head">
        <div>
          <div className="wk-side-kicker">WORKBENCHES</div>
          <h2 className="wk-side-title">工作台</h2>
        </div>
        <button type="button" className="icon-btn" onClick={onNewWorkbench} title="新建工作台" aria-label="新建工作台">
          <Plus size={16} />
        </button>
      </div>

      <div className="wk-wb-list">
        {state.workbenches.map((wb) => {
          const active = wb.id === state.activeWorkbenchId;
          const sessions = wb.sessionIds.map((id) => byId.get(id)).filter((t): t is TaskSummary => Boolean(t));
          const runningCount =
            wb.sessionIds.length -
            sessions.filter((t) => isTerminalStatus(t.status)).length;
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
                  <ChevronDown size={13} className={cn('wk-wb-chev', active && 'open')} />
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

              {active ? (
                <div className="wk-sessions">
                  <button type="button" className="wk-new-session" onClick={onNewSession}>
                    <Plus size={14} /> 新会话
                  </button>
                  {sessions.length === 0 ? (
                    <p className="wk-sessions-empty">
                      还没有会话。描述一个目标，本工作台会按它的员工与 agent.md 开始。
                    </p>
                  ) : (
                    <div role="list">
                      {sessions
                        .slice()
                        .reverse()
                        .map((t) => (
                          <button
                            key={t.id}
                            type="button"
                            role="listitem"
                            className={cn('wk-sess', activeSessionId === t.id && 'on')}
                            onClick={() => onSelectSession(t.id)}
                            aria-current={activeSessionId === t.id}
                          >
                            <span className="wk-sess-top">
                              <span className="wk-sess-name truncate">{t.employeeName}</span>
                              <Pill tone={statusTone(t.status)}>{statusLabel(t.status)}</Pill>
                            </span>
                            <span className="wk-sess-sub">
                              <span className="truncate">{t.id === activeSessionId ? '当前会话' : '会话'}</span>
                              <span className="wk-sess-time">{fmtDate(t.createdAt).slice(5, 16)}</span>
                            </span>
                          </button>
                        ))}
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