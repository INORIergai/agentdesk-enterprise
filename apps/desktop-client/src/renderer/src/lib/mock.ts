import type {
  AiEmployeeDetail,
  AiEmployeeSummary,
  AppendTaskMessageInput,
  AppendTaskMessageResult,
  ApprovalDto,
  Deliverable,
  McpToolRecord,
  PluginSummary,
  RoleManifest,
  SessionEventDto,
  SkillSummary,
  StreamEvent,
  TaskDetail,
  TaskInputFile,
  TaskMessage,
  TaskSummary,
} from '@agentdesk/shared-types';
import type { UsageStats } from './backend';

const nowIso = () => new Date().toISOString();
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

const SFDX_MANIFEST = {
  id: 'sfdx-project-reviewer',
  name: 'SF/DX 课题初审员',
  version: '1.0.0',
  owner: '数字化推进部 / 王五',
  visibility: 'department' as const,
  status: 'certified' as const,
  persona: {
    identity: '你是公司数字化推进部的 SF/DX（智能工厂与数字化转型）课题初审员',
    communication: '结论先行，按评审维度逐项打分并标注缺失材料，不确定的地方明确标注“需人工复核”',
  },
  mission:
    '在课题立项评审会前，自动核查申报材料完整性、ROI 测算逻辑、与公司 DX 路线图匹配度及历史重复度，输出初审意见书',
  process: [
    { step: '读取本地课题申报书（PPT/Word）与预算表（Excel）', skill: 'local-doc-extract@1.1.0' },
    { step: '检索历史课题库与 DX 路线图进行查重及匹配度分析', skill: 'sfdx-duplicate-and-align@1.0.2' },
    { step: '校验 ROI 测算公式与预期收益合理性', skill: 'sfdx-roi-sanity-check@1.0.0' },
    { step: '生成结构化初审意见书并列出需人工复核项', skill: 'sfdx-review-report-gen@1.0.1' },
  ],
  deliverables: ['SF/DX 课题初审意见书（Markdown + Word 导出）', '缺失材料与人工复核清单'],
  success_metrics: ['材料缺项识别率 ≥ 95%', '人工复核采纳率 ≥ 85%'],
  tools: {
    allow: ['mcp:local-filesystem:readonly', 'mcp:dify-workflow:sfdx-kb-search', 'mcp:local-playwright:intranet'],
    deny: ['mcp:local-cli:shell', 'mcp:teams:broadcast'],
  },
  boundaries: {
    max_loops: 8,
    budget_per_task_cny: 3,
    data_scope: ['DX历史课题库', '员工授权本地目录'],
    write_policy: 'workspace_output_only' as const,
    approval: { high_risk: ['向内网课题系统回写初审意见', '发送驳回通知给申报人'] },
  },
  triggers: [{ type: 'desktop_chat' as const }, { type: 'teams_mention' as const }, { type: 'schedule' as const, cron: '0 9 * * 1' }],
  eval: { accept_mode: 'observe' as const, golden_dataset_id: 'ds_sfdx_v1' },
};

const EMPLOYEES: AiEmployeeSummary[] = [
  {
    id: 'e-sfdx',
    employeeKey: 'sfdx-project-reviewer',
    version: '1.0.0',
    name: 'SF/DX 课题初审员',
    visibility: 'department',
    status: 'certified',
    acceptMode: 'observe',
    ownerName: '王五',
    departmentName: '数字化推进部',
    mission: SFDX_MANIFEST.mission,
    isActiveRelease: true,
  },
  {
    id: 'e-contract',
    employeeKey: 'contract-clause-reviewer',
    version: '0.9.2',
    name: '合同条款比对员',
    visibility: 'company',
    status: 'certified',
    acceptMode: 'auto',
    ownerName: '法务部',
    departmentName: '法务合规部',
    mission: '对比采购合同与标准模板条款，标注偏离项并给出风险等级。',
    isActiveRelease: true,
  },
  {
    id: 'e-expense',
    employeeKey: 'expense-auditor',
    version: '1.2.0',
    name: '差旅报销稽核员',
    visibility: 'department',
    status: 'reviewing',
    acceptMode: 'observe',
    ownerName: '财务共享中心',
    departmentName: '财务部',
    mission: '按差旅制度核查报销单合规性，识别超标与重复报销。',
    isActiveRelease: false,
  },
  {
    id: 'e-meeting',
    employeeKey: 'meeting-minutes',
    version: '1.0.3',
    name: '会议纪要整理员',
    visibility: 'private',
    status: 'certified',
    acceptMode: 'observe',
    ownerName: '王五',
    departmentName: '数字化推进部',
    mission: '将会议录音转写并整理为结构化纪要与待办。',
    isActiveRelease: true,
  },
];

const SKILLS: SkillSummary[] = [
  { id: 's1', skillKey: 'local-doc-extract', version: '1.1.0', name: '本地文档解析', visibility: 'department', status: 'certified', riskLevel: 'medium', securityScanStatus: 'passed', sourceLicense: 'Proprietary', requiredMcpKeys: ['local-filesystem'], ownerName: '王五' },
  { id: 's2', skillKey: 'sfdx-duplicate-and-align', version: '1.0.2', name: '历史查重与路线图匹配', visibility: 'department', status: 'certified', riskLevel: 'medium', securityScanStatus: 'passed', sourceLicense: 'Proprietary', requiredMcpKeys: ['dify-workflow'], ownerName: '王五' },
  { id: 's3', skillKey: 'sfdx-roi-sanity-check', version: '1.0.0', name: 'ROI 合理性校验', visibility: 'department', status: 'certified', riskLevel: 'low', securityScanStatus: 'passed', sourceLicense: 'Proprietary', requiredMcpKeys: [], ownerName: '王五' },
  { id: 's4', skillKey: 'sfdx-review-report-gen', version: '1.0.1', name: '初审意见书生成', visibility: 'department', status: 'certified', riskLevel: 'low', securityScanStatus: 'passed', sourceLicense: 'Proprietary', requiredMcpKeys: ['dify-workflow'], ownerName: '王五' },
];

const CONNECTORS: McpToolRecord[] = [
  { id: 'c1', toolKey: 'local-filesystem', name: '本地文件沙箱', transportType: 'local_stdio', riskLevel: 'medium', status: 'active', endpointOrCmd: 'builtin:local-filesystem-mcp' },
  { id: 'c2', toolKey: 'dify-workflow', name: 'Dify 商用版工作流', transportType: 'cloud_http', riskLevel: 'medium', status: 'active', endpointOrCmd: 'http://127.0.0.1:9/stub/dify-mcp', mock: true },
  { id: 'c3', toolKey: 'local-playwright', name: '本地浏览器沙箱', transportType: 'local_stdio', riskLevel: 'medium', status: 'active', endpointOrCmd: 'builtin:local-playwright-mcp' },
  { id: 'c4', toolKey: 'teams-bot', name: 'Microsoft Teams 审批 Bot', transportType: 'cloud_http', riskLevel: 'medium', status: 'active', endpointOrCmd: 'http://127.0.0.1:9/stub/teams-bot', mock: true },
  { id: 'c5', toolKey: 'litellm-gateway', name: 'LiteLLM 统一网关', transportType: 'cloud_http', riskLevel: 'medium', status: 'active', endpointOrCmd: 'https://litellm.corp.internal/v1' },
];

const PLUGINS: PluginSummary[] = [
  {
    pluginKey: 'doc-suite',
    name: '文档处理套件',
    description: '授权目录内的 Word/PDF/文本解析、结构化抽取与 Markdown 导出。',
    category: '文档',
    skillKeys: ['local-doc-extract'],
    connectorKeys: ['mcp:local-filesystem:readonly'],
    enabledForAll: true,
    enabled: true,
  },
  {
    pluginKey: 'dx-review-suite',
    name: '课题评审套件',
    description: '历史查重、ROI 确定性校验与结构化初审意见书生成。',
    category: '评审',
    skillKeys: ['sfdx-duplicate-and-align', 'sfdx-roi-sanity-check', 'sfdx-review-report-gen'],
    connectorKeys: ['mcp:dify-workflow:sfdx-kb-search'],
    enabledForAll: true,
    enabled: true,
  },
  {
    pluginKey: 'contract-suite',
    name: '合同风控套件',
    description: '模板对照、偏离条款标注与风险等级建议。',
    category: '法务',
    skillKeys: ['local-doc-extract', 'sfdx-review-report-gen'],
    connectorKeys: ['mcp:dify-workflow:contract-kb'],
    enabledForAll: true,
    enabled: true,
  },
  {
    pluginKey: 'meeting-suite',
    name: '会议协同套件',
    description: '会议材料解析、结构化纪要与行动项清单。',
    category: '协同',
    skillKeys: ['local-doc-extract'],
    connectorKeys: [],
    enabledForAll: true,
    enabled: true,
  },
  {
    pluginKey: 'knowledge-suite',
    name: '知识检索套件',
    description: '内网资料查重、相似度比对与引用溯源。',
    category: '知识',
    skillKeys: ['sfdx-duplicate-and-align'],
    connectorKeys: ['mcp:dify-workflow:sfdx-kb-search', 'mcp:local-filesystem:readonly'],
    enabledForAll: true,
    enabled: true,
  },
];

interface MockTask extends TaskSummary {
  inputFiles: TaskInputFile[];
  deliverables: Deliverable[];
  pendingApproval: ApprovalDto | null;
  messages: TaskMessage[];
  /** 演示模式也保留事件流，便于多轮重放与历史会话恢复步骤 */
  streamEvents: StreamEvent[];
  /** 任务级自主度与工作目录（沙箱） */
  mode?: 'ask' | 'auto' | 'full';
  workspace?: string;
  /** 询问模式下「先审计划」的进度 */
  planState?: 'pending' | 'approved' | 'rejected';
}

/** 把演示事件映射成持久化事件 DTO，使 getTask 与真实控制面结构一致。 */
function toSessionEvent(ev: StreamEvent): SessionEventDto {
  const base = {
    seqNo: ev.seqNo,
    actorType: 'agent' as const,
    skillRef: null as string | null,
    promptTokens: 0,
    completionTokens: 0,
    costCny: 'costCny' in ev ? Number(ev.costCny ?? 0) : 0,
    createdAt: nowIso(),
  };
  if (ev.type === 'turn') {
    return {
      ...base,
      eventType: 'task_started',
      actorType: 'system',
      payload: { status: 'RUNNING', turn: ev.turn },
    };
  }
  if (ev.type === 'step') {
    return {
      ...base,
      eventType: 'skill_invoked',
      skillRef: ev.skillRef,
      payload: {
        title: ev.title,
        status: ev.status,
        durationMs: ev.durationMs,
        evidence: ev.evidence,
      },
    };
  }
  if (ev.type === 'deliverable') {
    return {
      ...base,
      eventType: 'skill_invoked',
      skillRef: ev.deliverable.stepRef ?? 'deliverable',
      payload: { title: ev.deliverable.title, status: 'success', deliverable: ev.deliverable },
    };
  }
  if (ev.type === 'approval') {
    return {
      ...base,
      eventType: 'approval_requested',
      actorType: 'guard',
      payload: { approval: ev.approval },
    };
  }
  if (ev.type === 'status') {
    return {
      ...base,
      eventType: 'task_completed',
      actorType: 'system',
      payload: { status: ev.status },
    };
  }
  return {
    ...base,
    eventType: 'skill_invoked',
    payload: { title: 'token', status: 'success' },
  };
}

const tasks = new Map<string, MockTask>();
let seq = 0;

const REVIEW_MD = `# SF/DX 课题初审意见书

**结论：有条件通过（建议进入立项评审会）**

## 一、材料完整性
- 申报书正文：已提供
- 预算表（Excel）：已提供
- 预期收益测算：已提供，但缺少分年度拆分

## 二、ROI 测算
- 投资额：500 万元；年化收益：900 万元
- ROI：80%（合理区间）
- 静态回收期：6.7 个月（≤ 36 个月，合理）

## 三、查重与路线图匹配
- 与历史课题《产线数字化改造一期》相似度 23%，无重复立项风险
- 与公司 DX 路线图“智能工厂 2026”高度匹配

## 四、需人工复核项
1. 预期收益拆分依据需补充
2. 供应商报价单需与预算表勾稽

> 本意见书为 Agent 辅助生成，最终结论以评审会为准。`;

export const mockBackend = {
  async listEmployees(scope?: string): Promise<AiEmployeeSummary[]> {
    if (!scope || scope === 'all') return [...EMPLOYEES];
    return EMPLOYEES.filter((e) => e.visibility === scope);
  },
  async getEmployee(key: string): Promise<AiEmployeeDetail> {
    const base = EMPLOYEES.find((e) => e.employeeKey === key) ?? EMPLOYEES[0]!;
    if (base.employeeKey === 'sfdx-project-reviewer') {
      return {
        ...base,
        manifestYaml: [
          `id: ${SFDX_MANIFEST.id}`,
          `name: ${SFDX_MANIFEST.name}`,
          `version: ${SFDX_MANIFEST.version}`,
          `owner: ${SFDX_MANIFEST.owner}`,
          `visibility: ${SFDX_MANIFEST.visibility}`,
          `status: ${SFDX_MANIFEST.status}`,
          'persona:',
          `  identity: ${SFDX_MANIFEST.persona.identity}`,
          `  communication: ${SFDX_MANIFEST.persona.communication}`,
          `mission: ${SFDX_MANIFEST.mission}`,
          'process:',
          ...SFDX_MANIFEST.process.map((p) => `  - step: ${p.step}\n    skill: ${p.skill}`),
        ].join('\n'),
        manifest: SFDX_MANIFEST,
      };
    }
    // 其他演示岗位：基于摘要生成一份通用 Manifest，避免错显 SF/DX 规格。
    const manifest: RoleManifest = {
      id: base.employeeKey,
      name: base.name,
      version: base.version,
      owner: base.ownerName,
      visibility: base.visibility,
      status: base.status,
      persona: {
        identity: `你是${base.departmentName}的「${base.name}」`,
        communication: '结论先行，条理清晰，关键项标注依据。',
      },
      mission: base.mission,
      process: [
        { step: '读取并解析输入材料', skill: 'generic-extract@1.0.0' },
        { step: '按岗位 SOP 执行并生成结论', skill: 'generic-run@1.0.0' },
      ],
      deliverables: ['结构化交付物（Markdown）', '人工复核清单'],
      success_metrics: ['人工采纳率 ≥ 85%'],
      tools: { allow: ['mcp:local-filesystem:readonly'], deny: ['mcp:local-cli:shell'] },
      boundaries: { max_loops: 6, budget_per_task_cny: 3, data_scope: ['员工授权本地目录'], write_policy: 'workspace_output_only' },
      triggers: [{ type: 'desktop_chat' }],
      eval: { accept_mode: base.acceptMode, golden_dataset_id: '' },
    };
    const manifestYaml = [
      `id: ${manifest.id}`,
      `name: ${manifest.name}`,
      `version: ${manifest.version}`,
      `owner: ${manifest.owner}`,
      `visibility: ${manifest.visibility}`,
      `status: ${manifest.status}`,
      'persona:',
      `  identity: ${manifest.persona.identity}`,
      `  communication: ${manifest.persona.communication}`,
      `mission: ${manifest.mission}`,
      'process:',
      ...manifest.process.map((p) => `  - step: ${p.step}\n    skill: ${p.skill}`),
    ].join('\n');
    return { ...base, manifestYaml, manifest };
  },
  async listSkills(): Promise<SkillSummary[]> {
    return SKILLS;
  },
  async listConnectors(): Promise<McpToolRecord[]> {
    return CONNECTORS;
  },
  async listPlugins(): Promise<PluginSummary[]> {
    // 与真实控制面一致：只返回管理员已对全员开放的插件。
    return PLUGINS.filter((p) => p.enabledForAll);
  },
  async createTask(input: {
    employeeKey: string;
    inputFiles: Array<{ name: string; path: string; text?: string }>;
    prompt: string;
    mode?: 'ask' | 'auto' | 'full';
    workspace?: string;
  }): Promise<TaskSummary> {
    seq += 1;
    const emp = EMPLOYEES.find((e) => e.employeeKey === input.employeeKey) ?? EMPLOYEES[0]!;
    const id = `mock-task-${seq}`;
    const task: MockTask = {
      id,
      employeeKey: emp.employeeKey,
      employeeName: emp.name,
      status: 'CREATED',
      triggerType: 'desktop_chat',
      totalTokens: 0,
      totalCostCny: 0,
      createdAt: nowIso(),
      completedAt: null,
      mode: input.mode ?? 'auto',
      workspace: input.workspace ?? '',
      inputFiles: input.inputFiles,
      deliverables: [],
      pendingApproval: null,
      streamEvents: [],
      messages: [
        {
          id: `mock-msg-${id}-1`,
          turnNo: 1,
          role: 'user',
          content: input.prompt,
          inputFiles: input.inputFiles,
          createdAt: nowIso(),
        },
      ],
    };
    tasks.set(id, task);
    return task;
  },
  async listTasks(): Promise<TaskSummary[]> {
    return [...tasks.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  },
  async getTask(id: string): Promise<TaskDetail> {
    const t = tasks.get(id);
    if (!t) throw new Error('任务不存在');
    return {
      ...t,
      events: t.streamEvents.map(toSessionEvent),
      pendingApproval: t.pendingApproval,
      messages: t.messages,
    };
  },
  async appendTaskMessage(id: string, input: AppendTaskMessageInput): Promise<AppendTaskMessageResult> {
    const t = tasks.get(id);
    if (!t) throw new Error('任务不存在');
    if (t.status === 'SUSPENDED_WAITING_APPROVAL') throw new Error('任务正在等待审批，请先处理审批');
    if (t.status === 'RUNNING' || t.status === 'CREATED') throw new Error('任务正在执行，请稍后再继续');
    const mode = input.mode ?? 'followup';
    const lastUser = [...t.messages].reverse().find((m) => m.role === 'user');
    if (!lastUser) throw new Error('没有可继续的用户消息');
    const turnNo = Math.max(...t.messages.map((m) => m.turnNo)) + 1;
    const replacedTurnNo = lastUser.turnNo;
    const content = mode === 'regenerate' ? lastUser.content : (input.content ?? '').trim();
    if (!content && !(input.inputFiles ?? []).length) throw new Error('请输入追问内容或添加附件');
    if (mode !== 'followup') {
      t.messages = t.messages.filter((m) => m.turnNo !== replacedTurnNo);
      t.deliverables = t.deliverables.filter((d) => (d.turn ?? 1) !== replacedTurnNo);
    }
    const files =
      mode === 'followup'
        ? [...(t.inputFiles ?? []), ...(input.inputFiles ?? [])]
        : (input.inputFiles?.length ? input.inputFiles : (lastUser.inputFiles ?? t.inputFiles ?? []));
    t.messages.push({
      id: `mock-msg-${id}-${Date.now()}`,
      turnNo,
      role: 'user',
      content,
      inputFiles: files,
      createdAt: nowIso(),
    });
    t.inputFiles = files;
    t.status = 'CREATED';
    t.completedAt = null;
    t.pendingApproval = null;
    return { task: t, messages: t.messages };
  },
  async cancelTask(id: string): Promise<TaskSummary> {
    const t = tasks.get(id);
    if (t) {
      t.status = 'CANCELLED';
      t.completedAt = nowIso();
    }
    return t as TaskSummary;
  },
  async observe(_taskId?: string, _verdict?: string, _correction?: string, _meta?: unknown): Promise<void> {
    /* no-op in mock */
  },
  async listApprovals(): Promise<ApprovalDto[]> {
    return [...tasks.values()].map((t) => t.pendingApproval).filter(Boolean) as ApprovalDto[];
  },
  async decideApproval(id: string, decision: 'approved' | 'rejected'): Promise<ApprovalDto> {
    for (const t of tasks.values()) {
      if (t.pendingApproval && t.pendingApproval.id === id) {
        const isPlan = Boolean((t.pendingApproval.actionPayload as Record<string, unknown>).plan);
        const a = t.pendingApproval;
        if (isPlan) {
          // 询问模式的计划确认：通过后继续执行，不结束任务。
          a.status = decision === 'approved' ? 'APPROVED' : 'REJECTED';
          t.pendingApproval = null;
          t.planState = decision === 'approved' ? 'approved' : 'rejected';
          t.status = decision === 'approved' ? 'RUNNING' : 'REJECTED';
          if (decision === 'rejected') t.completedAt = nowIso();
          t.streamEvents.push(
            { type: 'approval', seqNo: t.streamEvents.length + 1, approval: { ...a } },
            { type: 'status', seqNo: t.streamEvents.length + 2, status: t.status },
          );
          return a;
        }
        t.pendingApproval.status = decision === 'approved' ? 'APPROVED' : 'REJECTED';
        t.status = decision === 'approved' ? 'COMPLETED' : 'REJECTED';
        t.completedAt = nowIso();
        const turnNo = Math.max(1, ...t.messages.filter((m) => m.role === 'user').map((m) => m.turnNo));
        t.messages.push({
          id: `mock-msg-${t.id}-${Date.now()}`,
          turnNo,
          role: 'assistant',
          content:
            decision === 'approved'
              ? '本轮已完成。可以继续追问，或点「重新生成」再执行一次。'
              : '本轮审批未通过。可以修改要求后重新执行。',
          createdAt: nowIso(),
        });
        t.pendingApproval = null;
        // 与真实控制面一致：审批决策也写入事件流，多轮重放时不会残留 PENDING。
        t.streamEvents.push(
          { type: 'approval', seqNo: t.streamEvents.length + 1, approval: { ...a } },
          {
            type: 'status',
            seqNo: t.streamEvents.length + 2,
            status: t.status,
          },
        );
        return a;
      }
    }
    throw new Error('审批单不存在');
  },
  async streamTask(
    id: string,
    onEvent: (e: StreamEvent) => void,
    signal: AbortSignal,
    lastEventId = 0,
  ): Promise<void> {
    const t = tasks.get(id);
    if (!t) return;
    // 只重放客户端尚未收到的事件；多轮续传不会把旧终态误判为当前终态。
    for (const ev of t.streamEvents) if (ev.seqNo > lastEventId) onEvent(ev);
    let n = Math.max(lastEventId, 0);
    type Emit = StreamEvent extends infer U ? (U extends StreamEvent ? Omit<U, 'seqNo'> : never) : never;
    const emit = async (e: Emit) => {
      if (signal.aborted) throw new DOMException('aborted', 'AbortError');
      n += 1;
      const event = { ...(e as StreamEvent), seqNo: n } as StreamEvent;
      t.streamEvents.push(event);
      onEvent(event);
      await sleep(420);
    };
    t.status = 'RUNNING';
    const turnNo = Math.max(1, ...t.messages.filter((m) => m.role === 'user').map((m) => m.turnNo));
    await emit({ type: 'turn', turn: turnNo });

    // 询问模式：先把执行计划交给人确认，通过后继续；拒绝则终止本轮。
    if (t.mode === 'ask' && t.planState !== 'approved') {
      const planApproval: ApprovalDto = {
        id: `mock-plan-${t.id}-${turnNo}`,
        taskId: t.id,
        actionName: '确认执行计划（询问模式）',
        actionPayload: {
          targetSystem: '任务执行计划',
          mode: 'ask',
          plan: true,
          summary: [
            '1. 读取工作目录内的输入材料',
            '2. 按岗位 SOP 执行查重 / 校验',
            '3. 生成结构化交付物',
            '4. 高风险写回前再次审批',
          ].join('\n'),
        },
        riskLevel: 'medium',
        status: 'PENDING',
        version: 1,
        targetSystem: '任务执行计划',
        expiresAt: new Date(Date.now() + 86400_000).toISOString(),
        decisionComment: null,
      };
      t.pendingApproval = planApproval;
      t.planState = 'pending';
      t.status = 'SUSPENDED_WAITING_APPROVAL';
      await emit({ type: 'approval', approval: planApproval });
      while (t.planState === 'pending') {
        if (signal.aborted) throw new DOMException('aborted', 'AbortError');
        await sleep(300);
      }
      if (t.planState === 'rejected') return;
      t.status = 'RUNNING';
      await emit({ type: 'status', status: 'RUNNING' });
    }

    const citations = (t.inputFiles ?? []).map((f, i) => ({
      marker: `[${i + 1}]`,
      file: f.name,
      excerpt: (f.text ?? '').slice(0, 80) || '（本地文件，经授权目录读取）',
    }));
    const steps = [
      {
        skillRef: 'local-doc-extract@1.1.0',
        title: '读取本地课题材料',
        evidence: {
          summary: (t.inputFiles?.length ?? 0)
            ? `读取 ${t.inputFiles!.length} 份材料，已提取正文用于分析`
            : '本次任务未提供待分析材料',
          basis: (t.inputFiles ?? []).map((f) => `${f.name}：${f.text?.length ?? 0} 字符`),
          confidence: (t.inputFiles?.length ?? 0) ? ('high' as const) : ('low' as const),
        },
      },
      {
        skillRef: 'sfdx-duplicate-and-align@1.0.2',
        title: '历史查重与 DX 路线图匹配',
        evidence: {
          summary: '检索到 2 条历史课题，最高相似度 86%',
          basis: ['2024-IT-017 设备预测性维护平台（制造部 · 2024 · 86%）', 'DX 阶段：数据治理 → 试点线体'],
          confidence: 'medium' as const,
        },
      },
      {
        skillRef: 'sfdx-roi-sanity-check@1.0.0',
        title: 'ROI 合理性校验（确定性代码）',
        evidence: {
          summary: 'ROI 计算口径通过校验，可用于评审',
          basis: ['投资额：¥120 万', '年收益：¥180 万', 'ROI：50%', '回收期：8 个月'],
          confidence: 'high' as const,
        },
      },
      {
        skillRef: 'sfdx-review-report-gen@1.0.1',
        title: '生成结构化初审意见书',
        evidence: {
          summary: '基于 1 份材料、2 条查重结果与 ROI 校验生成意见书',
          basis: ['读取材料：1 份', '历史查重：2 条相似课题', 'ROI 校验：通过'],
          confidence: 'medium' as const,
          citations,
        },
      },
    ];
    for (const s of steps) {
      await emit({ type: 'step', skillRef: s.skillRef, title: s.title, status: 'running' });
      await emit({
        type: 'step',
        skillRef: s.skillRef,
        title: s.title,
        status: 'success',
        durationMs: 320 + Math.floor(Math.random() * 900),
        costCny: 0.02,
        detail: s.skillRef.startsWith('sfdx-roi') ? 'ROI 80%，静态回收期 6.7 个月，处于合理区间' : undefined,
        evidence: s.evidence,
      });
    }
    const deliverable: Deliverable = {
      id: `mock-deliverable-${id}-${turnNo}`,
      kind: 'markdown',
      title: 'SF/DX 课题初审意见书',
      content: REVIEW_MD,
      citations,
      stepRef: 'sfdx-review-report-gen@1.0.1',
      turn: turnNo,
    };
    t.deliverables = [...t.deliverables, deliverable];
    await emit({ type: 'deliverable', deliverable });
    const approval: ApprovalDto = {
      id: `mock-approval-${id}-${turnNo}`,
      taskId: id,
      actionName: '向内网课题系统回写初审意见',
      actionPayload: { targetSystem: '内网课题系统', summary: '初审意见书' },
      riskLevel: 'high',
      status: 'PENDING',
      version: 1,
      targetSystem: '内网课题系统',
      expiresAt: new Date(Date.now() + 86400_000).toISOString(),
      decisionComment: null,
    };
    t.pendingApproval = approval;
    t.status = 'SUSPENDED_WAITING_APPROVAL';
    await emit({ type: 'approval', approval });
    await emit({ type: 'status', status: 'SUSPENDED_WAITING_APPROVAL' });
  },
  async usageStats(): Promise<UsageStats> {
    const days = 21;
    const heatmap = Array.from({ length: days * 7 }, (_, i) => ({
      day: new Date(Date.now() - (days * 7 - i) * 86400_000).toISOString().slice(0, 10),
      count: Math.max(0, Math.round(Math.sin(i / 3) * 4 + Math.random() * 4)),
    }));
    const trend = Array.from({ length: 14 }, (_, i) => ({
      day: new Date(Date.now() - (13 - i) * 86400_000).toISOString().slice(0, 10),
      tokens: 4000 + Math.round(Math.random() * 9000),
      costCny: 0.8 + Math.random() * 2,
    }));
    return { heatmap, trend, totalTasks: 128, totalCostCny: 216.4 };
  },
};
