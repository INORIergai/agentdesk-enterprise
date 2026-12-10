import { randomUUID } from 'node:crypto';
import type {
  ApprovalDto,
  CreateTaskInput,
  Deliverable,
  Evidence,
  MandateScope,
  RoleManifest,
  SessionEventType,
  TaskDetail,
  TaskInputFile,
  TaskStatus,
  TaskSummary,
  UserProfile,
} from '@agentdesk/shared-types';
import { badRequest, conflict, forbidden, notFound } from '../lib/errors.js';
import { hasRole } from '../lib/jwt.js';
import { checkBudget, checkHighRisk, checkLoop, checkToolAllowed } from '../lib/guard.js';
import { mandateIsActive, signMandate, verifyMandateSignature } from '../lib/mandate.js';
import { checkRoi } from '../lib/roi.js';
import { appendSessionEvent, toSessionEventDto, toStreamEvent, type SessionEventRow } from '../db/events.js';
import { withTransaction, type DbPool } from '../db/pool.js';
import { writeAudit } from '../db/audit.js';
import { EventBus } from '../lib/eventBus.js';
import type { AppConfig } from '../config.js';
import type { PolicyService } from './policyService.js';
import { duplicateAndAlign } from './dify.js';
import { generateReview } from './llm.js';

export interface TaskEngineHooks {
  callLocalTool: (
    accountId: string,
    taskId: string,
    tool: string,
    args: Record<string, unknown>,
    mandateSignature: string,
    mandateScope: MandateScope,
    timeoutMs: number,
  ) => Promise<{ ok: boolean; result?: unknown; error?: string }>;
  approvalDecided: (accountId: string, approval: ApprovalDto) => void;
  approvalNew: (approverId: string, approvalId: string) => void;
}

const NOOP_HOOKS: TaskEngineHooks = {
  callLocalTool: async () => {
    throw new Error('offline');
  },
  approvalDecided: () => undefined,
  approvalNew: () => undefined,
};

interface TaskRow {
  id: string;
  mandate_id: string;
  ai_employee_id: string;
  initiator_id: string;
  department_id: string;
  trigger_type: string;
  status: TaskStatus;
  input_json: { prompt?: string; inputFiles?: TaskInputFile[] };
  suspend_checkpoint: Record<string, unknown> | null;
  deliverables_json: Deliverable[];
  total_tokens: number;
  total_cost_cny: string;
  created_at: Date;
  completed_at: Date | null;
  employee_key: string;
  employee_name: string;
  employee_version: string;
  manifest_json: RoleManifest;
}

interface ApprovalRow {
  id: string;
  task_id: string;
  mandate_id: string;
  requester_id: string;
  approver_id: string;
  action_name: string;
  action_payload: Record<string, unknown>;
  risk_level: 'medium' | 'high';
  status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'EXPIRED';
  version: number;
  decided_channel: string | null;
  decision_comment: string | null;
  expires_at: Date;
  decided_at: Date | null;
  created_at: Date;
}

function mapTaskSummary(row: TaskRow): TaskSummary {
  return {
    id: row.id,
    employeeKey: row.employee_key,
    employeeName: row.employee_name,
    status: row.status,
    triggerType: row.trigger_type,
    totalTokens: row.total_tokens,
    totalCostCny: Number(row.total_cost_cny),
    createdAt: new Date(row.created_at).toISOString(),
    completedAt: row.completed_at ? new Date(row.completed_at).toISOString() : null,
  };
}

function mapApproval(row: ApprovalRow): ApprovalDto {
  return {
    id: row.id,
    taskId: row.task_id,
    actionName: row.action_name,
    actionPayload: row.action_payload ?? {},
    riskLevel: row.risk_level,
    status: row.status,
    version: row.version,
    targetSystem: String(row.action_payload?.targetSystem ?? '内网课题系统'),
    expiresAt: new Date(row.expires_at).toISOString(),
    decisionComment: row.decision_comment,
  };
}

function extractToolText(result: unknown): string {
  if (typeof result === 'string') return result;
  if (!result || typeof result !== 'object') return '';
  const obj = result as Record<string, unknown>;
  if (typeof obj.text === 'string') return obj.text;
  if (typeof obj.content === 'string') return obj.content;
  if (Array.isArray(obj.content)) {
    return obj.content
      .map((c) => (typeof c === 'string' ? c : typeof c === 'object' && c && 'text' in c ? String((c as { text: unknown }).text) : ''))
      .join('\n');
  }
  if (Array.isArray(obj.files)) {
    return obj.files.map((f) => extractToolText(f)).join('\n');
  }
  return '';
}

interface FileExtraction {
  name: string;
  path: string;
  source: 'inline' | 'ws' | 'missing';
  chars: number;
  simulated: boolean;
  error?: string;
  text: string;
}

interface RunContext {
  task: TaskRow;
  scope: MandateScope;
  manifest: RoleManifest;
  loops: number;
  totalTokens: number;
  totalCostCny: number;
  deliverables: Deliverable[];
  extractedText: string;
  missingFiles: string[];
  fileExtractions: FileExtraction[];
}

export class TaskEngine {
  readonly bus = new EventBus();
  private hooks: TaskEngineHooks = NOOP_HOOKS;
  private readonly running = new Set<string>();

  constructor(
    private readonly pool: DbPool,
    private readonly config: AppConfig,
    private readonly policyService: PolicyService,
    private readonly log: { info: (o: unknown, m?: string) => void; warn: (o: unknown, m?: string) => void; error: (o: unknown, m?: string) => void },
  ) {}

  private settings?: { resolveLlm: () => Promise<{ baseUrl: string | null; apiKey: string | null; model: string }> };

  /** 由 app 装配层注入运行期设置服务（管理端在线配置的模型网关优先于 .env）。 */
  setSettings(settings: { resolveLlm: () => Promise<{ baseUrl: string | null; apiKey: string | null; model: string }> }): void {
    this.settings = settings;
  }

  setHooks(hooks: TaskEngineHooks): void {
    this.hooks = hooks;
  }

  // ---------------------------------------------------------------- creation
  async createTask(user: UserProfile, input: CreateTaskInput, ip?: string): Promise<TaskSummary> {
    if (!input.employeeKey) throw badRequest('EMPLOYEE_REQUIRED', 'employeeKey 必填');
    if (!Array.isArray(input.inputFiles)) throw badRequest('INPUT_FILES_INVALID', 'inputFiles 必须是数组');
    const files = input.inputFiles.map((f, idx) => {
      if (typeof f?.name !== 'string' || typeof f?.path !== 'string') {
        throw badRequest('INPUT_FILES_INVALID', `inputFiles[${idx}] 必须包含 name/path`);
      }
      if (f.text !== undefined && typeof f.text !== 'string') {
        throw badRequest('INPUT_FILES_INVALID', `inputFiles[${idx}].text 必须是字符串`);
      }
      return { name: f.name, path: f.path, text: f.text };
    });

    const employeeRes = await this.pool.query<{
      id: string;
      employee_key: string;
      name: string;
      version: string;
      visibility: 'private' | 'department' | 'company';
      status: string;
      owner_id: string;
      department_id: string;
      manifest_json: RoleManifest;
    }>(
      `SELECT * FROM ai_employees WHERE employee_key=$1 AND is_active_release=TRUE LIMIT 1`,
      [input.employeeKey],
    );
    const employee = employeeRes.rows[0];
    if (!employee || employee.status !== 'certified') throw notFound('AI 员工不存在或未认证');
    const visible =
      (employee.visibility === 'company' && employee.status === 'certified') ||
      (employee.visibility === 'department' &&
        employee.status === 'certified' &&
        employee.department_id === user.departmentId) ||
      (employee.visibility === 'private' && employee.owner_id === user.id);
    if (!visible) throw forbidden('当前用户无权使用该 AI 员工');

    const manifest = employee.manifest_json;
    const effective = await this.policyService.getEffective(user.departmentId);
    const taskId = randomUUID();
    const mandateId = randomUUID();
    const expiresAt = new Date(Date.now() + 8 * 60 * 60 * 1000).toISOString();
    const scope: MandateScope = {
      mandateId,
      taskId,
      employeeKey: employee.employee_key,
      allowTools: manifest.tools?.allow ?? [],
      denyTools: manifest.tools?.deny ?? [],
      dataScope: manifest.boundaries?.data_scope ?? [],
      writePolicy: manifest.boundaries?.write_policy ?? 'none',
      budgetCny: manifest.boundaries?.budget_per_task_cny ?? 0,
      expiresAt,
    };
    const signature = signMandate(scope, this.config.mandateHmacSecret);

    await withTransaction(this.pool, async (client) => {
      await client.query(
        `INSERT INTO mandates
           (id, policy_version, ai_employee_id, initiator_id, department_id, auth_mode, scope_json, signature)
         VALUES ($1,$2,$3,$4,$5,'obo',$6,$7)`,
        [
          mandateId,
          effective.version,
          employee.id,
          user.id,
          user.departmentId,
          JSON.stringify(scope),
          signature,
        ],
      );
      await client.query(
        `INSERT INTO tasks
           (id, mandate_id, ai_employee_id, initiator_id, department_id, trigger_type, status, input_json)
         VALUES ($1,$2,$3,$4,$5,'desktop_chat','CREATED',$6)`,
        [
          taskId,
          mandateId,
          employee.id,
          user.id,
          user.departmentId,
          JSON.stringify({ prompt: input.prompt ?? '', inputFiles: files }),
        ],
      );
    });
    await writeAudit(this.pool, {
      actorId: user.id,
      actorName: user.name,
      action: 'task.create',
      targetType: 'task',
      targetId: taskId,
      riskLevel: 'medium',
      detail: { employeeKey: input.employeeKey, mandateId, fileCount: files.length },
      ipAddress: ip,
    });
    const task = await this.loadTask(taskId);
    setImmediate(() => {
      void this.runTask(taskId).catch((err) => {
        this.log.error({ taskId, error: (err as Error).message }, 'task execution failed');
      });
    });
    return mapTaskSummary(task);
  }

  async listTasks(user: UserProfile): Promise<TaskSummary[]> {
    let where = 'WHERE t.initiator_id=$1';
    const params: unknown[] = [user.id];
    if (user.role === 'platform_admin') where = '';
    else if (user.role === 'dept_admin') {
      where = 'WHERE t.department_id=$1';
      params[0] = user.departmentId;
    }
    const res = await this.pool.query<TaskRow>(
      `SELECT t.*, e.employee_key, e.name AS employee_name, e.version AS employee_version, e.manifest_json
       FROM tasks t JOIN ai_employees e ON e.id=t.ai_employee_id
       ${where}
       ORDER BY t.created_at DESC LIMIT 200`,
      params,
    );
    return res.rows.map(mapTaskSummary);
  }

  async getTask(user: UserProfile, id: string): Promise<TaskDetail> {
    const row = await this.loadTask(id);
    this.assertAccess(user, row);
    const events = await this.pool.query<SessionEventRow>(
      'SELECT * FROM session_events WHERE task_id=$1 ORDER BY seq_no',
      [id],
    );
    const approval = await this.pool.query<ApprovalRow>(
      `SELECT * FROM approvals WHERE task_id=$1 AND status='PENDING' ORDER BY created_at DESC LIMIT 1`,
      [id],
    );
    return {
      ...mapTaskSummary(row),
      deliverables: row.deliverables_json ?? [],
      events: events.rows.map(toSessionEventDto),
      pendingApproval: approval.rows[0] ? mapApproval(approval.rows[0]) : null,
    };
  }

  async cancelTask(user: UserProfile, id: string, ip?: string): Promise<TaskSummary> {
    const row = await this.loadTask(id);
    this.assertAccess(user, row);
    if (['COMPLETED', 'FAILED', 'REJECTED', 'CANCELLED'].includes(row.status)) {
      throw conflict('TASK_TERMINAL', '任务已进入终态，无法取消');
    }
    const res = await this.pool.query<TaskRow>(
      `UPDATE tasks SET status='CANCELLED', completed_at=NOW()
       WHERE id=$1 AND status IN ('CREATED','RUNNING','SUSPENDED_WAITING_APPROVAL','RESUMING')
       RETURNING *`,
      [id],
    );
    if (!res.rows[0]) throw conflict('TASK_TERMINAL', '任务已进入终态，无法取消');
    await this.pool.query(
      `UPDATE approvals SET status='EXPIRED' WHERE task_id=$1 AND status='PENDING'`,
      [id],
    );
    await this.emitEvent(row, {
      eventType: 'task_completed',
      actorType: 'user',
      actorId: user.id,
      payload: { status: 'CANCELLED', by: user.name },
    });
    await writeAudit(this.pool, {
      actorId: user.id,
      actorName: user.name,
      action: 'task.cancel',
      targetType: 'task',
      targetId: id,
      riskLevel: 'medium',
      detail: { previousStatus: row.status },
      ipAddress: ip,
    });
    return mapTaskSummary(await this.loadTask(id));
  }

  async observe(
    user: UserProfile,
    taskId: string,
    input: {
      verdict: 'accepted' | 'corrected' | 'rejected';
      correction?: string;
      deliverableId?: string;
      stepRef?: string;
    },
  ): Promise<{ ok: true; sampleId: string }> {
    const task = await this.loadTask(taskId);
    this.assertAccess(user, task);
    if (!['COMPLETED', 'REJECTED'].includes(task.status)) {
      throw conflict('TASK_NOT_OBSERVABLE', '仅已完成或已驳回的任务可提交观察反馈');
    }
    if (!['accepted', 'corrected', 'rejected'].includes(input.verdict)) {
      throw badRequest('VERDICT_INVALID', 'verdict 非法');
    }
    const allDeliverables = (task.deliverables_json ?? []) as Deliverable[];
    const picked = input.deliverableId
      ? allDeliverables.find((d) => d.id === input.deliverableId)
      : undefined;
    if (input.deliverableId && !picked) {
      throw badRequest('DELIVERABLE_NOT_FOUND', '反馈指向的交付物不存在');
    }
    const datasetId = String(
      (task.manifest_json.eval?.golden_dataset_id as string | undefined) ?? 'default',
    );
    const stepSkill = input.stepRef ?? picked?.stepRef;
    const res = await this.pool.query<{ id: string }>(
      `INSERT INTO eval_samples
         (dataset_id, ai_employee_key, source_task_id, input_snapshot, agent_output,
          human_verdict, human_correction, deliverable_id, step_skill, employee_version, reviewer_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
       RETURNING id`,
      [
        datasetId,
        task.employee_key,
        task.id,
        JSON.stringify(task.input_json ?? {}),
        JSON.stringify({ deliverables: picked ? [picked] : allDeliverables, stepRef: stepSkill ?? null }),
        input.verdict,
        input.correction ? JSON.stringify({ correction: input.correction }) : null,
        picked?.id ?? null,
        stepSkill ?? null,
        task.employee_version,
        user.id,
      ],
    );
    await this.emitEvent(task, {
      eventType: 'observe_feedback',
      actorType: 'user',
      actorId: user.id,
      payload: {
        verdict: input.verdict,
        sampleId: res.rows[0]!.id,
        hasCorrection: Boolean(input.correction),
        deliverableId: picked?.id ?? null,
        stepRef: stepSkill ?? null,
      },
    });
    return { ok: true, sampleId: res.rows[0]!.id };
  }

  // ---------------------------------------------------------------- approvals
  async pendingApprovals(user: UserProfile): Promise<ApprovalDto[]> {
    const res = await this.pool.query<ApprovalRow>(
      `SELECT * FROM approvals
       WHERE approver_id=$1 AND status='PENDING' AND expires_at > NOW()
       ORDER BY created_at DESC`,
      [user.id],
    );
    return res.rows.map(mapApproval);
  }

  async listApprovals(user: UserProfile, status: string | undefined): Promise<ApprovalDto[]> {
    const res = await this.pool.query<ApprovalRow>(
      `SELECT * FROM approvals
       WHERE (approver_id=$1 OR requester_id=$1)
         AND ($2::text IS NULL OR status=$2)
       ORDER BY created_at DESC LIMIT 200`,
      [user.id, status ?? null],
    );
    return res.rows.map(mapApproval);
  }

  async decideApproval(
    user: UserProfile,
    approvalId: string,
    input: {
      decision: 'approved' | 'rejected';
      comment?: string;
      version: number;
      channel?: 'desktop' | 'teams' | 'admin_web';
    },
    ip?: string,
  ): Promise<ApprovalDto> {
    if (input.decision !== 'approved' && input.decision !== 'rejected') {
      throw badRequest('DECISION_INVALID', 'decision 只能是 approved 或 rejected');
    }
    if (!Number.isInteger(input.version) || input.version < 1) {
      throw badRequest('VERSION_REQUIRED', 'version 必填且为整数（乐观锁）');
    }
    const channel = input.channel ?? 'desktop';
    if (!['desktop', 'teams', 'admin_web'].includes(channel)) {
      throw badRequest('CHANNEL_INVALID', 'decidedChannel 非法');
    }

    const existing = await this.pool.query<ApprovalRow>('SELECT * FROM approvals WHERE id=$1', [approvalId]);
    const approval = existing.rows[0];
    if (!approval) throw notFound('审批单不存在');
    if (approval.approver_id !== user.id && !hasRole(user.role, 'platform_admin')) {
      throw forbidden('只有指定审批人可以处理该审批单');
    }
    if (approval.status !== 'PENDING') {
      throw conflict('APPROVAL_ALREADY_DECIDED', '该审批单已处理', { status: approval.status });
    }
    if (new Date(approval.expires_at) <= new Date()) {
      await this.pool.query(
        `UPDATE approvals SET status='EXPIRED' WHERE id=$1 AND status='PENDING'`,
        [approvalId],
      );
      throw conflict('APPROVAL_EXPIRED', '审批单已过期');
    }
    const task = await this.loadTask(approval.task_id);
    if (task.status !== 'SUSPENDED_WAITING_APPROVAL') {
      throw conflict('TASK_NOT_SUSPENDED', '任务不在等待审批状态', { status: task.status });
    }

    const nextStatus = input.decision === 'approved' ? 'APPROVED' : 'REJECTED';
    const updated = await this.pool.query<ApprovalRow>(
      `UPDATE approvals
       SET status=$1, version=version+1, decided_by=$2, decided_channel=$3,
           decision_comment=$4, decided_at=NOW()
       WHERE id=$5 AND version=$6 AND status='PENDING'
       RETURNING *`,
      [nextStatus, user.id, channel, input.comment ?? '', approvalId, input.version],
    );
    if (!updated.rows[0]) {
      const fresh = await this.pool.query<ApprovalRow>('SELECT * FROM approvals WHERE id=$1', [approvalId]);
      const row = fresh.rows[0];
      if (!row) throw notFound('审批单不存在');
      if (row.status !== 'PENDING') {
        throw conflict('APPROVAL_ALREADY_DECIDED', '该审批单已被并发处理', { version: row.version });
      }
      throw conflict('VERSION_CONFLICT', 'approvals.version 乐观锁冲突，请刷新后重试', {
        expected: input.version,
        current: row.version,
      });
    }
    const decided = mapApproval(updated.rows[0]);

    const taskStatus: TaskStatus = input.decision === 'approved' ? 'RESUMING' : 'REJECTED';
    await this.pool.query(
      `UPDATE tasks SET status=$2, completed_at = CASE WHEN $3::text='REJECTED' THEN NOW() ELSE completed_at END
       WHERE id=$1 AND status='SUSPENDED_WAITING_APPROVAL'`,
      [task.id, taskStatus, taskStatus],
    );
    await this.emitEvent(task, {
      eventType: 'approval_decided',
      actorType: 'user',
      actorId: user.id,
      payload: { approval: decided, decision: input.decision, comment: input.comment ?? '', taskStatus },
    });
    await writeAudit(this.pool, {
      actorId: user.id,
      actorName: user.name,
      action: 'approval.decide',
      targetType: 'approval',
      targetId: approvalId,
      riskLevel: 'high',
      detail: {
        decision: input.decision,
        taskId: task.id,
        channel,
        version: decided.version,
        comment: input.comment ?? '',
      },
      ipAddress: ip,
    });
    this.hooks.approvalDecided(task.initiator_id, decided);

    if (input.decision === 'approved') {
      setImmediate(() => {
        void this.resumeTask(approvalId).catch((err) => {
          this.log.error({ approvalId, error: (err as Error).message }, 'task resume failed');
        });
      });
    } else {
      await this.emitEvent(task, {
        eventType: 'task_completed',
        actorType: 'system',
        payload: { status: 'REJECTED', reason: input.comment ?? '' },
      });
    }
    return decided;
  }

  // ---------------------------------------------------------------- SSE
  async streamReplay(taskId: string, lastEventId: number): Promise<import('@agentdesk/shared-types').StreamEvent[]> {
    const res = await this.pool.query<SessionEventRow>(
      'SELECT * FROM session_events WHERE task_id=$1 AND seq_no>$2 ORDER BY seq_no',
      [taskId, lastEventId],
    );
    return res.rows.map(toStreamEvent);
  }

  async assertTaskAccess(user: UserProfile, taskId: string): Promise<TaskRow> {
    const task = await this.loadTask(taskId);
    this.assertAccess(user, task);
    return task;
  }

  // ---------------------------------------------------------------- execution
  private async runTask(taskId: string): Promise<void> {
    if (this.running.has(taskId)) return;
    this.running.add(taskId);
    try {
      const task = await this.loadTask(taskId);
      if (task.status !== 'CREATED' && task.status !== 'RUNNING') return;
      await this.pool.query(
        `UPDATE tasks SET status='RUNNING', started_at=COALESCE(started_at, NOW()) WHERE id=$1`,
        [taskId],
      );
      task.status = 'RUNNING';
      const mandate = await this.pool.query<{ scope_json: MandateScope; signature: string }>(
        'SELECT scope_json, signature FROM mandates WHERE id=$1',
        [task.mandate_id],
      );
      const scope = mandate.rows[0]!.scope_json;
      const manifest = task.manifest_json;
      await this.emitEvent(task, {
        eventType: 'task_started',
        actorType: 'system',
        actorId: task.initiator_id,
        payload: { status: 'RUNNING', employeeKey: task.employee_key },
      });

      const ctx: RunContext = {
        task,
        scope,
        manifest,
        loops: 0,
        totalTokens: 0,
        totalCostCny: 0,
        deliverables: [],
        extractedText: '',
        missingFiles: [],
        fileExtractions: [],
      };

      let roiResult = checkRoi('');
      let duplicateResult = await duplicateAndAlign(this.config, task.input_json.prompt ?? '');

      for (const step of manifest.process ?? []) {
        if (await this.taskCancelled(task.id)) return;
        ctx.loops += 1;
        const loopCheck = checkLoop(ctx.loops, manifest.boundaries?.max_loops ?? 8);
        if (!loopCheck.allowed) {
          await this.guardBlocked(ctx, loopCheck.code, loopCheck.reason, step.skill);
          await this.finishTask(ctx, 'FAILED');
          return;
        }

        const [skillKey] = step.skill.split('@');
        if (skillKey === 'local-doc-extract') {
          const guard = checkToolAllowed(
            'mcp:local-filesystem:readonly',
            manifest.tools?.allow ?? [],
            manifest.tools?.deny ?? [],
          );
          if (!guard.allowed) {
            await this.guardBlocked(ctx, guard.code, guard.reason, step.skill);
            await this.finishTask(ctx, 'FAILED');
            return;
          }
          await this.runDocExtract(ctx);
        } else if (skillKey === 'sfdx-duplicate-and-align') {
          const guard = checkToolAllowed(
            'mcp:dify-workflow:sfdx-kb-search',
            manifest.tools?.allow ?? [],
            manifest.tools?.deny ?? [],
          );
          if (!guard.allowed) {
            await this.guardBlocked(ctx, guard.code, guard.reason, step.skill);
            await this.finishTask(ctx, 'FAILED');
            return;
          }
          duplicateResult = await duplicateAndAlign(
            this.config,
            `${ctx.task.input_json.prompt ?? ''}\n${ctx.extractedText}`,
          );
          const topMatches = duplicateResult.matches.slice(0, 3).map(
            (m) =>
              `${m.projectCode} ${m.title}（${m.department} · ${m.year} · 相似度 ${Math.round(m.score * 100)}%）`,
          );
          const duplicateEvidence: Evidence = {
            summary: duplicateResult.matches.length
              ? `检索到 ${duplicateResult.matches.length} 条历史课题，最高相似度 ${Math.round(
                  duplicateResult.matches[0]!.score * 100,
                )}%`
              : '历史课题库中未发现相似项目',
            basis: [
              ...topMatches,
              ...duplicateResult.alignment.slice(0, 2).map((a) => `${a.stage}：${a.rationale}`),
            ],
            confidence: duplicateResult.mock ? 'medium' : 'high',
          };
          await this.emitEvent(ctx.task, {
            eventType: 'skill_invoked',
            actorType: 'agent',
            skillRef: step.skill,
            payload: {
              title: '历史查重与 DX 路线图匹配',
              status: 'success',
              mock: duplicateResult.mock,
              note: duplicateResult.note,
              matches: duplicateResult.matches,
              alignment: duplicateResult.alignment,
              evidence: duplicateEvidence,
            },
          });
        } else if (skillKey === 'sfdx-roi-sanity-check') {
          roiResult = checkRoi(`${ctx.task.input_json.prompt ?? ''}\n${ctx.extractedText}`);
          const roiBasis = [
            `投资额：${roiResult.investmentWan != null ? `¥${roiResult.investmentWan} 万` : '未识别'}`,
            `年收益：${roiResult.annualBenefitWan != null ? `¥${roiResult.annualBenefitWan} 万` : '未识别'}`,
            `ROI：${roiResult.roiPercent != null ? `${roiResult.roiPercent}%` : '无法计算'}`,
            `回收期：${roiResult.paybackMonths != null ? `${roiResult.paybackMonths} 个月` : '无法计算'}`,
            ...roiResult.findings.map((f) => f.message),
            ...roiResult.missing.map((m) => `缺失：${m}`),
          ];
          const roiEvidence: Evidence = {
            summary: roiResult.passed
              ? 'ROI 计算口径通过校验，可用于评审'
              : `ROI 校验未通过${roiResult.findings.length ? `：${roiResult.findings[0]!.message}` : ''}`,
            basis: roiBasis,
            confidence: 'high',
          };
          await this.emitEvent(ctx.task, {
            eventType: 'skill_invoked',
            actorType: 'agent',
            skillRef: step.skill,
            payload: {
              title: 'ROI 合理性校验（确定性代码）',
              status: 'success',
              roi: roiResult,
              evidence: roiEvidence,
            },
          });
        } else if (skillKey === 'sfdx-review-report-gen') {
          const llmOverride = this.settings ? await this.settings.resolveLlm() : undefined;
          const llm = await generateReview(this.config, {
            employeeName: manifest.name,
            personaIdentity: manifest.persona?.identity ?? manifest.name,
            communication: manifest.persona?.communication ?? '结论先行',
            mission: manifest.mission ?? '',
            prompt: ctx.task.input_json.prompt ?? '',
            extractedText: ctx.extractedText,
            missingFiles: ctx.missingFiles,
            duplicate: duplicateResult,
            roi: roiResult,
          }, llmOverride);
          ctx.totalTokens += llm.promptTokens + llm.completionTokens;
          ctx.totalCostCny = Math.round((ctx.totalCostCny + llm.costCny) * 1_000_000) / 1_000_000;
          const citations = ctx.fileExtractions
            .filter((f) => f.text)
            .map((f, i) => ({
              marker: `[${i + 1}]`,
              file: f.name,
              excerpt: f.text.slice(0, 120),
            }));
          const deliverable: Deliverable = {
            id: randomUUID(),
            kind: 'markdown',
            title: 'SF/DX 课题初审意见书',
            content: llm.content,
            citations,
            stepRef: step.skill,
          };
          ctx.deliverables.push(deliverable);
          const sourceCount = ctx.fileExtractions.filter((f) => f.text).length;
          const reviewEvidence: Evidence = {
            summary: `基于 ${sourceCount} 份材料、${duplicateResult.matches.length} 条查重结果与 ROI 校验生成意见书`,
            basis: [
              `读取材料：${sourceCount} 份${ctx.missingFiles.length ? `（缺失 ${ctx.missingFiles.length} 份）` : ''}`,
              `历史查重：${duplicateResult.matches.length} 条相似课题`,
              `ROI 校验：${roiResult.passed ? '通过' : '未通过'}`,
              `输出正文：${llm.content.length} 字符`,
            ],
            confidence: llm.mock ? 'medium' : 'high',
            citations,
          };
          await this.emitEvent(ctx.task, {
            eventType: 'skill_invoked',
            actorType: 'agent',
            skillRef: step.skill,
            payload: {
              title: '生成结构化初审意见书',
              status: 'success',
              deliverable,
              mock: llm.mock,
              model: llm.model,
              note: llm.note,
              evidence: reviewEvidence,
            },
            modelName: llm.model,
            promptTokens: llm.promptTokens,
            completionTokens: llm.completionTokens,
            costCny: llm.costCny,
          });
        } else {
          await this.emitEvent(ctx.task, {
            eventType: 'skill_invoked',
            actorType: 'agent',
            skillRef: step.skill,
            payload: { title: step.step, status: 'success', skipped: true },
          });
        }
      }

      if (await this.taskCancelled(task.id)) return;

      const budgetCheck = checkBudget(
        ctx.totalCostCny,
        manifest.boundaries?.budget_per_task_cny ?? 0,
      );
      if (!budgetCheck.allowed) {
        await this.guardBlocked(ctx, budgetCheck.code, budgetCheck.reason, 'budget');
        await this.finishTask(ctx, 'FAILED');
        return;
      }

      const highRisk = manifest.boundaries?.approval?.high_risk ?? [];
      const action = highRisk[0];
      if (action) {
        const gate = checkHighRisk(action, highRisk, manifest.boundaries?.write_policy ?? 'none');
        if (gate.requireApproval) {
          await this.suspendForApproval(ctx, action, {
            targetSystem: '内网课题系统',
            summary: ctx.deliverables[0]?.title ?? '初审意见',
            roiPassed: roiResult.passed,
            topDuplicate: duplicateResult.matches[0]?.projectCode ?? null,
          });
          return;
        }
      }

      // No approval required: simulate the intranet write-back and complete.
      await this.emitEvent(ctx.task, {
        eventType: 'tool_called',
        actorType: 'agent',
        skillRef: 'mcp:dify-workflow:writeback',
        payload: {
          tool: 'mcp:dify-workflow:writeback',
          title: '回写初审意见（无高风险动作）',
          status: 'success',
          simulated: true,
        },
      });
      await this.finishTask(ctx, 'COMPLETED');
    } catch (err) {
      await this.failTask(taskId, (err as Error).message);
    } finally {
      this.running.delete(taskId);
    }
  }

  private async runDocExtract(ctx: RunContext): Promise<void> {
    const files = ctx.task.input_json.inputFiles ?? [];
    const extractions: FileExtraction[] = [];
    const signature = (await this.mandateSignature(ctx.task)) ?? '';
    for (const file of files) {
      // 1) Prefer the user's online desktop device via WS local_tool_call.
      let wsError: string | undefined;
      try {
        const r = await this.hooks.callLocalTool(
          ctx.task.initiator_id,
          ctx.task.id,
          'local-filesystem.read',
          { path: file.path, name: file.name },
          signature,
          ctx.scope,
          this.config.localToolTimeoutMs,
        );
        const text = r.ok ? extractToolText(r.result) : '';
        if (text) {
          extractions.push({
            name: file.name,
            path: file.path,
            source: 'ws',
            chars: text.length,
            simulated: false,
            text,
          });
          continue;
        }
        wsError = r.error ?? 'local tool returned no text';
      } catch (err) {
        wsError = (err as Error).message;
      }
      // 2) Offline / timeout / guard-blocked: fall back to inline text, marked simulated.
      if (typeof file.text === 'string' && file.text.length > 0) {
        extractions.push({
          name: file.name,
          path: file.path,
          source: 'inline',
          chars: file.text.length,
          simulated: true,
          text: file.text,
          error: wsError,
        });
      } else {
        extractions.push({
          name: file.name,
          path: file.path,
          source: 'missing',
          chars: 0,
          simulated: true,
          error: wsError ?? '桌面端离线或超时，且未提供内联文本',
          text: '',
        });
      }
    }
    ctx.fileExtractions = extractions;
    ctx.missingFiles = extractions.filter((e) => !e.text).map((e) => e.name || e.path);
    ctx.extractedText = extractions
      .filter((e) => e.text)
      .map((e) => `### ${e.name}\n${e.text}`)
      .join('\n\n');
    const usedFallback = extractions.some((e) => e.source !== 'ws');
    const readable = extractions.filter((e) => e.text);
    const extractEvidence: Evidence = {
      summary: extractions.length
        ? `读取 ${extractions.length} 份材料，${readable.length} 份可用于分析${
            ctx.missingFiles.length ? `，${ctx.missingFiles.length} 份缺失` : ''
          }`
        : '本次任务未提供待分析材料',
      basis: extractions.map((e) =>
        e.text
          ? `${e.name || e.path}：${e.chars} 字符（${e.source === 'ws' ? '本地读取' : '内联文本兜底'}）`
          : `${e.name || e.path}：未读取到内容`,
      ),
      confidence: readable.length ? (usedFallback ? 'medium' : 'high') : 'low',
    };
    await this.emitEvent(ctx.task, {
      eventType: 'skill_invoked',
      actorType: 'agent',
      skillRef: 'local-doc-extract@1.1.0',
      payload: {
        title: '读取本地课题材料',
        status: extractions.length && extractions.every((e) => !e.text) ? 'failed' : 'success',
        simulated: usedFallback,
        files: extractions.map((e) => ({
          name: e.name,
          path: e.path,
          source: e.source,
          chars: e.chars,
          error: e.error,
        })),
        missing: ctx.missingFiles,
        note: usedFallback
          ? '桌面端不在线或未提供可用本地工具，已使用 inlineTexts 兜底并标注 simulated'
          : undefined,
        evidence: extractEvidence,
      },
    });
  }

  private async mandateSignature(task: TaskRow): Promise<string | null> {
    const res = await this.pool.query<{ signature: string }>(
      'SELECT signature FROM mandates WHERE id=$1',
      [task.mandate_id],
    );
    return res.rows[0]?.signature ?? null;
  }

  private async suspendForApproval(
    ctx: RunContext,
    actionName: string,
    payload: Record<string, unknown>,
  ): Promise<void> {
    const approver = await this.pool.query<{ id: string }>(
      `SELECT id FROM accounts
       WHERE status='active' AND department_id=$1 AND role IN ('dept_admin')
       ORDER BY role DESC, created_at LIMIT 1`,
      [ctx.task.department_id],
    );
    let approverId = approver.rows[0]?.id;
    if (!approverId) {
      const pa = await this.pool.query<{ id: string }>(
        `SELECT id FROM accounts WHERE status='active' AND role='platform_admin' ORDER BY created_at LIMIT 1`,
      );
      approverId = pa.rows[0]?.id;
    }
    if (!approverId) throw new Error('no approver available');

    const approvalId = randomUUID();
    const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
    const inserted = await this.pool.query<ApprovalRow>(
      `INSERT INTO approvals
         (id, task_id, mandate_id, requester_id, approver_id, action_name, action_payload,
          risk_level, status, version, expires_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,'high','PENDING',1,$8)
       RETURNING *`,
      [
        approvalId,
        ctx.task.id,
        ctx.task.mandate_id,
        ctx.task.initiator_id,
        approverId,
        actionName,
        JSON.stringify(payload),
        expiresAt,
      ],
    );
    const checkpoint = {
      cursor: 'WRITEBACK',
      deliverables: ctx.deliverables,
      actionName,
      actionPayload: payload,
      approvalId,
      totalTokens: ctx.totalTokens,
      totalCostCny: ctx.totalCostCny,
    };
    await this.pool.query(
      `UPDATE tasks SET status='SUSPENDED_WAITING_APPROVAL', suspend_checkpoint=$2,
         deliverables_json=$3, total_tokens=$4, total_cost_cny=$5
       WHERE id=$1`,
      [ctx.task.id, JSON.stringify(checkpoint), JSON.stringify(ctx.deliverables), ctx.totalTokens, ctx.totalCostCny],
    );
    const dto = mapApproval(inserted.rows[0]!);
    await this.emitEvent(ctx.task, {
      eventType: 'approval_requested',
      actorType: 'guard',
      payload: { approval: dto, reason: `高风险动作需审批：${actionName}` },
    });
    this.hooks.approvalNew(approverId, approvalId);
  }

  private async resumeTask(approvalId: string): Promise<void> {
    const approvalRes = await this.pool.query<ApprovalRow>('SELECT * FROM approvals WHERE id=$1', [approvalId]);
    const approval = approvalRes.rows[0];
    if (!approval || approval.status !== 'APPROVED') return;
    const task = await this.loadTask(approval.task_id);
    if (task.status !== 'RESUMING') return;

    const mandateRes = await this.pool.query<{
      scope_json: MandateScope;
      signature: string;
      status: 'active' | 'revoked' | 'expired';
    }>('SELECT scope_json, signature, status FROM mandates WHERE id=$1', [task.mandate_id]);
    const mandate = mandateRes.rows[0];
    const valid =
      mandate &&
      mandate.status === 'active' &&
      verifyMandateSignature(mandate.scope_json, mandate.signature, this.config.mandateHmacSecret) &&
      mandateIsActive(mandate.scope_json);
    if (!valid) {
      await this.pool.query(`UPDATE tasks SET status='FAILED', completed_at=NOW() WHERE id=$1`, [task.id]);
      await this.emitEvent(task, {
        eventType: 'error',
        actorType: 'guard',
        payload: { code: 'MANDATE_INVALID', message: '审批通过后 Mandate 校验失败，拒绝恢复执行' },
      });
      return;
    }

    const checkpoint = (task.suspend_checkpoint ?? {}) as {
      deliverables?: Deliverable[];
      actionName?: string;
      actionPayload?: Record<string, unknown>;
      totalTokens?: number;
      totalCostCny?: number;
    };
    const deliverables = checkpoint.deliverables ?? task.deliverables_json ?? [];
    await this.pool.query(
      `UPDATE tasks SET deliverables_json=$2, total_tokens=$3, total_cost_cny=$4 WHERE id=$1`,
      [
        task.id,
        JSON.stringify(deliverables),
        Number(checkpoint.totalTokens ?? task.total_tokens ?? 0),
        Number(checkpoint.totalCostCny ?? task.total_cost_cny ?? 0),
      ],
    );
    task.deliverables_json = deliverables;
    await this.emitEvent(task, {
      eventType: 'tool_called',
      actorType: 'agent',
      skillRef: 'mcp:dify-workflow:writeback',
      payload: {
        tool: 'mcp:dify-workflow:writeback',
        title: '回写初审意见',
        status: 'success',
        action: checkpoint.actionName,
        targetSystem: checkpoint.actionPayload?.targetSystem,
        mandateVerified: true,
        simulated: true,
      },
    });
    await this.finishTask(
      {
        task,
        deliverables,
        totalTokens: Number(checkpoint.totalTokens ?? task.total_tokens),
        totalCostCny: Number(checkpoint.totalCostCny ?? task.total_cost_cny),
      },
      'COMPLETED',
    );
  }

  private async finishTask(
    ctx: {
      task: Pick<TaskRow, 'id' | 'employee_version' | 'department_id'>;
      deliverables: Deliverable[];
      totalTokens: number;
      totalCostCny: number;
    },
    status: TaskStatus,
  ): Promise<void> {
    const task = ctx.task;
    await this.pool.query(
      `UPDATE tasks SET status=$2, completed_at=NOW(), deliverables_json=$3,
         total_tokens=$4, total_cost_cny=$5
       WHERE id=$1`,
      [
        task.id,
        status,
        JSON.stringify(ctx.deliverables),
        ctx.totalTokens,
        ctx.totalCostCny,
      ],
    );
    await this.emitEvent(task, {
      eventType: 'task_completed',
      actorType: 'system',
      payload: { status, totalTokens: ctx.totalTokens, totalCostCny: ctx.totalCostCny },
    });
  }

  private async guardBlocked(
    ctx: RunContext,
    code: string,
    reason: string,
    skillRef: string,
  ): Promise<void> {
    await this.emitEvent(ctx.task, {
      eventType: 'guard_blocked',
      actorType: 'guard',
      skillRef,
      payload: { code, reason, status: 'blocked' },
    });
  }

  private async failTask(taskId: string, message: string): Promise<void> {
    try {
      const task = await this.loadTask(taskId);
      if (['COMPLETED', 'REJECTED', 'CANCELLED'].includes(task.status)) return;
      await this.pool.query(`UPDATE tasks SET status='FAILED', completed_at=NOW() WHERE id=$1`, [taskId]);
      await this.emitEvent(task, {
        eventType: 'error',
        actorType: 'system',
        payload: { message, code: 'TASK_FAILED' },
      });
    } catch (err) {
      this.log.error({ taskId, error: (err as Error).message }, 'failed to record task failure');
    }
  }

  private async taskCancelled(taskId: string): Promise<boolean> {
    const res = await this.pool.query<{ status: TaskStatus }>('SELECT status FROM tasks WHERE id=$1', [taskId]);
    return res.rows[0]?.status === 'CANCELLED';
  }

  private async emitEvent(
    task: Pick<TaskRow, 'id' | 'employee_version' | 'department_id'>,
    input: {
      eventType: SessionEventType;
      actorType: 'agent' | 'user' | 'guard' | 'system';
      actorId?: string | null;
      skillRef?: string | null;
      payload?: Record<string, unknown>;
      modelName?: string | null;
      promptTokens?: number;
      completionTokens?: number;
      costCny?: number;
    },
  ): Promise<SessionEventRow> {
    const row = await appendSessionEvent(this.pool, {
      taskId: task.id,
      eventType: input.eventType,
      actorType: input.actorType,
      actorId: input.actorId ?? null,
      aiEmployeeVersion: task.employee_version,
      skillRef: input.skillRef ?? null,
      payload: input.payload ?? {},
      modelName: input.modelName ?? null,
      promptTokens: input.promptTokens ?? 0,
      completionTokens: input.completionTokens ?? 0,
      costCny: input.costCny ?? 0,
      departmentId: task.department_id,
    });
    this.bus.publish(task.id, toStreamEvent(row));
    return row;
  }

  private async loadTask(taskId: string): Promise<TaskRow> {
    const res = await this.pool.query<TaskRow>(
      `SELECT t.*, e.employee_key, e.name AS employee_name, e.version AS employee_version, e.manifest_json
       FROM tasks t JOIN ai_employees e ON e.id=t.ai_employee_id
       WHERE t.id=$1`,
      [taskId],
    );
    const row = res.rows[0];
    if (!row) throw notFound('任务不存在');
    return row;
  }

  private assertAccess(user: UserProfile, task: TaskRow): void {
    if (task.initiator_id === user.id) return;
    if (hasRole(user.role, 'platform_admin')) return;
    if (user.role === 'dept_admin' && task.department_id === user.departmentId) return;
    throw forbidden('无权访问该任务');
  }

  close(): void {
    this.bus.close();
  }
}
