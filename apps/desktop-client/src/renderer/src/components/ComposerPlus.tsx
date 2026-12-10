import { useEffect, useMemo, useRef, useState } from 'react';
import type { AiEmployeeSummary, McpToolRecord, SkillSummary } from '@agentdesk/shared-types';
import { Bot, Check, Plug, Search, Sparkles } from 'lucide-react';
import { cn } from './ui';

/**
 * 输入框「+」菜单：像常规 Agent 客户端一样，在对话里直接搜索并加载
 * AI 员工 / Skill / 连接器，而不是先去某个设定页配置。
 */
export function ComposerPlus({
  open,
  onClose,
  employees,
  skills,
  connectors,
  employeeKey,
  skillKeys,
  onPickEmployee,
  onToggleSkill,
}: {
  open: boolean;
  onClose: () => void;
  employees: AiEmployeeSummary[];
  skills: SkillSummary[];
  connectors: McpToolRecord[];
  employeeKey?: string;
  skillKeys: string[];
  onPickEmployee: (key: string) => void;
  onToggleSkill: (key: string) => void;
}) {
  const [query, setQuery] = useState('');
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) {
      setQuery('');
      return;
    }
    const t = window.setTimeout(() => inputRef.current?.focus(), 40);
    return () => window.clearTimeout(t);
  }, [open]);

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
  const connectorHits = useMemo(
    () => connectors.filter((c) => hit(c.name, c.toolKey, c.transportType)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [connectors, keyword],
  );

  if (!open) return null;

  return (
    <>
      <button type="button" className="plus-backdrop" aria-label="关闭选择器" onClick={onClose} />
      <div className="plus-pop" role="dialog" aria-label="加载 AI 员工、技能与连接器">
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
            placeholder="搜索 AI 员工、技能、连接器"
            aria-label="搜索 AI 员工、技能、连接器"
          />
        </label>

        <div className="plus-scroll">
          <section className="plus-sec">
            <div className="plus-sec-t">
              <Bot size={12} /> AI 员工
              <span className="plus-sec-n">{employeeHits.length}</span>
            </div>
            {employeeHits.length === 0 ? (
              <p className="plus-empty">没有匹配的 AI 员工</p>
            ) : (
              employeeHits.map((e) => {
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
              })
            )}
          </section>

          <section className="plus-sec">
            <div className="plus-sec-t">
              <Sparkles size={12} /> 技能
              <span className="plus-sec-n">{skillHits.length}</span>
            </div>
            {skillHits.length === 0 ? (
              <p className="plus-empty">没有匹配的技能</p>
            ) : (
              skillHits.map((s) => {
                const on = skillKeys.includes(s.skillKey);
                return (
                  <button
                    key={s.skillKey}
                    type="button"
                    className={cn('plus-item', on && 'on')}
                    onClick={() => onToggleSkill(s.skillKey)}
                  >
                    <span className={cn('plus-check', on && 'on')}>{on ? <Check size={11} /> : null}</span>
                    <span className="plus-item-main">
                      <span className="plus-item-name">{s.name}</span>
                      <span className="plus-item-sub mono">
                        {s.skillKey} · {s.riskLevel === 'high' ? '高风险' : s.riskLevel === 'medium' ? '中风险' : '低风险'}
                      </span>
                    </span>
                  </button>
                );
              })
            )}
          </section>

          <section className="plus-sec">
            <div className="plus-sec-t">
              <Plug size={12} /> 连接器
              <span className="plus-sec-n">{connectorHits.length}</span>
            </div>
            {connectorHits.length === 0 ? (
              <p className="plus-empty">没有匹配的连接器</p>
            ) : (
              connectorHits.map((c) => (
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
              ))
            )}
          </section>
        </div>
      </div>
    </>
  );
}
