// AgentDesk 三端共享契约（control-plane / admin-web / desktop-client）。
// 修改此文件须同步更新 docs/API_CONTRACT.md。

export type Role = 'employee' | 'dept_admin' | 'platform_admin';
export type Visibility = 'private' | 'department' | 'company';
export type AssetStatus = 'draft' | 'reviewing' | 'certified' | 'retired';
export type AcceptMode = 'off' | 'observe' | 'auto';
export type RiskLevel = 'low' | 'medium' | 'high';

export interface UserProfile {
  id: string;
  name: string;
  email: string;
  role: Role;
  departmentId: string;
  departmentName: string;
}
export interface LoginResponse {
  accessToken: string;
  user: UserProfile;
}

// ---------- 托管策略 ----------
export interface PolicyPayload {
  'llm.gatewayUrl'?: string;
  'llm.defaultModel'?: string;
  'cli.allowShell'?: boolean;
  'cli.allowlist'?: string[];
  'browser.domainAllowlist'?: string[];
  'bug.autoReport'?: boolean;
  'bug.autoRedact'?: boolean;
  'workspace.requireOutputDir'?: boolean;
  'update.channel'?: 'stable' | 'beta';
  [key: string]: unknown;
}
export interface EffectivePolicy {
  version: number;
  policy: PolicyPayload;
  /** 被公司强制锁定、客户端必须置灰的字段 */
  lockedFields: string[];
  /** 每个字段的来源层级，用于 UI 展示 */
  sources: Record<string, 'company' | 'department' | 'user'>;
}
export interface ManagedPolicyRecord {
  id: string;
  version: number;
  scopeType: 'company' | 'department';
  departmentId: string | null;
  policy: PolicyPayload;
  lockedFields: string[];
  isPublished: boolean;
  publishedAt: string | null;
  publishedByName?: string;
}

// ---------- OTA ----------
export type ReleaseStatus = 'draft' | 'rolling_out' | 'published' | 'rolled_back';
export interface OtaRelease {
  id: string;
  version: string;
  platform: string;
  channel: 'stable' | 'beta';
  releaseNotes: string;
  sha512: string;
  fileSizeBytes: number;
  isForceUpdate: boolean;
  rolloutPercentage: number;
  rolloutDeptIds: string[];
  status: ReleaseStatus;
  publishedAt: string | null;
  createdAt: string;
  installerName: string;
  blockmapName: string | null;
}

// ---------- 通知 ----------
export type NoticeDisplay = 'banner' | 'modal' | 'tray';
export interface BroadcastNotice {
  id: string;
  title: string;
  content: string;
  displayType: NoticeDisplay;
  severity: 'info' | 'warning' | 'critical';
  targetScope: 'all' | 'departments';
  targetDeptIds: string[];
  status: 'active' | 'recalled' | 'expired';
  publishedAt: string;
  recalledAt: string | null;
  expiresAt: string | null;
  deliveredCount?: number;
  readCount?: number;
  targetCount?: number;
}

// ---------- Bug ----------
export type BugSeverity = 'P0' | 'P1' | 'P2' | 'P3';
export type BugStatus = 'open' | 'triaging' | 'resolved' | 'ignored';
export interface BugReportInput {
  errorCode: string;
  errorMessage: string;
  stackTrace?: string;
  sourceProcess: 'main' | 'renderer' | 'local_mcp';
  severity?: BugSeverity;
  appVersion: string;
  osVersion?: string;
  taskId?: string;
  breadcrumbs: Array<{ ts: string; type: string; message: string }>;
}
export interface BugGroup {
  fingerprint: string;
  errorCode: string;
  sourceProcess: string;
  severity: BugSeverity;
  status: BugStatus;
  occurrences: number;
  affectedUsers: number;
  lastSeenAt: string;
  appVersions: string[];
  sampleId: string;
  errorMessage: string;
}
export interface BugDetail extends BugGroup {
  stackTrace: string | null;
  breadcrumbs: BugReportInput['breadcrumbs'];
  osVersion: string | null;
  githubIssueMarkdown: string;
}

// ---------- AI 员工 / Skill / 资产审核 ----------
export interface RoleManifest {
  id: string;
  name: string;
  version: string;
  owner: string;
  visibility: Visibility;
  status: AssetStatus;
  persona: { identity: string; communication: string };
  mission: string;
  process: Array<{ step: string; skill: string }>;
  deliverables: string[];
  success_metrics?: string[];
  tools: { allow: string[]; deny: string[] };
  boundaries: {
    max_loops: number;
    budget_per_task_cny: number;
    data_scope: string[];
    write_policy: 'none' | 'workspace_output_only' | 'approved_write';
    approval?: { high_risk?: string[] };
  };
  triggers?: Array<{ type: 'desktop_chat' | 'teams_mention' | 'schedule' | 'event'; cron?: string }>;
  eval?: { accept_mode?: AcceptMode; golden_dataset_id?: string };
}
export interface AiEmployeeSummary {
  id: string;
  employeeKey: string;
  version: string;
  name: string;
  visibility: Visibility;
  status: AssetStatus;
  acceptMode: AcceptMode;
  ownerName: string;
  departmentName: string;
  mission: string;
  isActiveRelease: boolean;
}
export interface AiEmployeeDetail extends AiEmployeeSummary {
  manifestYaml: string;
  manifest: RoleManifest;
}
export interface SkillSummary {
  id: string;
  skillKey: string;
  version: string;
  name: string;
  visibility: Visibility;
  status: AssetStatus;
  riskLevel: RiskLevel;
  securityScanStatus: 'pending' | 'passed' | 'failed';
  sourceLicense: string | null;
  requiredMcpKeys: string[];
  ownerName: string;
}
export interface AssetReview {
  id: string;
  assetType: 'ai_employee' | 'skill' | 'mcp_tool';
  assetId: string;
  assetName: string;
  assetVersion: string;
  targetVisibility: 'department' | 'company';
  submitterName: string;
  status: 'pending' | 'approved' | 'rejected';
  evalPassRate: number | null;
  securityScanStatus?: string;
  reviewComment: string | null;
  createdAt: string;
}
/** 插件：一组技能与连接器的打包，由管理员决定是否对全员开放。 */
export interface PluginSummary {
  pluginKey: string;
  name: string;
  description: string;
  category: string;
  /** 插件包含的技能（skillKey） */
  skillKeys: string[];
  /** 插件依赖的连接器（toolKey） */
  connectorKeys: string[];
  /** 管理员是否对全员开启（默认开启） */
  enabledForAll: boolean;
  /** 对当前用户是否可用 */
  enabled: boolean;
}

export interface McpToolRecord {
  id: string;
  toolKey: string;
  name: string;
  transportType: 'cloud_http' | 'local_stdio';
  riskLevel: RiskLevel;
  status: 'active' | 'deprecated' | 'disabled';
  endpointOrCmd: string;
  /** true 表示该连接器当前使用内置桩（未配置真实地址），UI 必须标注“模拟” */
  mock?: boolean;
}

/** 连接器 + 管理员「对全员开放」状态（默认开启）。 */
export interface ConnectorSummary extends McpToolRecord {
  enabledForAll: boolean;
}

// ---------- 任务 / 审批 / 事件 ----------
/** POST /api/tasks 的输入文件；text 为桌面端离线/超时时的内联文本兜底 */
export interface TaskInputFile {
  name: string;
  path: string;
  text?: string;
}
/** 任务自主度：询问=先确认计划再执行；自主=常规步骤直接执行；完全=沙箱内不再逐步询问（高风险仍需审批） */
export type TaskMode = 'ask' | 'auto' | 'full';

export interface CreateTaskInput {
  employeeKey: string;
  inputFiles: TaskInputFile[];
  prompt: string;
  /** 工作台级 agent.md / Skills / 预算约束；与用户消息分开保存，避免污染会话气泡 */
  context?: string;
  /** 本次任务的自主度；缺省 auto */
  mode?: TaskMode;
  /** 工作目录（沙箱）：任务只能在该目录内读写 */
  workspace?: string;
  /** 客户端已加载的托管策略版本；用于 `POLICY_HANDSHAKE_REQUIRED` 握手校验 */
  policyVersion?: number;
}
export type TaskStatus =
  | 'CREATED'
  | 'RUNNING'
  | 'SUSPENDED_WAITING_APPROVAL'
  /** 工具提出澄清追问，等待用户补充口径（非高风险审批） */
  | 'SUSPENDED_WAITING_INPUT'
  | 'RESUMING'
  | 'COMPLETED'
  | 'FAILED'
  | 'REJECTED'
  | 'CANCELLED';
export interface TaskSummary {
  id: string;
  employeeKey: string;
  employeeName: string;
  status: TaskStatus;
  triggerType: string;
  totalTokens: number;
  totalCostCny: number;
  createdAt: string;
  completedAt: string | null;
}
export interface Citation {
  marker: string;
  file: string;
  excerpt: string;
}
/** 单步判断依据：给用户「可查证」的摘要，而不是逐 token 思考流。 */
export interface Evidence {
  /** 一句话结论：这一步判断了什么 */
  summary: string;
  /** 依据列表：命中的规则 / 检索来源 / 计算口径 */
  basis: string[];
  confidence?: 'high' | 'medium' | 'low';
  citations?: Citation[];
}
export interface Deliverable {
  id: string;
  /** html：可直接另存为 .html 打开；markdown/table/checklist 为文本类 */
  kind: 'markdown' | 'table' | 'checklist' | 'html';
  title: string;
  content: string;
  citations?: Citation[];
  /** 产出该交付物的 SOP 步骤（skillRef），用于时间线内联定位 */
  stepRef?: string;
  /** 产出该交付物的会话轮次（从 1 开始）；旧数据缺省按第 1 轮处理 */
  turn?: number;
}

/** 任务输入附件（原样保留用户选择的本地路径与可选内联文本）。 */
export interface TaskInputFile {
  name: string;
  path: string;
  text?: string;
}

/**
 * 任务内多轮消息。多轮对话仍受同一条任务 Mandate / SOP / 审批边界约束，
 * 不是自由聊天：每次追加都会重新执行 manifest.process。
 */
export interface TaskMessage {
  id: string;
  turnNo: number;
  role: 'user' | 'assistant';
  content: string;
  inputFiles?: TaskInputFile[];
  createdAt: string;
}

export type TaskMessageMode = 'followup' | 'regenerate' | 'edit';

export interface AppendTaskMessageInput {
  content?: string;
  inputFiles?: TaskInputFile[];
  mode?: TaskMessageMode;
}

export interface AppendTaskMessageResult {
  task: TaskSummary;
  messages: TaskMessage[];
}
export interface ApprovalDto {
  id: string;
  taskId: string;
  actionName: string;
  actionPayload: Record<string, unknown>;
  riskLevel: 'medium' | 'high';
  status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'EXPIRED';
  version: number;
  targetSystem: string;
  expiresAt: string;
  decisionComment: string | null;
}
/** MCP Elicitation：工具执行中遇到歧义时暂停，向用户要一次结构化输入（非高风险审批）。 */
export type ElicitationKind = 'single' | 'multi' | 'form';
export interface ElicitationOption {
  value: string;
  label: string;
  description?: string;
  /** 工具建议的默认项；界面高亮但不自动代选 */
  recommended?: boolean;
}
export interface ElicitationField {
  key: string;
  label: string;
  placeholder?: string;
  required?: boolean;
}
export interface ElicitationDto {
  id: string;
  taskId: string;
  kind: ElicitationKind;
  title: string;
  prompt: string;
  /** 发起方连接器/工具，例如 mcp:dify-workflow:sfdx-kb-search */
  source: string;
  options?: ElicitationOption[];
  fields?: ElicitationField[];
  /** 允许「其他」自由输入，缺省视为允许 */
  allowOther?: boolean;
  createdAt: string;
  expiresAt?: string;
}
export type SessionEventType =
  | 'task_started'
  | 'skill_invoked'
  | 'tool_called'
  | 'guard_blocked'
  | 'approval_requested'
  | 'approval_decided'
  | 'observe_feedback'
  | 'task_completed'
  | 'error'
  | 'elicitation_requested'
  | 'elicitation_answered';
export interface SessionEventDto {
  seqNo: number;
  eventType: SessionEventType;
  actorType: 'agent' | 'user' | 'guard' | 'system';
  skillRef: string | null;
  payload: Record<string, unknown>;
  promptTokens: number;
  completionTokens: number;
  costCny: number;
  createdAt: string;
}
export interface TaskDetail extends TaskSummary {
  deliverables: Deliverable[];
  events: SessionEventDto[];
  pendingApproval: ApprovalDto | null;
  /** 已生效的会话消息（被编辑/重新生成替代的历史轮次不返回） */
  messages: TaskMessage[];
}
/** SSE 事件（GET /api/tasks/:id/stream），SSE id 为 seqNo，支持 Last-Event-ID 续传 */
export type StreamEvent =
  | {
      type: 'step';
      seqNo: number;
      skillRef: string;
      title: string;
      status: 'running' | 'success' | 'blocked' | 'failed';
      durationMs?: number;
      costCny?: number;
      detail?: string;
      evidence?: Evidence;
      /** 所属会话轮次；缺省按第 1 轮处理 */
      turn?: number;
    }
  | { type: 'token'; seqNo: number; text: string; stepRef?: string; title?: string; turn?: number }
  /** 新一轮执行开始（task_started），客户端据此把后续步骤归入该轮 */
  | { type: 'turn'; seqNo: number; turn: number }
  | { type: 'approval'; seqNo: number; approval: ApprovalDto }
  /** 澄清追问：任务挂起等待用户选择/填写，应答后作为新一轮追问继续执行 */
  | { type: 'elicitation'; seqNo: number; elicitation: ElicitationDto }
  | { type: 'deliverable'; seqNo: number; deliverable: Deliverable }
  | { type: 'status'; seqNo: number; status: TaskStatus };

// ---------- 总览 / 审计 / 部门 ----------
export interface OverviewStats {
  onlineClients: number;
  totalClients: number;
  crashFreeRate: number;
  pendingAssets: number;
  openP0P1Bugs: number;
  activeTerminals7d: Array<{ day: string; active: number; errors: number }>;
  policyVersion: number;
  currentRelease: string | null;
  tasks24h: number;
  cost24hCny: number;
}
// ---------- AI 员工质量聚合（Issue #4） ----------
/** 反馈口径：采纳 / 修正 / 点踩，以及由样本数推导的比率（0..1，无样本为 null）。 */
export interface EvalQualityTotals {
  total: number;
  accepted: number;
  corrected: number;
  rejected: number;
  acceptRate: number | null;
  rejectRate: number | null;
  correctionRate: number | null;
}
export interface EvalQualityEmployee extends EvalQualityTotals {
  employeeKey: string;
  employeeName: string;
  /** 当前上架版本（历史样本无版本字段时回退到该值） */
  employeeVersion: string | null;
  lastFeedbackAt: string | null;
}
export interface EvalQualityVersion extends EvalQualityTotals {
  employeeKey: string;
  employeeName: string;
  employeeVersion: string;
  lastFeedbackAt: string | null;
}
export interface EvalQualitySkill extends EvalQualityTotals {
  /** 反馈所在 SOP 步骤；null 表示整任务级反馈 */
  stepSkill: string | null;
  lastFeedbackAt: string | null;
}
export interface EvalQualityReport {
  generatedAt: string;
  rangeDays: number;
  totals: EvalQualityTotals;
  employees: EvalQualityEmployee[];
  versions: EvalQualityVersion[];
  skills: EvalQualitySkill[];
}

export interface AuditLogEntry {
  id: number;
  source: 'admin' | 'session';
  actorName: string | null;
  action: string;
  targetType: string | null;
  targetId: string | null;
  riskLevel: RiskLevel;
  detail: Record<string, unknown>;
  createdAt: string;
}
export interface DepartmentQuota {
  id: string;
  code: string;
  name: string;
  monthlyBudgetCny: number;
  usedCny: number;
  memberCount: number;
  degraded: boolean;
}

// ---------- WebSocket ----------
export type LocalToolName = 'local-filesystem.list' | 'local-filesystem.read' | 'local-filesystem.write_output';
export interface MandateScope {
  mandateId: string;
  taskId: string;
  employeeKey: string;
  allowTools: string[];
  denyTools: string[];
  dataScope: string[];
  writePolicy: RoleManifest['boundaries']['write_policy'];
  budgetCny: number;
  expiresAt: string;
}
/** /ws/client?token=...  服务端 → 桌面端 */
export type ServerToClientWs =
  | { t: 'policy_update'; effective: EffectivePolicy }
  | { t: 'notice'; notice: BroadcastNotice }
  | { t: 'notice_recall'; noticeId: string }
  | { t: 'update_available'; version: string; force: boolean }
  | {
      t: 'local_tool_call';
      callId: string;
      taskId: string;
      tool: LocalToolName;
      args: Record<string, unknown>;
      mandateSignature: string;
      mandateScope: MandateScope;
    }
  | { t: 'approval_decided'; approval: ApprovalDto }
  | { t: 'ping' };
/** 桌面端 → 服务端 */
export type ClientToServerWs =
  | { t: 'hello'; deviceId: string; appVersion: string; hostname?: string; osVersion?: string }
  | { t: 'heartbeat'; presence: 'active' | 'idle' }
  | { t: 'local_tool_result'; callId: string; ok: boolean; result?: unknown; error?: string; guardBlocked?: boolean }
  | { t: 'policy_ack'; version: number }
  | { t: 'pong' };
/** /ws/admin?token=...  服务端 → 管理端 */
export type AdminWsEvent =
  | { t: 'device_presence'; onlineClients: number }
  | { t: 'bug_new'; fingerprint: string; severity: BugSeverity }
  | { t: 'approval_new'; approvalId: string };

export interface ApiError {
  error: { code: string; message: string; details?: unknown };
}
export interface Page<T> {
  items: T[];
  total: number;
}
