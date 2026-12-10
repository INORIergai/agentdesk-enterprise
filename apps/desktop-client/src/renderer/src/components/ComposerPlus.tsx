import { useEffect, useMemo, useRef, useState } from 'react';
import type { LucideIcon } from 'lucide-react';
import type { AiEmployeeSummary, McpToolRecord, PluginSummary, SkillSummary } from '@agentdesk/shared-types';
import {
  Blocks,
  Bot,
  Check,
  ChevronLeft,
  ChevronRight,
  FilePlus2,
  FileText,
  Folder,
  FolderOpen,
  ListChecks,
  Plug,
  Plus,
  Search,
  Settings2,
  Sparkles,
  Target,
} from 'lucide-react';
import { cn } from './ui';
import type { LocalSkill } from '../lib/skill-store';

export interface SpaceEntry {
  name: string;
  path: string;
  isDir: boolean;
  size: number;
}

type SectionKey = 'files' | 'space' | 'employees' | 'skills' | 'plugins' | 'connectors' | 'goal' | 'plan';

const GOAL_PRESETS = [
  '交付目标：一页结论摘要，先给结论，再列 3 条以内的关键依据。',
  '交付目标：完整报告，逐项标注依据与需人工复核的地方。',
  '交付目标：只检查材料完整性，不改写正文内容。',
];

/**
 * 输入框「+」菜单（参考 MiniMax Code 的形态）：
 * 一级项固定在左列，二级内容向右展开；文件 / 资料空间 / 技能 / 插件 / 目标 / 计划都在对话内完成，
 * 不需要先离开对话去设定页。
 */
export function ComposerPlus({
  open,
  onClose,
  employees,
  skills,
  connectors,
  plugins,
  customSkills,
  employeeKey,
  skillKeys,
  pluginKeys,
  customSkillKeys,
  onPickEmployee,
  onToggleSkill,
  onTogglePlugin,
  onToggleCustomSkill,
  onAddFiles,
  folders,
  onListFiles,
  onAddSpaceFile,
  onInsertGoal,
  onOpenPlan,
  onSetAskMode,
  onCreateSkill,
  onManageSkills,
}: {
  open: boolean;
  onClose: () => void;
  employees: AiEmployeeSummary[];
  skills: SkillSummary[];
  connectors: McpToolRecord[];
  plugins: PluginSummary[];
  customSkills: LocalSkill[];
  employeeKey?: string;
  skillKeys: string[];
  pluginKeys: string[];
  customSkillKeys: string[];
  onPickEmployee: (key: string) => void;
  onToggleSkill: (key: string) => void;
  onTogglePlugin: (key: string) => void;
  onToggleCustomSkill: (key: string) => void;
  onAddFiles: () => void;
  folders: string[];
  onListFiles: (folder: string) => Promise<SpaceEntry[]>;
  onAddSpaceFile: (entry: SpaceEntry) => void | Promise<void>;
  onInsertGoal: (text: string) => void;
  onOpenPlan: () => void;
  onSetAskMode: () => void;
  onCreateSkill: () => void;
  onManageSkills: () => void;
}) {
  const [query, setQuery] = useState('');
  const [active, setActive] = useState<SectionKey>('employees');
  const [spaceFolder, setSpaceFolder] = useState<string | null>(null);
  const [spaceEntries, setSpaceEntries] = useState<SpaceEntry[]>([]);
  const [spaceBusy, setSpaceBusy] = useState(false);
  const [spaceError, setSpaceError] = useState('');
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) {
      setQuery('');
      setSpaceFolder(null);
      setSpaceEntries([]);
      setSpaceError('');
      return;
    }
    const t = window.setTimeout(() => inputRef.current?.focus(), 40);
    return () => window.clearTimeout(t);
  }, [open]);

  useEffect(() => {
    if (!open || active !== 'space' || !spaceFolder) return;
    let alive = true;
    setSpaceBusy(true);
    setSpaceError('');
    onListFiles(spaceFolder)
      .then((list) => {
        if (alive) setSpaceEntries(list);
      })
      .catch((err: Error) => {
        if (!alive) return;
        // IPC 错误带 "Error invoking remote method ..." 前缀，展示时只保留业务信息。
        const message = err.message?.replace(/^Error invoking remote method '[^']+': Error:\s*/, '');
        setSpaceError(message || '读取目录失败');
      })
      .finally(() => {
        if (alive) setSpaceBusy(false);
      });
    return () => {
      alive = false;
    };
  }, [open, active, spaceFolder, onListFiles]);

  const keyword = query.trim().toLowerCase();
  const hit = (...fields: Array<string | undefined>) =>
    !keyword || fields.some((f) => (f ?? '').toLowerCase().includes(keyword));

  const employeeHits = useMemo(
    () => employees.filter((e) => hit(e.name, e.mission, e.employeeKey, e.departmentName)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [employees, keyword],
  );
  const skillHits = useMemo(
    () => skills.filter((s) => hit(s.name, s.skillKey, s.riskLevel)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [skills, keyword],
  );
  const customHits = useMemo(
    () => customSkills.filter((s) => hit(s.name, s.description)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [customSkills, keyword],
  );
  const pluginHits = useMemo(
    () => plugins.filter((p) => hit(p.name, p.pluginKey, p.category, p.description)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [plugins, keyword],
  );
  const connectorHits = useMemo(
    () => connectors.filter((c) => hit(c.name, c.toolKey, c.transportType)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [connectors, keyword],
  );

  if (!open) return null;

  const row = (key: SectionKey, label: string, Icon: LucideIcon, hint?: string) => (
    <button
      key={key}
      type="button"
      className={cn('plus-row', active === key && !keyword && 'on')}
      onClick={() => {
        if (key === 'files') {
          onAddFiles();
          onClose();
          return;
        }
        if (key === 'space') {
          setSpaceFolder(null);
          setSpaceEntries([]);
        }
        setActive(key);
        setQuery('');
      }}
    >
      <Icon size={15} className="plus-row-ic" />
      <span className="plus-row-label">{label}</span>
      {hint ? <span className="plus-row-hint">{hint}</span> : null}
      <ChevronRight size={13} className="plus-row-chev" />
    </button>
  );

  const sectionHead = (title: string, count?: number) => (
    <div className="plus-sub-head">
      <span>{title}</span>
      {typeof count === 'number' ? <em>{count}</em> : null}
    </div>
  );

  const skillRow = (s: SkillSummary) => {
    const on = skillKeys.includes(s.skillKey);
    return (
      <button key={s.skillKey} type="button" className={cn('plus-item', on && 'on')} onClick={() => onToggleSkill(s.skillKey)}>
        <span className={cn('plus-check', on && 'on')}>{on ? <Check size={11} /> : null}</span>
        <span className="plus-item-main">
          <span className="plus-item-name">{s.name}</span>
          <span className="plus-item-sub mono">
            {s.skillKey} · {s.riskLevel === 'high' ? '高风险' : s.riskLevel === 'medium' ? '中风险' : '低风险'}
          </span>
        </span>
      </button>
    );
  };

  const customRow = (s: LocalSkill) => {
    const on = customSkillKeys.includes(s.key);
    return (
      <button key={s.key} type="button" className={cn('plus-item', on && 'on')} onClick={() => onToggleCustomSkill(s.key)}>
        <span className={cn('plus-check', on && 'on')}>{on ? <Check size={11} /> : null}</span>
        <span className="plus-item-main">
          <span className="plus-item-name">
            {s.name}
            <span className="plus-tag">自建</span>
          </span>
          <span className="plus-item-sub">{s.description || '本地技能，仅本机可用'}</span>
        </span>
      </button>
    );
  };

  const pluginRow = (p: PluginSummary) => {
    const on = pluginKeys.includes(p.pluginKey);
    return (
      <button key={p.pluginKey} type="button" className={cn('plus-item', on && 'on')} onClick={() => onTogglePlugin(p.pluginKey)}>
        <span className={cn('plus-check', on && 'on')}>{on ? <Check size={11} /> : null}</span>
        <span className="plus-item-main">
          <span className="plus-item-name">
            {p.name}
            <span className="plus-tag">{p.category}</span>
          </span>
          <span className="plus-item-sub">
            {p.skillKeys.length} 项技能 · {p.connectorKeys.length} 个连接器
          </span>
        </span>
      </button>
    );
  };

  return (
    <>
      <button type="button" className="plus-backdrop" aria-label="关闭选择器" onClick={onClose} />
      <div className="plus-pop plus-menu" role="dialog" aria-label="添加文件、技能、插件与目标">
        <label className="plus-search">
          <Search size={14} aria-hidden />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.preventDefault();
                onClose();
              }
            }}
            placeholder="搜索员工、技能、插件、连接器"
            aria-label="搜索员工、技能、插件、连接器"
          />
        </label>

        <div className="plus-menu-body">
          <div className="plus-menu-col">
            {row('files', '添加文件或图片', FilePlus2)}
            {row('space', '从资料空间添加文件', FolderOpen, folders.length ? `${folders.length}` : undefined)}
            <div className="plus-menu-sep" />
            {row('employees', 'AI 员工', Bot)}
            {row('skills', '技能', Sparkles, `${skills.length + customSkills.length}`)}
            {row('plugins', '插件', Blocks, plugins.length ? `${plugins.length}` : undefined)}
            {row('connectors', '连接器', Plug)}
            <div className="plus-menu-sep" />
            {row('goal', '目标', Target)}
            {row('plan', '计划', ListChecks)}
          </div>

          <div className="plus-menu-sub">
            {keyword ? (
              <>
                {sectionHead('搜索结果')}
                {employeeHits.length ? (
                  <>
                    <div className="plus-sub-kicker">AI 员工</div>
                    {employeeHits.map((e) => {
                      const on = e.employeeKey === employeeKey;
                      return (
                        <button
                          key={e.employeeKey}
                          type="button"
                          className={cn('plus-item', on && 'on')}
                          onClick={() => {
                            onPickEmployee(e.employeeKey);
                            onClose();
                          }}
                        >
                          <span className="plus-avatar">{e.name.slice(0, 1)}</span>
                          <span className="plus-item-main">
                            <span className="plus-item-name">{e.name}</span>
                            <span className="plus-item-sub">{e.mission || e.departmentName}</span>
                          </span>
                        </button>
                      );
                    })}
                  </>
                ) : null}
                {skillHits.length ? (
                  <>
                    <div className="plus-sub-kicker">技能</div>
                    {skillHits.map(skillRow)}
                  </>
                ) : null}
                {customHits.length ? (
                  <>
                    <div className="plus-sub-kicker">自建技能</div>
                    {customHits.map(customRow)}
                  </>
                ) : null}
                {pluginHits.length ? (
                  <>
                    <div className="plus-sub-kicker">插件</div>
                    {pluginHits.map(pluginRow)}
                  </>
                ) : null}
                {connectorHits.length ? (
                  <>
                    <div className="plus-sub-kicker">连接器</div>
                    {connectorHits.map((c) => (
                      <div key={c.toolKey} className="plus-item is-static" title="连接器由企业统一配置，只读">
                        <span className="plus-plug">
                          <Plug size={11} />
                        </span>
                        <span className="plus-item-main">
                          <span className="plus-item-name">
                            {c.name}
                            {c.mock ? <span className="plus-mock">模拟</span> : null}
                            <span className="plus-ro">只读</span>
                          </span>
                          <span className="plus-item-sub mono">{c.toolKey}</span>
                        </span>
                      </div>
                    ))}
                  </>
                ) : null}
                {!employeeHits.length && !skillHits.length && !customHits.length && !pluginHits.length && !connectorHits.length ? (
                  <p className="plus-empty">没有匹配「{query.trim()}」的内容</p>
                ) : null}
              </>
            ) : active === 'space' ? (
              <>
                {spaceFolder ? (
                  <>
                    <button type="button" className="plus-sub-back" onClick={() => { setSpaceFolder(null); setSpaceEntries([]); }}>
                      <ChevronLeft size={12} /> 全部资料空间
                    </button>
                    {sectionHead(spaceFolder.split(/[\\/]/).filter(Boolean).at(-1) ?? spaceFolder)}
                    {spaceBusy ? <p className="plus-empty">读取中…</p> : null}
                    {spaceError ? <p className="plus-empty">{spaceError}</p> : null}
                    {!spaceBusy && !spaceError && spaceEntries.length === 0 ? (
                      <p className="plus-empty">该目录为空</p>
                    ) : null}
                    {spaceEntries.map((entry) => (
                      <button
                        key={entry.path}
                        type="button"
                        className="plus-item"
                        onClick={() => {
                          if (entry.isDir) {
                            setSpaceFolder(entry.path);
                            return;
                          }
                          void onAddSpaceFile(entry);
                          onClose();
                        }}
                      >
                        <span className="plus-plug">{entry.isDir ? <Folder size={11} /> : <FileText size={11} />}</span>
                        <span className="plus-item-main">
                          <span className="plus-item-name truncate">{entry.name}</span>
                          <span className="plus-item-sub">{entry.isDir ? '文件夹' : `${Math.max(1, Math.round(entry.size / 1024))} KB`}</span>
                        </span>
                      </button>
                    ))}
                  </>
                ) : (
                  <>
                    {sectionHead('资料空间（已授权目录）', folders.length)}
                    {folders.length === 0 ? (
                      <p className="plus-empty">还没有授权目录。先在工作目录处选择一个文件夹。</p>
                    ) : (
                      folders.map((f) => (
                        <button key={f} type="button" className="plus-item" onClick={() => setSpaceFolder(f)}>
                          <span className="plus-plug">
                            <Folder size={11} />
                          </span>
                          <span className="plus-item-main">
                            <span className="plus-item-name truncate">{f.split(/[\\/]/).filter(Boolean).at(-1) ?? f}</span>
                            <span className="plus-item-sub mono truncate">{f}</span>
                          </span>
                          <ChevronRight size={12} />
                        </button>
                      ))
                    )}
                  </>
                )}
              </>
            ) : active === 'employees' ? (
              <>
                {sectionHead('AI 员工', employeeHits.length)}
                {employeeHits.length === 0 ? <p className="plus-empty">没有匹配的 AI 员工</p> : null}
                {employeeHits.map((e) => {
                  const on = e.employeeKey === employeeKey;
                  return (
                    <button
                      key={e.employeeKey}
                      type="button"
                      className={cn('plus-item', on && 'on')}
                      onClick={() => {
                        onPickEmployee(e.employeeKey);
                        onClose();
                      }}
                    >
                      <span className="plus-avatar">{e.name.slice(0, 1)}</span>
                      <span className="plus-item-main">
                        <span className="plus-item-name">
                          {e.name}
                          {on ? (
                            <span className="plus-on">
                              <Check size={10} /> 当前
                            </span>
                          ) : null}
                        </span>
                        <span className="plus-item-sub">{e.mission || e.departmentName}</span>
                      </span>
                    </button>
                  );
                })}
              </>
            ) : active === 'skills' ? (
              <>
                {sectionHead('市场技能', skills.length)}
                {skills.map(skillRow)}
                <div className="plus-sub-kicker">自建技能</div>
                {customSkills.length ? customSkills.map(customRow) : <p className="plus-empty">还没有自建技能，可以从下面新建。</p>}
                <div className="plus-sub-actions">
                  <button type="button" className="plus-sub-action" onClick={onCreateSkill}>
                    <Plus size={12} /> 新建技能
                  </button>
                  <button type="button" className="plus-sub-action" onClick={onManageSkills}>
                    <Settings2 size={12} /> 管理技能
                  </button>
                </div>
              </>
            ) : active === 'plugins' ? (
              <>
                {sectionHead('插件（管理员已对全员开放）', plugins.length)}
                {plugins.length === 0 ? (
                  <p className="plus-empty">管理员尚未对全员开放插件。</p>
                ) : (
                  plugins.map(pluginRow)
                )}
                <p className="plus-foot-note">加载插件会同时启用其中的技能与连接器；关闭后只移除该插件引入的项。</p>
              </>
            ) : active === 'connectors' ? (
              <>
                {sectionHead('连接器', connectors.length)}
                {connectors.map((c) => (
                  <div key={c.toolKey} className="plus-item is-static" title="连接器由企业统一配置，只读">
                    <span className="plus-plug">
                      <Plug size={11} />
                    </span>
                    <span className="plus-item-main">
                      <span className="plus-item-name">
                        {c.name}
                        {c.mock ? <span className="plus-mock">模拟</span> : null}
                        <span className="plus-ro">只读</span>
                      </span>
                      <span className="plus-item-sub mono">
                        {c.toolKey} · {c.transportType === 'cloud_http' ? '云端 HTTP' : '本地 stdio'}
                      </span>
                    </span>
                  </div>
                ))}
              </>
            ) : active === 'goal' ? (
              <>
                {sectionHead('目标')}
                {GOAL_PRESETS.map((g) => (
                  <button
                    key={g}
                    type="button"
                    className="plus-item"
                    onClick={() => {
                      onInsertGoal(g);
                      onClose();
                    }}
                  >
                    <span className="plus-plug">
                      <Target size={11} />
                    </span>
                    <span className="plus-item-main">
                      <span className="plus-item-name">追加到输入框</span>
                      <span className="plus-item-sub">{g}</span>
                    </span>
                  </button>
                ))}
              </>
            ) : (
              <>
                {sectionHead('计划')}
                <button
                  type="button"
                  className="plus-item"
                  onClick={() => {
                    onOpenPlan();
                    onClose();
                  }}
                >
                  <span className="plus-plug">
                    <ListChecks size={11} />
                  </span>
                  <span className="plus-item-main">
                    <span className="plus-item-name">查看执行计划</span>
                    <span className="plus-item-sub">在右侧时间线查看本轮 SOP 与进度</span>
                  </span>
                </button>
                <button
                  type="button"
                  className="plus-item"
                  onClick={() => {
                    onSetAskMode();
                    onClose();
                  }}
                >
                  <span className="plus-plug">
                    <ShieldIcon />
                  </span>
                  <span className="plus-item-main">
                    <span className="plus-item-name">先审计划再执行</span>
                    <span className="plus-item-sub">切换到「询问」模式，下一步开始前由你确认计划</span>
                  </span>
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    </>
  );
}

function ShieldIcon() {
  return (
    <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
      <path d="M12 22s8-3.5 8-10V5l-8-3-8 3v7c0 6.5 8 10 8 10Z" strokeLinejoin="round" />
      <path d="m9 12 2 2 4-4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
