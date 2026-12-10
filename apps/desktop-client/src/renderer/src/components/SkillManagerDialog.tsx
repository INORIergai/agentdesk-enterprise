import { useEffect, useState } from 'react';
import { Plus, Sparkles, Trash2, X } from 'lucide-react';
import { Button } from './ui';
import type { LocalSkill } from '../lib/skill-store';

/**
 * 自建技能：用户写清楚「什么时候用、怎么做」，加载后作为任务上下文注入。
 * 技能只是指令，不绕过 Manifest 的 SOP、工具白名单与审批边界。
 */
export function SkillManagerDialog({
  open,
  skills,
  defaultCreating = false,
  onClose,
  onCreate,
  onDelete,
}: {
  open: boolean;
  skills: LocalSkill[];
  defaultCreating?: boolean;
  onClose: () => void;
  onCreate: (input: { name: string; description: string; instructions: string }) => void;
  onDelete: (key: string) => void;
}) {
  const [creating, setCreating] = useState(defaultCreating);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [instructions, setInstructions] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    setCreating(defaultCreating);
    setName('');
    setDescription('');
    setInstructions('');
    setError('');
  }, [open, defaultCreating]);

  if (!open) return null;

  function submit() {
    if (!name.trim()) {
      setError('请填写技能名称');
      return;
    }
    if (!instructions.trim()) {
      setError('请写清楚什么时候使用、按什么步骤执行');
      return;
    }
    onCreate({ name, description, instructions });
    setCreating(false);
    setName('');
    setDescription('');
    setInstructions('');
    setError('');
  }

  return (
    <div className="modal-scrim" role="presentation" onMouseDown={onClose}>
      <div
        className="skill-dialog"
        role="dialog"
        aria-modal="true"
        aria-label="技能管理"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <header className="skill-dialog-head">
          <div>
            <h2>
              <Sparkles size={15} /> 技能
            </h2>
            <p>自建技能保存在本机，加载后作为任务上下文注入；不会绕过审批与工具白名单。</p>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="关闭">
            <X size={15} />
          </button>
        </header>

        <div className="skill-dialog-body">
          {creating ? (
            <div className="skill-form">
              <label>
                <span>技能名称</span>
                <input
                  autoFocus
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  maxLength={60}
                  placeholder="例如：周报结构化整理"
                />
              </label>
              <label>
                <span>一句话说明（可选）</span>
                <input
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  maxLength={240}
                  placeholder="什么时候该用这个技能"
                />
              </label>
              <label>
                <span>执行说明</span>
                <textarea
                  value={instructions}
                  onChange={(e) => setInstructions(e.target.value)}
                  rows={7}
                  maxLength={8000}
                  placeholder={'例如：\n1. 先按周汇总本周所有工作项；\n2. 按「完成 / 进行中 / 风险」分组；\n3. 每条不超过 40 字，风险项标注需要谁决策。'}
                />
              </label>
              {error ? <p className="skill-form-error">{error}</p> : null}
              <div className="skill-form-actions">
                <Button className="btn-sm" variant="ghost" onClick={() => setCreating(false)}>
                  取消
                </Button>
                <Button className="btn-sm" onClick={submit}>
                  保存并加载
                </Button>
              </div>
            </div>
          ) : (
            <>
              <button type="button" className="skill-add" onClick={() => setCreating(true)}>
                <Plus size={14} /> 新建技能
              </button>
              {skills.length === 0 ? (
                <p className="skill-empty">还没有自建技能。把常用做法写成技能，之后在 + 菜单里一键加载。</p>
              ) : (
                <ul className="skill-list">
                  {skills.map((s) => (
                    <li key={s.key} className="skill-row">
                      <span className="skill-row-ic">
                        <Sparkles size={13} />
                      </span>
                      <div className="skill-row-main">
                        <div className="skill-row-name">{s.name}</div>
                        {s.description ? <div className="skill-row-desc">{s.description}</div> : null}
                        <div className="skill-row-ins">{s.instructions}</div>
                      </div>
                      <button
                        type="button"
                        className="icon-btn sm danger-hover"
                        onClick={() => onDelete(s.key)}
                        title="删除技能"
                        aria-label={`删除技能 ${s.name}`}
                      >
                        <Trash2 size={13} />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
