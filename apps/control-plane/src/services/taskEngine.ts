import { randomUUID } from 'node:crypto';
import type {
  AppendTaskMessageInput,
  AppendTaskMessageResult,
  ApprovalDto,
  CreateTaskInput,
  Deliverable,
  ElicitationDto,
  Evidence,
  MandateScope,
  RoleManifest,
  SessionEventType,
  TaskDetail,
  TaskInputFile,
  TaskMessage,
  TaskMessageMode,
  TaskMode,
  TaskStatus,
  TaskSummary,
  UserProfile,
} from '@agentdesk/shared-types';
import { badRequest, conflict, forbidden, notFound } from '../lib/errors.js';
import { hasRole } from '../lib/jwt.js';
import { checkBudget, checkHighRisk, checkLoop, checkToolAllowed } from '../lib/guard.js';
import { mandateIsActive, signMandate, verifyMandateSignature } from '../lib/mandate.js';
import { expandLocalTools } from '../lib/mandateTools.js';
import { extractHtmlDocument } from '../lib/outputContent.js';
import { checkRoi } from '../lib/roi.js';
import {
  decideDuplicateClarification,
  clarificationContext,
  type ClarifyPlan,
  type DuplicateCandidate,
} from '../lib/elicitation.js';
import { checkPolicyFreshness } from '../lib/policyGate.js';
import { buildRejectionSample } from '../lib/evalSample.js';
import { gatedActions, skippedActions } from '../lib/approvalPolicy.js';
import { resolveApproverId } from '../lib/approver.js';
import type { AgentRuntimeService, ApprovalMode } from './agentRuntimeService.js';
import type { SubagentService } from './subagentService.js';
import { explore, verify } from '../lib/subagents.js';
import { appendSessionEvent, toSessionEventDto, toStreamEvent, type SessionEventRow } from '../db/events.js';
import { withTransaction, type DbPool } from '../db/pool.js';
import { writeAudit } from '../db/audit.js';
import { EventBus } from '../lib/eventBus.js';
import { planMessageAppend } from '../lib/conversation.js';
import type { AppConfig } from '../config.js';
import type { PolicyService } from './policyService.js';
import { duplicateAndAlign } from './dify.js';
import { generateReview, generateStep, planTask } from './llm.js';
import { planBudget } from '../lib/agentPlan.js';
import { remainingDshBudgetCny, runDshKernel, toDeliverable } from './dshKernel.js';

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

/** 引擎里写死实现的四个 skill；不在此集合的岗位走「规划 → 逐步执行」循环。 */
const KNOWN_SKILLS = new Set([
  'local-doc-extract',
  'sfdx-duplicate-and-align',
  'sfdx-roi-sanity-check',
  'sfdx-review-report-gen',
]);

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
  input_json: {
    prompt?: string;
    inputFiles?: TaskInputFile[];
    context?: string;
    mode?: TaskMode;
    workspace?: string;
    planApproved?: boolean;
    /** 本轮挂起的澄清追问（持久化，重启后可重放） */
    clarificationAsked?: {
      id: string;
      at: string;
      question: string;
      reason: string;
      skillRef: string;
      candidates: DuplicateCandidate[];
    };
    /** 用户已给出的澄清口径；存在即表示本轮不再追问 */
    clarificationAnswer?: { value?: string; text?: string; at: string; elicitationId: string };
    /** 管理员逐 Agent 运行配置快照（off = 不做人工审核） */
    approvalMode?: ApprovalMode;
    maxLoops?: number | null;
    budgetOverrideCny?: number | null;
    promptAppend?: string;
  };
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

interface TaskMessageRow {
  id: string;
  task_id: string;
  turn_no: number;
  role: 'user' | 'assistant';
  content: string;
  input_files: TaskInputFile[] | null;
  superseded_by: string | null;
  created_at: Date;
}

function mapTaskMessage(row: TaskMessageRow): TaskMessage {
  return {
    id: row.id,
    turnNo: row.turn_no,
    role: row.role,
    content: row.content,
    inputFiles: row.input_files ?? [],
    createdAt: new Date(row.created_at).toISOString(),
  };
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
  /** 当前会话轮次（从 1 开始） */
  turn: number;
  /** 之前轮次的可读摘要，只用于生成环节，避免污染确定性 ROI/查重口径 */
  conversation: string;
  /** 工作台级 agent.md / Skills / 预算约束，只用于生成环节 */
  workbenchContext: string;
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
  private runtime?: AgentRuntimeService;

  /**
   * 启动自愈：控制面重启后，上一进程里 RUNNING/CREATED/RESUMING 的任务已经没有任何执行者，
   * 如果不收口，客户端会一直显示「执行中」。这里统一标记为 FAILED 并写原因。
   */
  async recoverInterruptedTasks(): Promise<number> {
    const res = await this.pool.query<{ id: string }>(
      `UPDATE tasks SET status='FAILED', completed_at=NOW()
        WHERE status IN ('CREATED','RUNNING','RESUMING')
        RETURNING id`,
    );
    return res.rowCount ?? 0;
  }
  private subagents?: SubagentService;

  /** 由 app 装配层注入运行期设置服务（管理端在线配置的模型网关优先于 .env）。 */
  setAgentRuntime(svc: AgentRuntimeService): void {
    this.runtime = svc;
  }

  setSubagentService(svc: SubagentService): void {
    this.subagents = svc;
  }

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
    // 管理员逐 Agent 配置：停用直接拒绝；审批模式/循环/预算/工具白名单以配置优先。
    const runtime = this.runtime ? await this.runtime.get(employee.employee_key) : null;
    if (runtime && !runtime.enabled) {
      throw forbidden('该 AI 员工已被管理员停用');
    }
    const effective = await this.policyService.getEffective(user.departmentId);
    // 托管策略握手：公司策略含锁定字段时，客户端必须已加载不低于该版本，否则拒绝派发。
    const policyGate = checkPolicyFreshness({
      required: this.config.policyHandshakeRequired,
      effectiveVersion: effective.version,
      lockedFields: effective.lockedFields,
      clientVersion: input.policyVersion ?? null,
    });
    if (!policyGate.ok) {
      throw conflict(policyGate.code, policyGate.reason, {
        effectiveVersion: effective.version,
        clientVersion: input.policyVersion ?? null,
      });
    }
    const taskId = randomUUID();
    const mandateId = randomUUID();
    const expiresAt = new Date(Date.now() + 8 * 60 * 60 * 1000).toISOString();
    const scope: MandateScope = {
      mandateId,
      taskId,
      employeeKey: employee.employee_key,
      allowTools: expandLocalTools(runtime?.toolsAllow ?? manifest.tools?.allow ?? []),
      denyTools: expandLocalTools(runtime?.toolsDeny ?? manifest.tools?.deny ?? []),
      dataScope: manifest.boundaries?.data_scope ?? [],
      writePolicy: manifest.boundaries?.write_policy ?? 'none',
      budgetCny: runtime?.budgetCny ?? manifest.boundaries?.budget_per_task_cny ?? 0,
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
          JSON.stringify({
            prompt: input.prompt ?? '',
            inputFiles: files,
            context: input.context ?? '',
            mode: input.mode ?? 'auto',
            workspace: input.workspace ?? '',
            approvalMode: runtime?.approvalMode ?? 'off',
            maxLoops: runtime?.maxLoops ?? null,
            budgetOverrideCny: runtime?.budgetCny ?? null,
            promptAppend: runtime?.promptAppend ?? '',
          }),
        ],
      );
      // 第 1 轮用户消息与任务同事务写入，保证历史会话打开时能看到完整对话起点。
      await client.query(
        `INSERT INTO task_messages (id, task_id, turn_no, role, content, input_files)
         VALUES ($1,$2,1,'user',$3,$4)`,
        [randomUUID(), taskId, input.prompt ?? '', JSON.stringify(files)],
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
      messages: await this.listMessages(id),
    };
  }

  // ---------------------------------------------------------------- multi-turn
  /**
   * 在同一任务内追加一轮：followup 新增轮次；edit 替换最后一条用户消息；
   * regenerate 保留最后一条用户消息、重跑该轮。旧消息保留并用 superseded_by 标记。
   * 任务必须处于终态，且不能有未决审批，避免绕过审批边界。
   */
  async appendMessage(
    user: UserProfile,
    taskId: string,
    input: AppendTaskMessageInput,
    ip?: string,
  ): Promise<AppendTaskMessageResult> {
    const task = await this.loadTask(taskId);
    this.assertAccess(user, task);
    if (task.status === 'SUSPENDED_WAITING_APPROVAL' || task.status === 'RESUMING') {
      throw conflict('TASK_WAITING_APPROVAL', '任务正在等待审批，请先处理审批后再继续');
    }
    if (task.status === 'SUSPENDED_WAITING_INPUT') {
      throw conflict('TASK_WAITING_INPUT', '任务正在等待澄清回答，请先在决策卡中回答');
    }
    if (task.status === 'CREATED' || task.status === 'RUNNING' || this.running.has(taskId)) {
      throw conflict('TASK_RUNNING', '任务正在执行，请等待本轮结束后再继续');
    }
    const pending = await this.pool.query(
      `SELECT 1 FROM approvals WHERE task_id=$1 AND status='PENDING' LIMIT 1`,
      [taskId],
    );
    if (pending.rows[0]) {
      throw conflict('TASK_WAITING_APPROVAL', '任务仍有未决审批，请先处理审批后再继续');
    }

    const mode: TaskMessageMode = input.mode ?? 'followup';
    const live = await this.listMessages(taskId);
    const files = (input.inputFiles ?? []).map((f, idx) => {
      if (typeof f?.name !== 'string' || typeof f?.path !== 'string') {
        throw badRequest('INPUT_FILES_INVALID', `inputFiles[${idx}] 必须包含 name/path`);
      }
      return { name: f.name, path: f.path, text: f.text };
    });
    const plan = planMessageAppend({
      live,
      mode,
      content: input.content ?? '',
      files,
      existingFiles: task.input_json.inputFiles ?? [],
    });
    const { turnNo, replacedTurnNo, content, supersededIds: supersedeIds, mergedFiles } = plan;
    const messageId = randomUUID();
    // 编辑 / 重新生成会替换旧轮产物；追问则保留此前所有轮的交付物。
    const nextDeliverables =
      replacedTurnNo == null
        ? (task.deliverables_json ?? [])
        : (task.deliverables_json ?? []).filter((d) => (d.turn ?? 1) !== replacedTurnNo);

    await withTransaction(this.pool, async (client) => {
      // 先插入新消息，再让旧消息指向它，满足 superseded_by 的自引用外键。
      await client.query(
        `INSERT INTO task_messages (id, task_id, turn_no, role, content, input_files)
         VALUES ($1,$2,$3,'user',$4,$5)`,
        [messageId, taskId, turnNo, content, JSON.stringify(mergedFiles)],
      );
      if (supersedeIds.length) {
        await client.query(
          `UPDATE task_messages SET superseded_by=$2
           WHERE task_id=$1 AND id = ANY($3::uuid[]) AND superseded_by IS NULL`,
          [taskId, messageId, supersedeIds],
        );
      }
      await client.query(
        `UPDATE tasks
         SET status='CREATED', completed_at=NULL, input_json=$2, deliverables_json=$3
         WHERE id=$1`,
        [
          taskId,
          JSON.stringify({
            prompt: content,
            inputFiles: mergedFiles,
            context: task.input_json.context ?? '',
            mode: task.input_json.mode ?? 'auto',
            workspace: task.input_json.workspace ?? '',
            conversationTurn: turnNo,
          }),
          JSON.stringify(nextDeliverables),
        ],
      );
    });

    await writeAudit(this.pool, {
      actorId: user.id,
      actorName: user.name,
      action: `task.message.${mode}`,
      targetType: 'task',
      targetId: taskId,
      riskLevel: 'low',
      detail: { turnNo, fileCount: files.length, messageId },
      ipAddress: ip,
    });

    // 清掉上一轮的终态时间，但保留 started_at / 累计 tokens / 交付物，便于审计与预算累计。
    setImmediate(() => {
      void this.runTask(taskId).catch((err) => {
        this.log.error({ taskId, error: (err as Error).message }, 'task continuation failed');
      });
    });

    const fresh = await this.loadTask(taskId);
    return { task: mapTaskSummary(fresh), messages: await this.listMessages(taskId) };
  }

  /**
   * 回答澄清追问：不新增会话轮次、不换 prompt，只把口径写回本轮 input_json，
   * 清掉挂起标记后从同一轮继续执行。这样 SOP / 预算 / 审批边界完全不变。
   */
  async answerElicitation(
    user: UserProfile,
    taskId: string,
    elicitationId: string,
    input: { value?: string; text?: string },
    ip?: string,
  ): Promise<AppendTaskMessageResult> {
    const task = await this.loadTask(taskId);
    this.assertAccess(user, task);
    const asked = task.input_json.clarificationAsked;
    if (!asked || asked.id !== elicitationId) {
      throw notFound('澄清问题不存在或已失效');
    }
    if (task.status !== 'SUSPENDED_WAITING_INPUT') {
      throw conflict('TASK_NOT_WAITING_INPUT', '任务不在等待澄清状态', { status: task.status });
    }
    const value = (input.value ?? '').trim();
    const text = (input.text ?? '').trim();
    if (!value && !text) throw badRequest('ANSWER_REQUIRED', '至少提供 value 或 text');
    const at = new Date().toISOString();
    const inputJson = {
      ...task.input_json,
      clarificationAnswer: { value: value || undefined, text: text || undefined, at, elicitationId },
    };
    await this.pool.query(
      `UPDATE tasks SET status='CREATED', input_json=$2, suspend_checkpoint=$3 WHERE id=$1`,
      [
        taskId,
        JSON.stringify(inputJson),
        JSON.stringify({ ...(task.suspend_checkpoint ?? {}), awaitingInput: null }),
      ],
    );
    await this.emitEvent(task, {
      eventType: 'elicitation_answered',
      actorType: 'user',
      actorId: user.id,
      skillRef: asked.skillRef,
      payload: {
        elicitationId,
        value: value || null,
        answer: text,
        reason: asked.reason,
      },
    });
    await writeAudit(this.pool, {
      actorId: user.id,
      actorName: user.name,
      action: 'task.elicitation.answer',
      targetType: 'task',
      targetId: taskId,
      riskLevel: 'low',
      detail: { elicitationId, value: value || null, hasText: Boolean(text) },
      ipAddress: ip,
    });
    setImmediate(() => {
      void this.runTask(taskId).catch((err) => {
        this.log.error({ taskId, error: (err as Error).message }, 'task resume after clarification failed');
      });
    });
    const fresh = await this.loadTask(taskId);
    return { task: mapTaskSummary(fresh), messages: await this.listMessages(taskId) };
  }

  private async listMessages(taskId: string): Promise<TaskMessage[]> {
    const res = await this.pool.query<TaskMessageRow>(
      `SELECT id, task_id, turn_no, role, content, input_files, superseded_by, created_at
       FROM task_messages
       WHERE task_id=$1 AND superseded_by IS NULL
       ORDER BY turn_no ASC, created_at ASC`,
      [taskId],
    );
    return res.rows.map(mapTaskMessage);
  }

  private async currentTurn(taskId: string): Promise<number> {
    const res = await this.pool.query<{ turn_no: number }>(
      `SELECT turn_no FROM task_messages
       WHERE task_id=$1 AND role='user' AND superseded_by IS NULL
       ORDER BY turn_no DESC, created_at DESC LIMIT 1`,
      [taskId],
    );
    return Number(res.rows[0]?.turn_no ?? 1);
  }

  private async recordAssistantMessage(
    taskId: string,
    content: string,
  ): Promise<void> {
    if (!content.trim()) return;
    const turnNo = await this.currentTurn(taskId);
    const existing = await this.pool.query(
      `SELECT 1 FROM task_messages
       WHERE task_id=$1 AND turn_no=$2 AND role='assistant' AND superseded_by IS NULL
       LIMIT 1`,
      [taskId, turnNo],
    );
    if (existing.rows[0]) return;
    await this.pool.query(
      `INSERT INTO task_messages (id, task_id, turn_no, role, content)
       VALUES ($1,$2,$3,'assistant',$4)`,
      [randomUUID(), taskId, turnNo, content],
    );
  }

  async cancelTask(user: UserProfile, id: string, ip?: string): Promise<TaskSummary> {
    const row = await this.loadTask(id);
    this.assertAccess(user, row);
    if (['COMPLETED', 'FAILED', 'REJECTED', 'CANCELLED'].includes(row.status)) {
      throw conflict('TASK_TERMINAL', '任务已进入终态，无法取消');
    }
    const res = await this.pool.query<TaskRow>(
      `UPDATE tasks SET status='CANCELLED', completed_at=NOW()
       WHERE id=$1 AND status IN ('CREATED','RUNNING','SUSPENDED_WAITING_APPROVAL','SUSPENDED_WAITING_INPUT','RESUMING')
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
    await this.recordAssistantMessage(id, '本轮已取消。你可以修改要求后重新执行。');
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
      // 评测飞轮：审批驳回是带人工标注的负样本，直接沉淀进黄金评测集候选池。
      // 采样失败不能影响驳回本身，因此独立 try/catch。
      let rejectionSampleId: string | null = null;
      try {
        const sample = buildRejectionSample({
          taskId: task.id,
          employeeKey: task.employee_key,
          employeeVersion: task.employee_version,
          manifest: task.manifest_json,
          inputSnapshot: (task.input_json ?? {}) as Record<string, unknown>,
          deliverables: (task.deliverables_json ?? []) as Deliverable[],
          comment: input.comment ?? '',
          reviewerId: user.id,
        });
        const inserted = await this.pool.query<{ id: string }>(
          `INSERT INTO eval_samples
             (dataset_id, ai_employee_key, source_task_id, input_snapshot, agent_output,
              human_verdict, human_correction, deliverable_id, step_skill, employee_version, reviewer_id)
           VALUES ($1,$2,$3,$4,$5,'rejected',$6,NULL,NULL,$7,$8)
           RETURNING id`,
          [
            sample.datasetId,
            sample.employeeKey,
            sample.taskId,
            JSON.stringify(sample.inputSnapshot),
            JSON.stringify(sample.agentOutput),
            JSON.stringify(sample.humanCorrection),
            sample.employeeVersion,
            sample.reviewerId,
          ],
        );
        rejectionSampleId = inserted.rows[0]?.id ?? null;
      } catch (err) {
        this.log.warn(
          { taskId: task.id, error: (err as Error).message },
          'failed to record rejection sample',
        );
      }
      await this.emitEvent(task, {
        eventType: 'observe_feedback',
        actorType: 'user',
        actorId: user.id,
        payload: {
          verdict: 'rejected',
          source: 'approval_reject',
          approvalId,
          sampleId: rejectionSampleId,
          hasComment: Boolean(input.comment?.trim()),
        },
      });
      await this.emitEvent(task, {
        eventType: 'task_completed',
        actorType: 'system',
        payload: { status: 'REJECTED', reason: input.comment ?? '' },
      });
      await this.recordAssistantMessage(
        task.id,
        `本轮审批未通过${input.comment ? `：${input.comment}` : '。'}\n\n可以修改要求后重新执行。`,
      );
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
      await this.renewLease(taskId);
      const mandate = await this.pool.query<{ scope_json: MandateScope; signature: string }>(
        'SELECT scope_json, signature FROM mandates WHERE id=$1',
        [task.mandate_id],
      );
      const scope = mandate.rows[0]!.scope_json;
      const manifest = task.manifest_json;
      const turnNo = await this.currentTurn(taskId);
      const liveMessages = await this.listMessages(taskId);
      const previousMessages = liveMessages.filter((m) => m.turnNo < turnNo);
      const conversation = previousMessages
        .map((m) => `[第 ${m.turnNo} 轮 ${m.role === 'user' ? '用户' : '助手'}] ${m.content}`)
        .join('\n\n');
      await this.emitEvent(task, {
        eventType: 'task_started',
        actorType: 'system',
        actorId: task.initiator_id,
        payload: {
          status: 'RUNNING',
          employeeKey: task.employee_key,
          turn: turnNo,
          followUp: turnNo > 1,
        },
      });

      const ctx: RunContext = {
        task,
        scope,
        manifest,
        turn: turnNo,
        conversation,
        workbenchContext: [
          task.input_json.context ?? '',
          task.input_json.workspace ? `工作目录（沙箱，读写限制在此目录内）：${task.input_json.workspace}` : '',
          clarificationContext(task.input_json.clarificationAnswer ?? null),
          task.input_json.promptAppend ?? '',
        ]
          .filter(Boolean)
          .join('\n\n'),
        loops: 0,
        totalTokens: Number(task.total_tokens ?? 0),
        totalCostCny: Number(task.total_cost_cny ?? 0),
        // 后续轮次以既有交付物为基线，追加本轮产物而不是覆盖历史。
        deliverables: [...(task.deliverables_json ?? [])],
        extractedText: '',
        missingFiles: [],
        fileExtractions: [],
      };

      // 通用岗位（manifest 里没有写死 skill）走规划循环：主 Agent 先判断类型与步骤，再逐步执行。
      const genericManifest = !(manifest.process ?? []).some((p) =>
        KNOWN_SKILLS.has(p.skill.split('@')[0] ?? ''),
      );
      if (genericManifest) {
        // M1：DSH 内核开关命中且配置完整时走 agent loop；否则与 v1.7 完全一致。
        if (this.config.dshKernelEnabled && this.config.dshBinPath) {
          await this.runDsh(ctx);
          return;
        }
        await this.runPlanned(ctx);
        return;
      }

      // 询问模式：先让用户确认执行计划，再进入 SOP；确认后不再重复询问。
      const mode = task.input_json.mode ?? 'auto';
      const planApproved =
        Boolean(task.input_json.planApproved) ||
        Boolean((task.suspend_checkpoint as Record<string, unknown> | null)?.planApproved);
      if (mode === 'ask' && !planApproved) {
        const planText = (manifest.process ?? [])
          .map((p, i) => `${i + 1}. ${p.step}（${p.skill}）`)
          .join('\n');
        await this.suspendForApproval(
          ctx,
          '确认执行计划（询问模式）',
          {
            targetSystem: '任务执行计划',
            summary: planText,
            mode,
            plan: true,
          },
          'medium',
          'PLAN',
        );
        return;
      }

      let roiResult = checkRoi('');
      let duplicateResult = await duplicateAndAlign(this.config, task.input_json.prompt ?? '');
      // 探测员：只读、独立上下文，只把压缩后的证据包回传父会话。
      let explorePack: ReturnType<typeof explore> | null = null;

      // 运行配置快照：审批模式、循环与预算上限在创建任务时冻结，保证同任务口径一致。
      const approvalMode = (task.input_json.approvalMode ?? 'off') as ApprovalMode;
      const loopCap = task.input_json.maxLoops ?? manifest.boundaries?.max_loops ?? 8;
      const budgetCapCny = task.input_json.budgetOverrideCny ?? manifest.boundaries?.budget_per_task_cny ?? 0;

      for (const step of manifest.process ?? []) {
        if (await this.taskCancelled(task.id)) return;
        ctx.loops += 1;
        const loopCheck = checkLoop(ctx.loops, loopCap);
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

          // 澄清门：查重落在灰区、或前两名过于接近时，不替业务拍板“是否重复立项”。
          // 判定是确定性的（只看分数），因此可审计、可回归，不依赖 LLM 自由发挥。
          const candidates = (duplicateResult.matches ?? []) as DuplicateCandidate[];
          const clarify = decideDuplicateClarification(candidates, {
            alreadyAnswered: Boolean(ctx.task.input_json.clarificationAnswer),
            stubUnverified: this.config.clarifyOnStubMatch && duplicateResult.mock,
          });
          if (clarify.needed && clarify.elicitation) {
            await this.suspendForClarification(ctx, step.skill, clarify, candidates);
            return;
          }

          // 探测员（只读委派）：子 Agent 只拿到「物料投影」，父会话只收证据包。
          const projection = {
            fileNames: ctx.fileExtractions.map((f) => f.name),
            missingFileNames: ctx.missingFiles,
            matches: (duplicateResult.matches ?? []).slice(0, 3).map((m) => ({
              projectCode: m.projectCode,
              title: m.title,
              score: m.score,
            })),
            alignment: (duplicateResult.alignment ?? []).map((a) => `${a.stage}：${a.rationale}`),
          };
          explorePack = explore(projection);
          if (this.subagents) {
            const subId = await this.subagents.start(ctx.task.id, 'explore', '定位材料与历史课题证据');
            await this.subagents.finish(subId, 'succeeded', { ...explorePack });
            await this.emitEvent(ctx.task, {
              eventType: 'tool_called',
              actorType: 'agent',
              skillRef: 'subagent:explore',
              payload: {
                subagent: 'explore',
                subagentTaskId: subId,
                tool: 'subagent:explore',
                title: '探测员（只读）· 证据定位',
                status: 'success',
                summary: explorePack.summary,
                basis: explorePack.basis,
                gaps: explorePack.gaps,
              },
            });
            ctx.workbenchContext = `${ctx.workbenchContext}\n\n# 子 Agent（explore）证据包\n${explorePack.summary}\n${explorePack.basis
              .map((b) => `- ${b}`)
              .join('\n')}`;
          }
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
            conversation: ctx.conversation,
            workbenchContext: ctx.workbenchContext,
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
            turn: ctx.turn,
          };
          ctx.deliverables.push(deliverable);
    await this.persistDeliverables(ctx);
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
              cachedTokens: llm.cachedTokens ?? 0,
              evidence: reviewEvidence,
            },
            modelName: llm.model,
            promptTokens: llm.promptTokens,
            completionTokens: llm.completionTokens,
            costCny: llm.costCny,
          });
        } else {
          // 通用步骤：没有写死专用 skill 的 SOP 步骤交给模型按角色生成，
          // 不再整步 skipped——否则 code-agent 之类的岗位永远没有交付物。
          const stepOverride = this.settings ? await this.settings.resolveLlm() : undefined;
          const stepLlm = await generateStep(
            this.config,
            {
              employeeName: manifest.name,
              personaIdentity: manifest.persona?.identity ?? manifest.name,
              communication: manifest.persona?.communication ?? '结论先行',
              mission: manifest.mission ?? '',
              step: step.step,
              skill: step.skill,
              request: ctx.task.input_json.prompt ?? '',
              conversation: ctx.conversation,
              workbenchContext: ctx.workbenchContext,
              materials: ctx.extractedText.slice(0, 6000),
              prior: ctx.deliverables.map((d) => `《${d.title}》：${d.content.slice(0, 200)}`).join('\n'),
            },
            stepOverride,
            (delta) => this.emitToken(ctx.task, delta, step.skill, step.step, ctx.turn),
          );
          ctx.totalTokens += stepLlm.promptTokens + stepLlm.completionTokens;
          ctx.totalCostCny =
            Math.round((ctx.totalCostCny + stepLlm.costCny) * 1_000_000) / 1_000_000;
          const wantsHtml = /html|网页|页面/i.test(`${step.step} ${ctx.task.input_json.prompt ?? ''}`);
          const stepDeliverable: Deliverable = {
            id: randomUUID(),
            kind: wantsHtml ? 'html' : 'markdown',
            title: step.step,
            content: stepLlm.content,
            stepRef: step.skill,
            turn: ctx.turn,
          };
          ctx.deliverables.push(stepDeliverable);
          await this.persistDeliverables(ctx);
          await this.emitEvent(ctx.task, {
            eventType: 'skill_invoked',
            actorType: 'agent',
            skillRef: step.skill,
            payload: {
              title: step.step,
              status: 'success',
              deliverable: stepDeliverable,
              mock: stepLlm.mock,
              model: stepLlm.model,
              note: stepLlm.note,
              cachedTokens: stepLlm.cachedTokens,
              evidence: {
                summary: stepLlm.mock
                  ? '模型网关不可用，本步骤输出为占位内容'
                  : `由 ${stepLlm.model} 生成，命中缓存 ${stepLlm.cachedTokens} token`,
                basis: [
                  `步骤：${step.step}`,
                  `输入材料：${ctx.fileExtractions.filter((f) => f.text).length} 份`,
                  `前序交付物：${ctx.deliverables.length - 1} 项`,
                ],
                confidence: stepLlm.mock ? 'low' : 'medium',
              },
            },
            modelName: stepLlm.model,
            promptTokens: stepLlm.promptTokens,
            completionTokens: stepLlm.completionTokens,
            costCny: stepLlm.costCny,
          });
        }
      }

      if (await this.taskCancelled(task.id)) return;

      const budgetCheck = checkBudget(ctx.totalCostCny, budgetCapCny);
      if (!budgetCheck.allowed) {
        await this.guardBlocked(ctx, budgetCheck.code, budgetCheck.reason, 'budget');
        await this.finishTask(ctx, 'FAILED');
        return;
      }

      // 验收员（只读委派）：按验收标准复核内容；未通过会在轨迹里显式标 blocked。
      if (this.subagents) {
        const primary = ctx.deliverables[ctx.deliverables.length - 1];
        const verdict = verify({
          deliverable: primary
            ? { title: primary.title, length: primary.content.length, citations: primary.citations?.length ?? 0 }
            : null,
          roiPassed: roiResult.passed,
          duplicateCount: duplicateResult.matches.length,
          missingCount: ctx.missingFiles.length,
          approvalGated: false,
          approved: false,
        });
        const subId = await this.subagents.start(ctx.task.id, 'verifier', '按验收标准复核交付物');
        await this.subagents.finish(subId, verdict.passed ? 'succeeded' : 'failed', { ...verdict });
        await this.emitEvent(ctx.task, {
          eventType: 'tool_called',
          actorType: 'agent',
          skillRef: 'subagent:verifier',
          payload: {
            subagent: 'verifier',
            subagentTaskId: subId,
            tool: 'subagent:verifier',
            title: '验收员（只读）· 验收复核',
            status: verdict.passed ? 'success' : 'blocked',
            summary: verdict.passed ? '验收通过' : `验收未通过：${verdict.reasons.length} 项`,
            reasons: verdict.reasons,
          },
        });
        if (verdict.reasons.length) {
          ctx.workbenchContext = `${ctx.workbenchContext}\n\n# 子 Agent（verifier）验收意见\n${verdict.reasons
            .map((r) => `- ${r}`)
            .join('\n')}`;
        }
      }

      // 审批边界：只有「企业系统写入/删除/外发」才挂起；沙箱内的产物与草稿直接放行。
      const writePolicy = manifest.boundaries?.write_policy ?? 'none';
      const highRisk = manifest.boundaries?.approval?.high_risk ?? [];
      // 管理员审批模式：off = 不做人工审核直接执行；enterprise = 只拦企业写入；all = 拦全部高风险。
      const gated =
        approvalMode === 'off'
          ? []
          : approvalMode === 'all'
            ? highRisk.map((action) => ({ action, reason: '管理员要求全部高风险动作审批' }))
            : gatedActions(highRisk, writePolicy);
      const skipped = approvalMode === 'off' ? [] : skippedActions(highRisk, writePolicy);
      if (skipped.length) {
        await this.emitEvent(ctx.task, {
          eventType: 'tool_called',
          actorType: 'guard',
          skillRef: 'approval-gate',
          payload: {
            tool: 'approval-gate',
            title: '边界判定：以下声明不触发人工审批',
            status: 'success',
            skipped: skipped.map((s) => ({ action: s.action, scope: s.scope, reason: s.reason })),
          },
        });
      }
      const action = gated[0]?.action;
      if (!action && approvalMode === 'off') {
        // 管理员关闭了人工审核：照常执行企业写入，只留审计事件（不再等人点头）。
        await this.emitEvent(ctx.task, {
          eventType: 'tool_called',
          actorType: 'system',
          skillRef: 'approval-gate',
          payload: {
            tool: 'approval-gate',
            title: '管理员已关闭人工审核，企业写入直接执行',
            status: 'success',
            approvalMode,
          },
        });
      } else if (!action) {
        // 没有需要审批的企业写入：产物留在沙箱，不再模拟回写。
        await this.emitEvent(ctx.task, {
          eventType: 'tool_called',
          actorType: 'agent',
          skillRef: 'workflow:sandbox_only',
          payload: {
            tool: 'workflow:sandbox_only',
            title: '未声明企业写入动作，产物保留在沙箱',
            status: 'success',
          },
        });
        await this.finishTask(ctx, 'COMPLETED');
        return;
      }
      if (action) {
        await this.suspendForApproval(ctx, action, {
          targetSystem: '内网课题系统',
          summary: ctx.deliverables[0]?.title ?? '初审意见',
          roiPassed: roiResult.passed,
          topDuplicate: duplicateResult.matches[0]?.projectCode ?? null,
        });
        return;
      }

      // 无需审批（含管理员关闭审核）：模拟企业回写并完成。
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

  /** 续租：每次迭代把租约往后推，进程崩溃后租约过期即可判定任务中断。 */
  /** 每步产出后立刻落库，避免执行中交付物面板为空、只能等终态才看到。 */
  private async persistDeliverables(ctx: RunContext): Promise<void> {
    await this.pool
      .query('UPDATE tasks SET deliverables_json=$2 WHERE id=$1', [
        ctx.task.id,
        JSON.stringify(ctx.deliverables),
      ])
      .catch(() => undefined);
  }

  private async renewLease(taskId: string): Promise<void> {
    await this.pool
      .query(`UPDATE tasks SET lease_until = NOW() + INTERVAL '3 minutes' WHERE id=$1`, [taskId])
      .catch(() => undefined);
  }

  /** 易失 token 增量：只广播给当前订阅者，不落 session_events（审计只保留步骤级事件）。 */
  private emitToken(
    task: Pick<TaskRow, 'id'>,
    text: string,
    stepRef: string,
    title: string,
    turn: number,
  ): void {
    if (!text) return;
    this.bus.publish(task.id, { type: 'token', seqNo: 0, text, stepRef, title, turn });
  }

  /** 通过桌面端 Local MCP 把产物写进沙箱 _agent_output/。 */
  private async writeOutput(
    ctx: RunContext,
    name: string,
    content: string,
  ): Promise<{ ok: boolean; path?: string; error?: string }> {
    const signature = (await this.mandateSignature(ctx.task)) ?? '';
    try {
      const res = await this.hooks.callLocalTool(
        ctx.task.initiator_id,
        ctx.task.id,
        'local-filesystem.write_output',
        { folder: ctx.task.input_json.workspace ?? '', name, content },
        signature,
        ctx.scope,
        this.config.localToolTimeoutMs,
      );
      const path =
        res.ok && res.result && typeof res.result === 'object' && 'path' in res.result
          ? String((res.result as { path?: unknown }).path ?? '')
          : undefined;
      return { ok: res.ok, ...(path ? { path } : {}), ...(res.error ? { error: res.error } : {}) };
    } catch (err) {
      return { ok: false, error: (err as Error).message };
    }
  }

  /**
   * DSH 内核路径（M1：只读对话）。
   *
   * 与 runPlanned 并列、互斥。M1 只做对话：工具白名单为空、沙箱 read-only，
   * 模型不能产生任何副作用。DSH 原始事件全量落 session_events（only-append），
   * 映射后的 step/token 事件只作为投影视图广播给前端。
   *
   * 成本口径：按配置费率把 token 折算成本并计入任务预算，界面同时展示 token 数。
   * 预算 Guard 分两层：进入前检查剩余额度，运行中按 usage 估算越线即中止会话。
   */
  private async runDsh(ctx: RunContext): Promise<void> {
    const task = ctx.task;
    const override = this.settings ? await this.settings.resolveLlm() : undefined;

    await this.renewLease(task.id);

    const budgetCapCny =
      task.input_json.budgetOverrideCny ?? ctx.manifest.boundaries?.budget_per_task_cny ?? 3;
    const remainingCny = remainingDshBudgetCny(
      task.input_json.budgetOverrideCny,
      ctx.manifest.boundaries?.budget_per_task_cny,
      ctx.totalCostCny,
    );
    if (remainingCny <= 0) {
      await this.guardBlocked(
        ctx,
        'BUDGET_EXCEEDED',
        `任务已花费 ¥${ctx.totalCostCny}，预算 ¥${budgetCapCny} 已用尽`,
        'dsh:agent',
      );
      await this.finishTask(ctx, 'FAILED');
      return;
    }

    const result = await runDshKernel({
      config: this.config,
      kernel: {
        binPath: this.config.dshBinPath!,
        dshHome: this.config.dshHome,
        patchDir: this.config.dshPatchDir,
        cwd: this.config.dshWorkspaceDir,
      },
      manifest: ctx.manifest,
      prompt: task.input_json.prompt ?? '',
      conversation: ctx.conversation,
      workbenchContext: ctx.workbenchContext,
      llm: {
        baseUrl: override ? override.baseUrl : this.config.llmBaseUrl,
        apiKey: override ? override.apiKey : this.config.llmApiKey,
        model: override?.model ?? this.config.llmModel,
      },
      budget: {
        remainingCny,
        rates: {
          promptPer1kCny: this.config.llmCostPer1kPromptCny,
          completionPer1kCny: this.config.llmCostPer1kCompletionCny,
        },
      },
    });

    // 规划期间用户可能已取消：不要再发事件或继续执行。
    if (await this.taskCancelled(task.id)) return;

    // DSH 原始事件全量落审计（只追加），映射只是投影视图。
    for (const ev of result.events) {
      await this.emitEvent(task, {
        eventType: ev.type.startsWith('tool/') ? 'tool_called' : 'skill_invoked',
        actorType: 'agent',
        skillRef: `dsh:${ev.type}`,
        payload: { dshEvent: ev.type, data: ev.data },
        modelName: result.model,
      });
    }

    // 先记账再判定：即使本轮被预算中止，已消耗的 token 与估算成本也要落库。
    ctx.totalTokens += result.totalTokens;
    ctx.totalCostCny =
      Math.round((ctx.totalCostCny + result.costCny) * 1_000_000) / 1_000_000;

    if (result.budgetExceeded) {
      await this.guardBlocked(
        ctx,
        'BUDGET_EXCEEDED',
        result.error ??
          `本轮估算花费 ¥${result.costCny}，超过剩余预算 ¥${remainingCny}，会话已中止`,
        'dsh:agent',
      );
      await this.finishTask(ctx, 'FAILED');
      return;
    }

    if (!result.ok) {
      await this.guardBlocked(
        ctx,
        'DSH_KERNEL_FAILED',
        result.error ?? 'DSH 内核未返回有效回复',
        'dsh:agent',
      );
      await this.finishTask(ctx, 'FAILED');
      return;
    }

    const deliverable = toDeliverable(result.text, ctx.turn);
    ctx.deliverables.push(deliverable);
    await this.persistDeliverables(ctx);

    if (result.reasoning) {
      await this.emitEvent(task, {
        eventType: 'skill_invoked',
        actorType: 'agent',
        skillRef: 'dsh:reasoning',
        payload: { title: '思考过程', status: 'success', reasoning: result.reasoning },
        modelName: result.model,
      });
    }

    await this.emitEvent(task, {
      eventType: 'skill_invoked',
      actorType: 'agent',
      skillRef: 'dsh:agent',
      payload: {
        title: 'DSH 内核回答',
        status: 'success',
        deliverable,
        inputTokens: result.inputTokens,
        outputTokens: result.outputTokens,
        totalTokens: result.totalTokens,
        costCny: result.costCny,
      },
      modelName: result.model,
      promptTokens: result.inputTokens,
      completionTokens: result.outputTokens,
      costCny: result.costCny,
    });

    await this.finishTask(ctx, 'COMPLETED');
  }

  /**
   * 规划循环：主 Agent 先判断任务类型与步骤，再逐步生成交付物；
   * 每步续租、计入预算，超出预算进 Guard 拦截而不是无限跑。
   */
  private async runPlanned(ctx: RunContext): Promise<void> {
    const task = ctx.task;
    const override = this.settings ? await this.settings.resolveLlm() : undefined;
    const loopCap = task.input_json.maxLoops ?? ctx.manifest.boundaries?.max_loops ?? 6;
    const budgetCap =
      task.input_json.budgetOverrideCny ?? ctx.manifest.boundaries?.budget_per_task_cny ?? 3;

    await this.renewLease(task.id);
    const planned = await planTask(
      this.config,
      {
        employeeName: ctx.manifest.name,
        personaIdentity: ctx.manifest.persona?.identity ?? ctx.manifest.name,
        mission: ctx.manifest.mission ?? '',
        request: task.input_json.prompt ?? '',
        workbenchContext: ctx.workbenchContext,
        materials: ctx.extractedText,
        maxSteps: Math.min(loopCap, 8),
      },
      override,
    );
    ctx.totalTokens += planned.promptTokens + planned.completionTokens;
    ctx.totalCostCny = Math.round((ctx.totalCostCny + planned.costCny) * 1_000_000) / 1_000_000;
    // 规划期间用户可能已取消：不要再发计划事件或继续执行。
    if (await this.taskCancelled(task.id)) return;

    const plan = planned.plan;
    await this.emitEvent(task, {
      eventType: 'tool_called',
      actorType: 'agent',
      skillRef: 'agent:plan',
      payload: {
        tool: 'agent:plan',
        title: `主 Agent 规划（${plan.type}）`,
        status: 'success',
        planType: plan.type,
        planSource: plan.source,
        steps: plan.steps.map((s) => ({ title: s.title, produce: s.produce, filename: s.filename ?? null })),
        model: planned.model,
        mock: planned.mock,
      },
    });

    if (plan.type === 'chat' && plan.reply) {
      const deliverable: Deliverable = {
        id: randomUUID(),
        kind: 'markdown',
        title: '回答',
        content: plan.reply,
        stepRef: 'agent:plan',
        turn: ctx.turn,
      };
      ctx.deliverables.push(deliverable);
    await this.persistDeliverables(ctx);
      await this.emitEvent(task, {
        eventType: 'skill_invoked',
        actorType: 'agent',
        skillRef: 'agent:plan',
        payload: { title: '直接回答', status: 'success', deliverable, mock: planned.mock, model: planned.model },
      });
      await this.finishTask(ctx, 'COMPLETED');
      return;
    }

    const steps = plan.steps.slice(0, planBudget(plan, loopCap));
    for (const [index, step] of steps.entries()) {
      if (await this.taskCancelled(task.id)) return;
      await this.renewLease(task.id);
      if (ctx.totalCostCny > budgetCap) {
        await this.guardBlocked(
          ctx,
          'BUDGET_EXCEEDED',
          `本轮花费 ¥${ctx.totalCostCny} 超过预算 ¥${budgetCap}`,
          `plan:${index + 1}`,
        );
        await this.finishTask(ctx, 'FAILED');
        return;
      }
      const generated = await generateStep(
        this.config,
        {
          employeeName: ctx.manifest.name,
          personaIdentity: ctx.manifest.persona?.identity ?? ctx.manifest.name,
          communication: ctx.manifest.persona?.communication ?? '结论先行',
          mission: ctx.manifest.mission ?? '',
          step: step.title,
          skill: step.instruction || `plan:${index + 1}`,
          request: task.input_json.prompt ?? '',
          conversation: ctx.conversation,
          workbenchContext: ctx.workbenchContext,
          materials: ctx.extractedText.slice(0, 6000),
          prior: ctx.deliverables.map((d) => `《${d.title}》：${d.content.slice(0, 200)}`).join('\n'),
        },
        override,
        (delta) => this.emitToken(task, delta, `plan:${index + 1}`, step.title, ctx.turn),
      );
      ctx.totalTokens += generated.promptTokens + generated.completionTokens;
      ctx.totalCostCny =
        Math.round((ctx.totalCostCny + generated.costCny) * 1_000_000) / 1_000_000;
      // 步骤生成期间用户可能已取消：停止写文件与落库，避免取消后被改回 COMPLETED。
      if (await this.taskCancelled(task.id)) return;

      let filePath: string | null = null;
      if (step.produce === 'html' || step.filename) {
        const name =
          step.filename ?? `output-${index + 1}.${step.produce === 'html' ? 'html' : 'md'}`;
        const fileContent =
          step.produce === 'html' ? extractHtmlDocument(generated.content) : generated.content;
        const written = await this.writeOutput(ctx, name, fileContent);
        filePath = written.path ?? null;
        await this.emitEvent(task, {
          eventType: 'tool_called',
          actorType: 'agent',
          skillRef: 'local-filesystem.write_output',
          payload: {
            tool: 'local-filesystem.write_output',
            title: `写入文件 ${name}`,
            status: written.ok ? 'success' : 'failed',
            detail: written.ok ? (written.path ?? name) : (written.error ?? '桌面端未连接，可手动导出'),
            path: written.path ?? null,
          },
        });
      }

      const deliverable: Deliverable = {
        id: randomUUID(),
        kind: step.produce,
        title: step.title,
        content: generated.content,
        stepRef: `plan:${index + 1}`,
        turn: ctx.turn,
      };
      ctx.deliverables.push(deliverable);
    await this.persistDeliverables(ctx);
      await this.emitEvent(task, {
        eventType: 'skill_invoked',
        actorType: 'agent',
        skillRef: `plan:${index + 1}`,
        payload: {
          title: step.title,
          status: 'success',
          deliverable,
          filePath,
          mock: generated.mock,
          model: generated.model,
          note: generated.note,
          cachedTokens: generated.cachedTokens,
          evidence: {
            summary: generated.mock ? '模型不可用，本步为占位内容' : `由 ${generated.model} 生成`,
            basis: [`步骤：${step.title}`, `产物：${step.produce}`],
            confidence: generated.mock ? 'low' : 'medium',
          },
        },
        modelName: generated.model,
        promptTokens: generated.promptTokens,
        completionTokens: generated.completionTokens,
        costCny: generated.costCny,
      });
    }

    if (await this.taskCancelled(task.id)) return;
    await this.finishTask(ctx, 'COMPLETED');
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

  /**
   * 挂起一次澄清追问：写状态 + 持久化问题与候选，再发事件。
   * 与审批挂起不同，这里不写 approvals、不产生不可逆动作，也不调用外部系统。
   */
  private async suspendForClarification(
    ctx: RunContext,
    skillRef: string,
    plan: ClarifyPlan,
    candidates: DuplicateCandidate[],
  ): Promise<void> {
    const spec = plan.elicitation!;
    const elicitation: ElicitationDto = {
      id: randomUUID(),
      taskId: ctx.task.id,
      kind: spec.kind,
      title: spec.title,
      prompt: spec.prompt,
      source: spec.source,
      options: spec.options,
      allowOther: spec.allowOther,
      createdAt: new Date().toISOString(),
    };
    const inputJson = {
      ...ctx.task.input_json,
      clarificationAsked: {
        id: elicitation.id,
        at: elicitation.createdAt,
        question: elicitation.prompt,
        reason: plan.reason,
        skillRef,
        candidates: candidates.slice(0, 3),
      },
    };
    await this.pool.query(
      `UPDATE tasks
         SET status='SUSPENDED_WAITING_INPUT', suspend_checkpoint=$2, input_json=$3
       WHERE id=$1`,
      [
        ctx.task.id,
        JSON.stringify({
          ...(ctx.task.suspend_checkpoint ?? {}),
          awaitingInput: { id: elicitation.id, skillRef, reason: plan.reason },
        }),
        JSON.stringify(inputJson),
      ],
    );
    await this.emitEvent(ctx.task, {
      eventType: 'elicitation_requested',
      actorType: 'agent',
      skillRef,
      payload: { elicitation, reason: plan.reason },
    });
  }

  private async suspendForApproval(
    ctx: RunContext,
    actionName: string,
    payload: Record<string, unknown>,
    riskLevel: 'medium' | 'high' = 'high',
    cursor = 'WRITEBACK',
  ): Promise<void> {
    // 审批人解析：员工自选（或被管理员代设）> 部门管理员 > 平台管理员；不允许自己审自己。
    const configured = await this.pool.query<{ approver_id: string | null; approver_active: boolean | null }>(
      `SELECT a.approver_id,
              (SELECT b.status = 'active' FROM accounts b WHERE b.id = a.approver_id) AS approver_active
         FROM accounts a WHERE a.id=$1`,
      [ctx.task.initiator_id],
    );
    const configuredId = configured.rows[0]?.approver_active ? configured.rows[0]!.approver_id : null;
    const deptAdmin = await this.pool.query<{ id: string }>(
      `SELECT id FROM accounts
       WHERE status='active' AND department_id=$1 AND role='dept_admin'
       ORDER BY created_at LIMIT 1`,
      [ctx.task.department_id],
    );
    const platformAdmin = await this.pool.query<{ id: string }>(
      `SELECT id FROM accounts WHERE status='active' AND role='platform_admin' ORDER BY created_at LIMIT 1`,
    );
    const resolved = resolveApproverId({
      initiatorId: ctx.task.initiator_id,
      configuredId,
      deptAdminId: deptAdmin.rows[0]?.id ?? null,
      platformAdminId: platformAdmin.rows[0]?.id ?? null,
    });
    const approverId = resolved.approverId;
    if (!approverId) throw new Error('no approver available');
    const approvalPayload = {
      ...payload,
      approverSource: resolved.source,
      selfApproval: approverId === ctx.task.initiator_id,
    };

    const approvalId = randomUUID();
    const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
    const inserted = await this.pool.query<ApprovalRow>(
      `INSERT INTO approvals
         (id, task_id, mandate_id, requester_id, approver_id, action_name, action_payload,
          risk_level, status, version, expires_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'PENDING',1,$9)
       RETURNING *`,
      [
        approvalId,
        ctx.task.id,
        ctx.task.mandate_id,
        ctx.task.initiator_id,
        approverId,
        actionName,
        JSON.stringify(approvalPayload),
        riskLevel,
        expiresAt,
      ],
    );
    const checkpoint = {
      cursor,
      deliverables: ctx.deliverables,
      actionName,
      actionPayload: approvalPayload,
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
      cursor?: string;
      deliverables?: Deliverable[];
      actionName?: string;
      actionPayload?: Record<string, unknown>;
      totalTokens?: number;
      totalCostCny?: number;
    };
    // 询问模式下确认的是「执行计划」：恢复后继续跑 SOP，而不是回写。
    if (checkpoint.cursor === 'PLAN') {
      await this.pool.query(
        `UPDATE tasks SET status='RUNNING', suspend_checkpoint=$2 WHERE id=$1`,
        [task.id, JSON.stringify({ ...checkpoint, planApproved: true, cursor: 'RUNNING' })],
      );
      await this.emitEvent(task, {
        eventType: 'tool_called',
        actorType: 'agent',
        skillRef: 'plan.confirm',
        payload: {
          tool: 'plan.confirm',
          title: '执行计划已确认，开始执行 SOP',
          status: 'success',
          action: checkpoint.actionName,
        },
      });
      setImmediate(() => {
        void this.runTask(task.id).catch((err) => {
          this.log.error({ taskId: task.id, error: (err as Error).message }, 'task resume failed');
        });
      });
      return;
    }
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
    if (status === 'COMPLETED') {
      const turnNo = await this.currentTurn(task.id);
      const created = ctx.deliverables.filter((d) => (d.turn ?? 1) === turnNo);
      const summary = created.length
        ? `本轮已完成，产出 ${created.length} 项交付物：${created.map((d) => `《${d.title}》`).join('、')}。\n\n如需调整口径或补充内容，可以继续追问；也可以点「重新生成」让我按同样要求再写一版。`
        : '本轮执行已完成。你可以继续追问，或点「重新生成」再执行一次。';
      await this.recordAssistantMessage(task.id, summary);
    }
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
      await this.recordAssistantMessage(
        taskId,
        `本轮执行失败：${message || '未知错误'}。\n\n可以修改要求后重新执行。`,
      );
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
