import type { AiEmployeeSummary, RoleManifest, SkillSummary } from '@agentdesk/shared-types';
import { Bot, Check, Coins, FileCode2, Repeat, Sparkles } from 'lucide-react';
import { cn } from './ui';
import type { WorkbenchConfig } from '../lib/workbench-store';
import { paletteFor } from '../lib/agent-theme';

/**
 * 工作台设定面板：绑定 AI 员工、启用 Skills、循环/预算边界、agent.md。
 * 改动即时写回工作台并持久化；运行时把 agent.md / skills / 约束注入任务上下文。
 */
export function WorkbenchConfig({
  config,
  employees,
  skills,
  manifest,
  onChange,
}: {
  config: WorkbenchConfig;
  employees: AiEmployeeSummary[];
  skills: SkillSummary[];
  manifest?: RoleManifest;
  onChange: (patch: Partial<WorkbenchConfig>) => void;
}) {
  const toggleEmployee = (key: string) => {
    const has = config.employeeKeys.includes(key);
    onChange({
      employeeKeys: has ? config.employeeKeys.filter((k) => k !== key) : [...config.employeeKeys, key],
    });
  };
  const toggleSkill = (key: string) => {
    const has = config.skillKeys.includes(key);
    onChange({ skillKeys: has ? config.skillKeys.filter((k) => k !== key) : [...config.skillKeys, key] });
  };

  return (
    <div className="cfg">
      <section className="cfg-sec">
        <div className="cfg-h">
          <Bot size={13} /> AI 员工
          <span className="cfg-hint">第一个为主执行者</span>
        </div>
        {employees.length ? (
          <div className="cfg-chips">
            {employees.map((e) => {
              const on = config.employeeKeys.includes(e.employeeKey);
              const primary = config.employeeKeys[0] === e.employeeKey;
              return (
                <button
                  key={e.employeeKey}
                  type="button"
                  className={cn('cfg-chip', on && 'on')}
                  onClick={() => toggleEmployee(e.employeeKey)}
                  aria-pressed={on}
                  title={`${e.name} · ${e.departmentName}`}
                >
                  <span className="dot" style={{ background: paletteFor(e.employeeKey).accent }} />
                  <span className="truncate">{e.name}</span>
                  {primary ? <span className="pin">主</span> : null}
                  {on ? <Check size={12} className="ck" /> : null}
                </button>
              );
            })}
          </div>
        ) : (
          <p className="cfg-empty">正在加载 AI 员工…</p>
        )}
      </section>

      <section className="cfg-sec">
        <div className="cfg-h">
          <Sparkles size={13} /> Skills
          <span className="cfg-hint">{config.skillKeys.length} 项启用</span>
        </div>
        {skills.length ? (
          <div className="cfg-chips">
            {skills.map((s) => {
              const on = config.skillKeys.includes(s.skillKey);
              return (
                <button
                  key={s.skillKey}
                  type="button"
                  className={cn('cfg-chip', on && 'on')}
                  onClick={() => toggleSkill(s.skillKey)}
                  aria-pressed={on}
                  title={`${s.name} · ${s.riskLevel} risk`}
                >
                  <span className="truncate">{s.name}</span>
                  {on ? <Check size={12} className="ck" /> : null}
                </button>
              );
            })}
          </div>
        ) : (
          <p className="cfg-empty">该岗位未声明额外 Skill；执行时以 manifest.process 为准。</p>
        )}
      </section>

      <section className="cfg-sec cfg-nums">
        <label className="cfg-num">
          <span className="cfg-h">
            <Repeat size={13} /> 循环上限
          </span>
          <input
            type="number"
            min={1}
            max={50}
            value={config.maxLoops}
            onChange={(e) => onChange({ maxLoops: Number(e.target.value) })}
            aria-label="循环上限"
          />
        </label>
        <label className="cfg-num">
          <span className="cfg-h">
            <Coins size={13} /> 单任务预算 (¥)
          </span>
          <input
            type="number"
            min={0}
            max={500}
            step={0.5}
            value={config.budgetCny}
            onChange={(e) => onChange({ budgetCny: Number(e.target.value) })}
            aria-label="单任务预算"
          />
        </label>
        <div className="cfg-bound">
          <span className="cfg-k">Manifest 边界</span>
          <span className="cfg-v mono">
            {manifest
              ? `${manifest.boundaries.max_loops} 次 · ¥${manifest.boundaries.budget_per_task_cny} · ${manifest.boundaries.write_policy}`
              : '—'}
          </span>
        </div>
      </section>

      <section className="cfg-sec cfg-md">
        <div className="cfg-h">
          <FileCode2 size={13} /> agent.md
          <span className="cfg-hint">运行前注入，定义本工作台的角色与做法</span>
        </div>
        <textarea
          className="cfg-textarea"
          value={config.agentMd}
          onChange={(e) => onChange({ agentMd: e.target.value })}
          placeholder="例如：结论先行；高风险写操作先停下等待审批…"
          spellCheck={false}
          aria-label="agent.md 内容"
        />
      </section>

      <p className="cfg-foot">配置自动保存到本机；任务执行时与 manifest、Skills 共同生效。</p>
    </div>
  );
}