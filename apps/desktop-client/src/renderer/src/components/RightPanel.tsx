import { useState } from 'react';
import type {
  AiEmployeeSummary,
  Deliverable,
  RoleManifest,
  SessionEventDto,
  SkillSummary,
} from '@agentdesk/shared-types';
import {
  Download,
  FileText,
  History,
  Layers,
  Lock,
  MessageSquare,
  Settings2,
  ShieldCheck,
  ThumbsDown,
  ThumbsUp,
  X,
} from 'lucide-react';
import { Button, Pill, cn, fmtDate } from './ui';
import { Markdown } from './Markdown';
import { StepCard, type FeedbackVerdict, type StepState } from './workbench-parts';
import { WorkbenchConfig } from './WorkbenchConfig';
import type { WorkbenchConfig as WbConfig } from '../lib/workbench-store';
import { PolicyProvenanceView } from './PolicyProvenance';
import { useAppStore } from '../store';
import { manifestBoundaryRows, runLimits, runtimeBoundaryRows } from '../lib/run-insights';

export type RightTab = string; // 'timeline' | 'boundary' | 'audit' | 'config' | `d:<id>`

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

function payloadText(e: SessionEventDto): string {
  const p = e.payload as Record<string, unknown>;
  const v = p.title ?? p.detail ?? p.summary;
  return typeof v === 'string' && v ? v : (e.skillRef ?? '');
}

/**
 * 右侧停靠栏：交付物、会话时间线、留痕与工作台设定都以多标签页呈现，
 * 用户可以在同一处对照多个成果物，而不是在黑板格子之间来回切换。
 */
export function RightPanel({
  tab,
  onTab,
  onClose,
  deliverables,
  steps,
  events,
  running,
  feedbacks,
  onFeedback,
  onExport,
  config,
  employees,
  skills,
  manifest,
  onConfigChange,
}: {
  tab: RightTab;
  onTab: (t: RightTab) => void;
  onClose: () => void;
  deliverables: Deliverable[];
  steps: StepState[];
  events: SessionEventDto[];
  running: boolean;
  feedbacks: Record<string, FeedbackVerdict>;
  onFeedback: (d: Deliverable, v: FeedbackVerdict, c?: string) => void;
  onExport: (d: Deliverable) => void;
  config: WbConfig;
  employees: AiEmployeeSummary[];
  skills: SkillSummary[];
  manifest?: RoleManifest;
  onConfigChange: (patch: Partial<WbConfig>) => void;
}) {
  const activeDeliverable = tab.startsWith('d:')
    ? deliverables.find((d) => `d:${d.id}` === tab)
    : undefined;

  return (
    <aside className="side-dock" aria-label="成果物与会话信息">
      <div className="dock-tabs" role="tablist">
        {deliverables.map((d) => (
          <button
            key={d.id}
            role="tab"
            aria-selected={tab === `d:${d.id}`}
            className={cn('dock-tab', tab === `d:${d.id}` && 'on')}
            onClick={() => onTab(`d:${d.id}`)}
            title={d.title}
          >
            <FileText size={12} />
            <span className="truncate">{d.title}</span>
            {d.turn ? <span className="dock-tab-turn">第{d.turn}轮</span> : null}
          </button>
        ))}
        <button
          role="tab"
          aria-selected={tab === 'timeline'}
          className={cn('dock-tab', tab === 'timeline' && 'on')}
          onClick={() => onTab('timeline')}
        >
          <Layers size={12} />
          时间线
        </button>
        <button
          role="tab"
          aria-selected={tab === 'boundary'}
          className={cn('dock-tab', tab === 'boundary' && 'on')}
          onClick={() => onTab('boundary')}
        >
          <ShieldCheck size={12} />
          边界
        </button>
        <button
          role="tab"
          aria-selected={tab === 'audit'}
          className={cn('dock-tab', tab === 'audit' && 'on')}
          onClick={() => onTab('audit')}
        >
          <History size={12} />
          留痕
        </button>
        <button
          role="tab"
          aria-selected={tab === 'config'}
          className={cn('dock-tab', tab === 'config' && 'on')}
          onClick={() => onTab('config')}
        >
          <Settings2 size={12} />
          设定
        </button>
        <span className="dock-sp" />
        <button type="button" className="icon-btn sm" onClick={onClose} title="收起侧栏" aria-label="收起侧栏">
          <X size={14} />
        </button>
      </div>

      <div className="dock-body">
        {activeDeliverable ? (
          <DeliverableView
            key={activeDeliverable.id}
            deliverable={activeDeliverable}
            feedback={feedbacks[activeDeliverable.id]}
            disabled={running}
            onFeedback={(v, c) => onFeedback(activeDeliverable, v, c)}
            onExport={() => onExport(activeDeliverable)}
          />
        ) : null}

        {tab === 'timeline' ? (
          steps.length ? (
            <div className="dock-timeline">
              {[...new Set(steps.map((s) => s.turn ?? 1))].map((turn) => (
                <div key={turn} className="dock-turn">
                  <div className="dock-turn-h">第 {turn} 轮执行过程</div>
                  <div className="timeline">
                    {steps
                      .filter((s) => (s.turn ?? 1) === turn)
                      .map((s) => (
                        <StepCard key={s.key} step={s} />
                      ))}
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="dock-empty">
              <Layers size={34} strokeWidth={1.3} />
              <b>还没有执行记录</b>
              <span>任务开始后，每一步 SOP 技能调用都会实时出现在这里。</span>
            </div>
          )
        ) : null}

        {tab === 'boundary' ? <BoundaryView manifest={manifest} config={config} /> : null}

        {tab === 'audit' ? (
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
            <div className="dock-empty">
              <History size={34} strokeWidth={1.3} />
              <b>还没有留痕</b>
              <span>技能调用、工具调用、Guard 拦截与审批决策都会写入仅追加的审计流。</span>
            </div>
          )
        ) : null}

        {tab === 'config' ? (
          <WorkbenchConfig
            config={config}
            employees={employees}
            skills={skills}
            manifest={manifest}
            onChange={onConfigChange}
          />
        ) : null}
      </div>
    </aside>
  );
}

function DeliverableView({
  deliverable,
  feedback,
  disabled,
  onFeedback,
  onExport,
}: {
  deliverable: Deliverable;
  feedback?: FeedbackVerdict;
  disabled: boolean;
  onFeedback: (v: FeedbackVerdict, c?: string) => void;
  onExport: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [correction, setCorrection] = useState('');

  return (
    <div className="deliv-view">
      <header className="deliv-head">
        <div className="min-w-0">
          <h2 className="truncate">{deliverable.title}</h2>
          <p className="mono">
            {deliverable.turn ? `第 ${deliverable.turn} 轮 · ` : ''}
            {deliverable.content.length} 字符
            {deliverable.stepRef ? ` · ${deliverable.stepRef}` : ''}
          </p>
        </div>
        <Button className="btn-sm" onClick={onExport}>
          <Download size={13} /> 导出
        </Button>
      </header>
      <div className="deliv-body">
        <Markdown text={deliverable.content} />
      </div>
      <footer className="deliv-foot">
        {feedback ? (
          <Pill tone={feedback === 'accepted' ? 'success' : feedback === 'corrected' ? 'warning' : 'danger'}>
            {feedback === 'accepted' ? '已采纳' : feedback === 'corrected' ? '已修正' : '已点踩'}
          </Pill>
        ) : editing ? (
          <div className="w-full">
            <textarea
              className="input h-20 resize-none"
              placeholder="填写修正后的结论或补充说明…"
              value={correction}
              onChange={(e) => setCorrection(e.target.value)}
              aria-label="修正内容"
            />
            <div className="mt-2 flex justify-end gap-2">
              <Button className="btn-sm" onClick={() => setEditing(false)}>
                取消
              </Button>
              <Button
                className="btn-sm"
                variant="primary"
                disabled={disabled || !correction.trim()}
                onClick={() => {
                  onFeedback('corrected', correction.trim());
                  setEditing(false);
                }}
              >
                提交修正
              </Button>
            </div>
          </div>
        ) : (
          <>
            <span className="deliv-foot-hint">
              <MessageSquare size={11} /> 这份结果可查证，也可反馈给评测集
            </span>
            <div className="flex items-center gap-1.5">
              <Button className="btn-sm" disabled={disabled} onClick={() => onFeedback('accepted')}>
                <ThumbsUp size={12} /> 采纳
              </Button>
              <Button className="btn-sm" disabled={disabled} onClick={() => setEditing(true)}>
                修正
              </Button>
              <Button className="btn-sm" disabled={disabled} onClick={() => onFeedback('rejected')}>
                <ThumbsDown size={12} /> 点踩
              </Button>
            </div>
          </>
        )}
      </footer>
    </div>
  );
}

/**
 * 「边界」检查器：把 AI 员工 Manifest 硬边界、托管策略三层来源、当前工作台生效上限放在一处，
 * 回答用户最常问的一句「它到底能做什么、我能不能改」。
 */
function BoundaryView({ manifest, config }: { manifest?: RoleManifest; config: WbConfig }) {
  const policy = useAppStore((s) => s.policy);
  const limits = runLimits(manifest, config);
  const manifestRows = manifestBoundaryRows(manifest);
  const runtimeRows = runtimeBoundaryRows(config, limits);

  return (
    <div className="bnd-view">
      <section className="bnd-sec">
        <div className="bnd-sec-h">
          <ShieldCheck size={13} />
          <b>AI 员工硬边界</b>
          <span className="bnd-sec-sub">Manifest 声明 · 前端不可覆盖</span>
        </div>
        {manifest ? (
          <dl className="bnd-rows">
            {manifestRows.map((r) => (
              <div className="bnd-row" key={r.label}>
                <dt>{r.label}</dt>
                <dd>
                  {r.value}
                  {r.hint ? <span className="bnd-hint">{r.hint}</span> : null}
                </dd>
              </div>
            ))}
          </dl>
        ) : (
          <p className="bnd-empty">未加载 AI 员工 Manifest：无法确认工具白名单与写权限，请先选择员工。</p>
        )}
      </section>

      <section className="bnd-sec">
        <div className="bnd-sec-h">
          <Lock size={13} />
          <b>托管策略（三层）</b>
          <span className="bnd-sec-sub">公司强制 &gt; 部门默认 &gt; 本地偏好</span>
        </div>
        <PolicyProvenanceView policy={policy} />
      </section>

      <section className="bnd-sec">
        <div className="bnd-sec-h">
          <Settings2 size={13} />
          <b>当前工作台生效边界</b>
        </div>
        <dl className="bnd-rows">
          {runtimeRows.map((r) => (
            <div className="bnd-row" key={r.label}>
              <dt>{r.label}</dt>
              <dd>
                {r.value}
                {r.hint ? <span className="bnd-hint">{r.hint}</span> : null}
              </dd>
            </div>
          ))}
        </dl>
      </section>

      <p className="bnd-note">
        高风险写操作始终走 SUSPENDED_WAITING_APPROVAL，并以 approvals.version 乐观锁保证双端幂等；
        本页只读，任何策略改动需由管理员在管理端下发。
      </p>
    </div>
  );
}
