import type {
  AssetReview,
  AuditLogEntry,
  BroadcastNotice,
  BugDetail,
  BugGroup,
  DepartmentQuota,
  EvalQualityReport,
  EvalQualityTotals,
  ManagedPolicyRecord,
  McpToolRecord,
  OverviewStats,
  OtaRelease,
  UserProfile,
} from '@agentdesk/shared-types';

/**
 * 内置演示数据（?mock=1）。仅通过动态 import 进入独立分包，
 * 生产默认路径不会加载，也不含任何真实凭证或业务数据。
 */

/** 演示账号：mock 模式不校验密码内容，任意 ≥6 位密码均可登录。 */
export const MOCK_LOGIN_EMAIL = 'admin@corp.local';

export const mockUser: UserProfile = {
  id: 'usr-admin-001',
  name: '张启明',
  email: MOCK_LOGIN_EMAIL,
  role: 'platform_admin',
  departmentId: 'dept-digital',
  departmentName: '数字化推进部',
};

const now = Date.now();
const iso = (msAgo: number) => new Date(now - msAgo).toISOString();
const minutes = (n: number) => n * 60_000;
const hours = (n: number) => n * 3_600_000;
const days = (n: number) => n * 86_400_000;

export const overviewStats: OverviewStats = {
  onlineClients: 142,
  totalClients: 160,
  crashFreeRate: 0.9988,
  pendingAssets: 3,
  openP0P1Bugs: 3,
  activeTerminals7d: [
    { day: '12-02', active: 118, errors: 4 },
    { day: '12-03', active: 126, errors: 3 },
    { day: '12-04', active: 134, errors: 5 },
    { day: '12-05', active: 130, errors: 2 },
    { day: '12-06', active: 139, errors: 4 },
    { day: '12-07', active: 141, errors: 3 },
    { day: '12-08', active: 142, errors: 2 },
  ],
  policyVersion: 24,
  currentRelease: 'v1.3.0-rc.1',
  tasks24h: 87,
  cost24hCny: 143.21,
};

const companyPolicy = {
  'llm.gatewayUrl': 'https://litellm.corp.internal/v1',
  'llm.defaultModel': 'enterprise-balanced',
  'cli.allowShell': false,
  'cli.allowlist': ['git', 'node', 'pnpm'],
  'workspace.requireOutputDir': true,
  'browser.domainAllowlist': ['*.corp.local', 'sfdx-intranet.corp.local', 'dify.corp.local'],
  'bug.autoReport': true,
  'bug.autoRedact': true,
  'update.channel': 'stable' as const,
};

const digitalPolicy = {
  'cli.allowlist': ['git', 'node', 'pnpm', 'python'],
  'browser.domainAllowlist': [
    '*.corp.local',
    'sfdx-intranet.corp.local',
    'dify.corp.local',
    'intranet.corp.local',
  ],
  'update.channel': 'beta' as const,
};

export const initialPolicies: ManagedPolicyRecord[] = [
  {
    id: 'pol-company-24',
    version: 24,
    scopeType: 'company',
    departmentId: null,
    policy: { ...companyPolicy },
    lockedFields: [
      'llm.gatewayUrl',
      'cli.allowShell',
      'browser.domainAllowlist',
      'bug.autoRedact',
    ],
    isPublished: true,
    publishedAt: iso(days(2)),
    publishedByName: '张启明',
  },
  {
    id: 'pol-dept-digital-7',
    version: 7,
    scopeType: 'department',
    departmentId: 'dept-digital',
    policy: { ...digitalPolicy },
    lockedFields: ['cli.allowlist'],
    isPublished: true,
    publishedAt: iso(days(5)),
    publishedByName: '王五',
  },
];

export const initialReleases: OtaRelease[] = [
  {
    id: 'rel-130rc1',
    version: 'v1.3.0-rc.1',
    platform: 'win32-x64',
    channel: 'beta',
    releaseNotes: '集成便携版 Python 沙箱与本地脱敏日志自动上报模块，修复 OTA 差分块下载偶发失败。',
    sha512: 'd2FzS2dSbG9uZ0Jhc2U2NFNoYTUxMlNhbXBsZVZhbHVlRm9yRGVtby9BZG1pbkNvbnNvbGUvMTMwcmMxPT0=',
    fileSizeBytes: 155_817_984,
    isForceUpdate: false,
    rolloutPercentage: 15,
    rolloutDeptIds: ['dept-digital'],
    status: 'rolling_out',
    publishedAt: null,
    createdAt: iso(days(2)),
    installerName: 'Bluejay-Setup-1.3.0-rc.1.exe',
    blockmapName: 'Bluejay-Setup-1.3.0-rc.1.exe.blockmap',
  },
  {
    id: 'rel-120',
    version: 'v1.2.0',
    platform: 'win32-x64',
    channel: 'stable',
    releaseNotes: '全员稳定版：三栏工作台、Teams 离席审批与 Dify Connector。',
    sha512: 'c3RhYmxlUmVsZWFzZVNoYTUxMlNhbXBsZVZhbHVlRm9yRGVtby9BZG1pbkNvbnNvbGUvMTIwPT0=',
    fileSizeBytes: 148_601_344,
    isForceUpdate: false,
    rolloutPercentage: 100,
    rolloutDeptIds: [],
    status: 'published',
    publishedAt: iso(days(18)),
    createdAt: iso(days(20)),
    installerName: 'Bluejay-Setup-1.2.0.exe',
    blockmapName: 'Bluejay-Setup-1.2.0.exe.blockmap',
  },
  {
    id: 'rel-115',
    version: 'v1.1.5',
    platform: 'win32-x64',
    channel: 'stable',
    releaseNotes: '首期试点版本，已归档。',
    sha512: 'YXJjaGl2ZWRSZWxlYXNlU2hhNTEyU2FtcGxlVmFsdWVGb3JEZW1vL0FkbWluQ29uc29sZS8xMTU9PQ==',
    fileSizeBytes: 142_000_000,
    isForceUpdate: false,
    rolloutPercentage: 0,
    rolloutDeptIds: [],
    status: 'rolled_back',
    publishedAt: iso(days(54)),
    createdAt: iso(days(55)),
    installerName: 'Bluejay-Setup-1.1.5.exe',
    blockmapName: null,
  },
];

export const initialNotices: BroadcastNotice[] = [
  {
    id: 'notice-1',
    title: 'Bluejay v1.3.0-rc.1 灰度试点开启',
    content:
      '数字化推进部本周进入 v1.3.0-rc.1 灰度，更新通过内网差分通道推送，如遇异常请从托盘菜单提交脱敏诊断。',
    displayType: 'banner',
    severity: 'info',
    targetScope: 'departments',
    targetDeptIds: ['dept-digital'],
    status: 'active',
    publishedAt: iso(days(2)),
    recalledAt: null,
    expiresAt: null,
    deliveredCount: 28,
    readCount: 24,
    targetCount: 28,
  },
  {
    id: 'notice-2',
    title: '安全提醒：严禁将涉密合同上传至外部公有云工具',
    content:
      '近期发现个别员工使用外部在线工具处理合同文本。所有涉密与内部资料仅允许在 Bluejay 内网沙箱中处理，违规行为将进入安全审计。',
    displayType: 'tray',
    severity: 'critical',
    targetScope: 'all',
    targetDeptIds: [],
    status: 'active',
    publishedAt: iso(days(5)),
    recalledAt: null,
    expiresAt: null,
    deliveredCount: 142,
    readCount: 131,
    targetCount: 142,
  },
  {
    id: 'notice-3',
    title: '本周六 02:00 LiteLLM 网关例行升级',
    content: '升级窗口 02:00–02:30，期间 AI 对话将短暂中断，本地文件沙箱不受影响。',
    displayType: 'modal',
    severity: 'warning',
    targetScope: 'all',
    targetDeptIds: [],
    status: 'recalled',
    publishedAt: iso(days(9)),
    recalledAt: iso(days(8)),
    expiresAt: null,
    deliveredCount: 142,
    readCount: 118,
    targetCount: 142,
  },
];

export const initialBugs: BugGroup[] = [
  {
    fingerprint: 'ERR_MCP_FS_EACCES',
    errorCode: 'ERR_MCP_FS_EACCES',
    sourceProcess: 'local_mcp',
    severity: 'P1',
    status: 'open',
    occurrences: 9,
    affectedUsers: 3,
    lastSeenAt: iso(minutes(22)),
    appVersions: ['1.3.0-rc.1'],
    sampleId: 'bgrp_eacces_001',
    errorMessage: '本地目录权限拒绝：访问未授权父目录被沙箱拦截',
  },
  {
    fingerprint: 'ERR_PLAYWRIGHT_CTX_CRASH',
    errorCode: 'ERR_PLAYWRIGHT_CTX_CRASH',
    sourceProcess: 'local_mcp',
    severity: 'P0',
    status: 'triaging',
    occurrences: 5,
    affectedUsers: 2,
    lastSeenAt: iso(minutes(74)),
    appVersions: ['1.3.0-rc.1'],
    sampleId: 'bgrp_pw_002',
    errorMessage: '内网浏览器隔离上下文意外崩溃（Target page closed）',
  },
  {
    fingerprint: 'ERR_DIFY_MCP_504',
    errorCode: 'ERR_DIFY_MCP_504',
    sourceProcess: 'main',
    severity: 'P1',
    status: 'open',
    occurrences: 4,
    affectedUsers: 2,
    lastSeenAt: iso(hours(3)),
    appVersions: ['1.3.0-rc.1'],
    sampleId: 'bgrp_dify_003',
    errorMessage: 'Dify 商用版工作流调用网关超时（Gateway Timeout）',
  },
  {
    fingerprint: 'ERR_IPC_TIMEOUT',
    errorCode: 'ERR_IPC_TIMEOUT',
    sourceProcess: 'renderer',
    severity: 'P2',
    status: 'open',
    occurrences: 3,
    affectedUsers: 2,
    lastSeenAt: iso(hours(6)),
    appVersions: ['1.2.0', '1.3.0-rc.1'],
    sampleId: 'bgrp_ipc_004',
    errorMessage: 'SSE 流式重连超时导致对话卡片状态卡死',
  },
  {
    fingerprint: 'ERR_PYTHON_EMBED_MISSING',
    errorCode: 'ERR_PYTHON_EMBED_MISSING',
    sourceProcess: 'main',
    severity: 'P2',
    status: 'resolved',
    occurrences: 1,
    affectedUsers: 1,
    lastSeenAt: iso(days(1)),
    appVersions: ['1.2.0'],
    sampleId: 'bgrp_py_005',
    errorMessage: '内置便携版 Excel 解析组件缺失校验失败',
  },
];

const bugDetails: Record<string, Omit<BugDetail, keyof BugGroup>> = {
  ERR_MCP_FS_EACCES: {
    stackTrace: `Error: EACCES: permission denied, open '[已自动脱敏: 本地路径]'
    at LocalFsGuard.assertInsideWorkspace (main/mcp/fs-guard.js:84:15)
    at LocalMcpHost.invokeTool (main/mcp/host.js:211:22)
    at IpcMainImpl.<anonymous> (main/ipc/router.js:59:11)`,
    breadcrumbs: [
      {
        ts: iso(minutes(23)),
        type: 'UI',
        message: '用户拖入本地文件 [已自动脱敏: 本地路径] 至 SF/DX 课题初审员',
      },
      {
        ts: iso(minutes(22)),
        type: 'IPC',
        message: 'Renderer -> Main: invoke local-filesystem:read (Token: [已自动脱敏: Token])',
      },
      {
        ts: iso(minutes(22)),
        type: 'GUARD',
        message: '检测到符号链接指向授权目录外，触发 Workspace Sandbox 拦截',
      },
      {
        ts: iso(minutes(22)),
        type: 'CRASH',
        message: '抛出 ERR_MCP_FS_EACCES 并自动脱敏上报至内网控制面',
      },
    ],
    osVersion: 'Windows 11 23H2',
    githubIssueMarkdown: '',
  },
  ERR_PLAYWRIGHT_CTX_CRASH: {
    stackTrace: `TargetClosedError: Target page, context or browser has been closed
    at PlaywrightRunner.fillForm (main/mcp/playwright.js:142:19)
    at async LocalMcpHost.dispatch (main/mcp/host.js:189:12)`,
    breadcrumbs: [
      {
        ts: iso(minutes(75)),
        type: 'MCP',
        message: '启动独立 userDataDir 浏览器实例访问 sfdx-intranet.corp.local',
      },
      {
        ts: iso(minutes(74)),
        type: 'NET',
        message: '拉取课题台账成功，业务内容 [已自动脱敏: 业务正文]',
      },
      {
        ts: iso(minutes(74)),
        type: 'CRASH',
        message: 'Chromium 渲染子进程 OOM 退出 (ERR_PLAYWRIGHT_CTX_CRASH)',
      },
    ],
    osVersion: 'Windows 10 22H2',
    githubIssueMarkdown: '',
  },
  ERR_DIFY_MCP_504: {
    stackTrace: `HttpTimeoutError: 504 Gateway Timeout from https://dify.corp.local/mcp/sse
    at DifyMcpClient.callWorkflow (main/mcp/dify.js:118:17)
    at LocalMcpHost.dispatch (main/mcp/host.js:194:10)`,
    breadcrumbs: [
      { ts: iso(hours(3)), type: 'UI', message: '员工触发 SF/DX 课题初审员执行历史查重' },
      { ts: iso(hours(3)), type: 'AUTH', message: '透传 OBO 身份令牌 [已自动脱敏: Token]' },
      {
        ts: iso(hours(3)),
        type: 'CRASH',
        message: 'Dify 响应超过 30s，客户端自动脱敏上报 ERR_DIFY_MCP_504',
      },
    ],
    osVersion: 'Windows 11 23H2',
    githubIssueMarkdown: '',
  },
  ERR_IPC_TIMEOUT: {
    stackTrace: `TimeoutError: SSE stream reconnect exceeded 15000ms
    at StreamClient.reconnect (renderer/net/sse.ts:97:13)
    at EventSource.onerror (renderer/net/sse.ts:62:9)`,
    breadcrumbs: [
      { ts: iso(hours(6)), type: 'NET', message: '内网 Wi-Fi 切换导致 SSE 长连接断开' },
      {
        ts: iso(hours(6)),
        type: 'AUTH',
        message: '携带 lastEventId 发起静默重连，鉴权头 [已自动脱敏: Token]',
      },
      {
        ts: iso(hours(6)),
        type: 'ERROR',
        message: '超过 15s 未收到网关心跳，上报 ERR_IPC_TIMEOUT',
      },
    ],
    osVersion: 'Windows 11 23H2',
    githubIssueMarkdown: '',
  },
  ERR_PYTHON_EMBED_MISSING: {
    stackTrace: `Error: ENOENT: embedded python runtime not found in resources/py-embed
    at CliSandbox.verifyRuntime (main/mcp/cli.js:48:11)`,
    breadcrumbs: [
      { ts: iso(days(1)), type: 'BOOT', message: '客户端启动自检内置 Python 沙箱目录' },
      {
        ts: iso(days(1)),
        type: 'ERROR',
        message: '被本地杀毒软件误隔离 python311.dll，已加入企业白名单解决',
      },
    ],
    osVersion: 'Windows 10 21H2',
    githubIssueMarkdown: '',
  },
};

export function buildBugDetail(group: BugGroup): BugDetail {
  const extra = bugDetails[group.fingerprint] ?? {
    stackTrace: null,
    breadcrumbs: [],
    osVersion: null,
    githubIssueMarkdown: '',
  };
  const detail: BugDetail = { ...group, ...extra };
  detail.githubIssueMarkdown = buildGithubIssue(detail);
  return detail;
}

export function buildGithubIssue(detail: BugDetail): string {
  const lines = [
    `### [${detail.severity}] ${detail.fingerprint}: ${detail.errorMessage}`,
    '',
    `- **Source process**: ${detail.sourceProcess}`,
    `- **Client versions**: ${detail.appVersions.join(', ') || '—'}`,
    `- **OS**: ${detail.osVersion ?? '—'}`,
    `- **Occurrences / affected users**: ${detail.occurrences} / ${detail.affectedUsers}`,
    `- **First sample**: ${detail.sampleId}`,
    '',
    '```text',
    detail.stackTrace ?? '(no stack trace)',
    '```',
    '',
    '> 诊断包已由客户端本地脱敏（Token / 本地路径 / 业务正文）。',
  ];
  return lines.join('\n');
}

export const initialAssets: AssetReview[] = [
  {
    id: 'ar-001',
    assetType: 'ai_employee',
    assetId: 'emp-sfdx-reviewer',
    assetName: 'SF/DX 课题初审员',
    assetVersion: '1.1.0',
    targetVisibility: 'company',
    submitterName: '数字化推进部 · 王五',
    status: 'pending',
    evalPassRate: 0.964,
    securityScanStatus: 'passed',
    reviewComment: null,
    createdAt: iso(hours(5)),
  },
  {
    id: 'ar-002',
    assetType: 'ai_employee',
    assetId: 'emp-procurement-compare',
    assetName: '采购比价助手',
    assetVersion: '1.0.0',
    targetVisibility: 'department',
    submitterName: '供应链中心 · 赵六',
    status: 'pending',
    evalPassRate: 0.91,
    securityScanStatus: 'passed',
    reviewComment: null,
    createdAt: iso(hours(9)),
  },
  {
    id: 'ar-003',
    assetType: 'skill',
    assetId: 'skill-contract-diff',
    assetName: '合同条款比对 Skill',
    assetVersion: '0.9.2',
    targetVisibility: 'company',
    submitterName: '法务合规部 · 陈静',
    status: 'pending',
    evalPassRate: 0.72,
    securityScanStatus: 'pending',
    reviewComment: null,
    createdAt: iso(hours(12)),
  },
  {
    id: 'ar-004',
    assetType: 'skill',
    assetId: 'skill-sfdx-roi',
    assetName: 'SF/DX ROI 合理性校验',
    assetVersion: '1.0.0',
    targetVisibility: 'company',
    submitterName: '数字化推进部 · 王五',
    status: 'approved',
    evalPassRate: 0.93,
    securityScanStatus: 'passed',
    reviewComment: '指标满足门禁，批准公司级发布。',
    createdAt: iso(days(3)),
  },
  {
    id: 'ar-005',
    assetType: 'ai_employee',
    assetId: 'emp-vendor-risk',
    assetName: '供应商风险扫描助手',
    assetVersion: '0.4.0',
    targetVisibility: 'company',
    submitterName: '供应链中心 · 赵六',
    status: 'rejected',
    evalPassRate: 0.79,
    securityScanStatus: 'failed',
    reviewComment: '静态扫描发现未声明的外部网络调用，先修复后重新提交。',
    createdAt: iso(days(4)),
  },
];

export const initialQuotas: DepartmentQuota[] = [
  {
    id: 'dept-digital',
    code: 'DIGI',
    name: '数字化推进部',
    monthlyBudgetCny: 3000,
    usedCny: 1420,
    memberCount: 28,
    degraded: false,
  },
  {
    id: 'dept-supply',
    code: 'SUPPLY',
    name: '供应链中心',
    monthlyBudgetCny: 2000,
    usedCny: 1980,
    memberCount: 26,
    degraded: true,
  },
  {
    id: 'dept-legal',
    code: 'LEGAL',
    name: '法务合规部',
    monthlyBudgetCny: 2000,
    usedCny: 860,
    memberCount: 8,
    degraded: false,
  },
  {
    id: 'dept-finance',
    code: 'FIN',
    name: '财务部',
    monthlyBudgetCny: 1500,
    usedCny: 410,
    memberCount: 12,
    degraded: false,
  },
  {
    id: 'dept-it',
    code: 'IT',
    name: 'IT 测试组',
    monthlyBudgetCny: 800,
    usedCny: 120,
    memberCount: 10,
    degraded: false,
  },
];

export const initialConnectors: McpToolRecord[] = [
  {
    id: 'mcp-litellm',
    toolKey: 'litellm-gateway',
    name: 'LiteLLM 统一网关',
    transportType: 'cloud_http',
    riskLevel: 'low',
    status: 'active',
    endpointOrCmd: 'https://litellm.corp.internal/v1',
  },
  {
    id: 'mcp-dify',
    toolKey: 'dify-workflow',
    name: 'Dify 商用版工作流',
    transportType: 'cloud_http',
    riskLevel: 'medium',
    status: 'active',
    endpointOrCmd: 'http://127.0.0.1:9/stub/dify-mcp',
    mock: true,
  },
  {
    id: 'mcp-teams',
    toolKey: 'teams-bot',
    name: 'Microsoft Teams 审批 Bot',
    transportType: 'cloud_http',
    riskLevel: 'medium',
    status: 'active',
    endpointOrCmd: 'http://127.0.0.1:9/stub/teams-bot',
    mock: true,
  },
  {
    id: 'mcp-fs',
    toolKey: 'local-filesystem',
    name: '本地文件沙箱',
    transportType: 'local_stdio',
    riskLevel: 'high',
    status: 'active',
    endpointOrCmd: 'node mcp/fs-host.js --sandbox _agent_output',
  },
  {
    id: 'mcp-playwright',
    toolKey: 'local-playwright',
    name: 'Playwright 内网浏览器',
    transportType: 'local_stdio',
    riskLevel: 'high',
    status: 'active',
    endpointOrCmd: 'node mcp/playwright-host.js --isolated-profile',
  },
  {
    id: 'mcp-cli',
    toolKey: 'local-cli',
    name: '本地 CLI 沙箱（已禁用）',
    transportType: 'local_stdio',
    riskLevel: 'high',
    status: 'disabled',
    endpointOrCmd: 'spawn allowlist: git, node, pnpm',
  },
];

const auditSeeds: Array<{
  action: string;
  source: 'admin' | 'session';
  actor: string;
  targetType: string;
  targetId: string;
  risk: 'low' | 'medium' | 'high';
  detail: Record<string, unknown>;
  ago: number;
}> = [
  {
    action: 'Bug 上报',
    source: 'session',
    actor: 'Client Telemetry',
    targetType: 'bug',
    targetId: 'ERR_MCP_FS_EACCES',
    risk: 'medium',
    detail: { fingerprint: 'ERR_MCP_FS_EACCES', version: '1.3.0-rc.1', os: 'Windows 11 23H2' },
    ago: minutes(22),
  },
  {
    action: 'OTA 灰度调整',
    source: 'admin',
    actor: 'admin@corp.local',
    targetType: 'release',
    targetId: 'v1.3.0-rc.1',
    risk: 'high',
    detail: { rolloutPercentage: 15, dept: '数字化推进部' },
    ago: hours(2),
  },
  {
    action: '策略下发',
    source: 'admin',
    actor: 'admin@corp.local',
    targetType: 'policy',
    targetId: 'Policy v24',
    risk: 'high',
    detail: { scope: 'company', lockedFields: 4, acked: 142, total: 142 },
    ago: days(2),
  },
  {
    action: '全员通知',
    source: 'admin',
    actor: 'admin@corp.local',
    targetType: 'notice',
    targetId: 'notice-1',
    risk: 'low',
    detail: { title: 'Bluejay v1.3.0-rc.1 灰度试点开启', delivered: 28, total: 28 },
    ago: days(2) + hours(1),
  },
  {
    action: '资产审批',
    source: 'admin',
    actor: 'admin@corp.local',
    targetType: 'asset',
    targetId: 'skill-sfdx-roi',
    risk: 'medium',
    detail: { decision: 'approved', evalPassRate: 0.93 },
    ago: days(3),
  },
  {
    action: 'Guard 拦截',
    source: 'session',
    actor: 'Mandate Guard',
    targetType: 'task',
    targetId: 'task_sfdx_0917',
    risk: 'high',
    detail: { reason: 'high_risk_write', action: '向内网课题系统回写初审意见' },
    ago: hours(7),
  },
  {
    action: '审批决策',
    source: 'session',
    actor: '王五',
    targetType: 'approval',
    targetId: 'appr_4421',
    risk: 'high',
    detail: { decision: 'approved', action: '向内网课题系统回写初审意见' },
    ago: hours(8),
  },
  {
    action: '登录',
    source: 'admin',
    actor: 'admin@corp.local',
    targetType: 'account',
    targetId: 'usr-admin-001',
    risk: 'low',
    detail: { ip: '10.20.4.18', ua: 'Edge 131' },
    ago: hours(9),
  },
  {
    action: '配额调整',
    source: 'admin',
    actor: 'admin@corp.local',
    targetType: 'department',
    targetId: 'dept-supply',
    risk: 'medium',
    detail: { from: 1800, to: 2000 },
    ago: days(1),
  },
  {
    action: 'Bug 处理',
    source: 'admin',
    actor: 'admin@corp.local',
    targetType: 'bug',
    targetId: 'ERR_PLAYWRIGHT_CTX_CRASH',
    risk: 'medium',
    detail: { from: 'open', to: 'triaging' },
    ago: hours(4),
  },
  {
    action: '全员通知撤回',
    source: 'admin',
    actor: 'admin@corp.local',
    targetType: 'notice',
    targetId: 'notice-3',
    risk: 'medium',
    detail: { title: '本周六 02:00 LiteLLM 网关例行升级' },
    ago: days(8),
  },
  {
    action: 'OTA 发包',
    source: 'admin',
    actor: 'admin@corp.local',
    targetType: 'release',
    targetId: 'v1.3.0-rc.1',
    risk: 'high',
    detail: { installer: 'Bluejay-Setup-1.3.0-rc.1.exe', sha512Verified: true },
    ago: days(2) + hours(2),
  },
  {
    action: '策略下发',
    source: 'admin',
    actor: 'admin@corp.local',
    targetType: 'policy',
    targetId: 'Policy v23',
    risk: 'high',
    detail: { scope: 'company', lockedFields: 3 },
    ago: days(9),
  },
  {
    action: '配额降级',
    source: 'session',
    actor: 'LiteLLM Gateway',
    targetType: 'department',
    targetId: 'dept-supply',
    risk: 'medium',
    detail: { usedCny: 1980, budget: 2000, degraded: true },
    ago: days(1) + hours(6),
  },
  {
    action: 'Bug 上报',
    source: 'session',
    actor: 'Client Telemetry',
    targetType: 'bug',
    targetId: 'ERR_DIFY_MCP_504',
    risk: 'medium',
    detail: { fingerprint: 'ERR_DIFY_MCP_504', version: '1.3.0-rc.1' },
    ago: hours(3),
  },
  {
    action: '登录失败',
    source: 'admin',
    actor: 'unknown@corp.local',
    targetType: 'account',
    targetId: null as unknown as string,
    risk: 'medium',
    detail: { attempts: 2, reason: 'invalid_password' },
    ago: days(2) + hours(5),
  },
  {
    action: '资产提交',
    source: 'admin',
    actor: '陈静',
    targetType: 'asset',
    targetId: 'skill-contract-diff',
    risk: 'medium',
    detail: { targetVisibility: 'company', evalPassRate: 0.72 },
    ago: hours(12),
  },
  {
    action: '策略确认',
    source: 'session',
    actor: 'Client 142',
    targetType: 'policy',
    targetId: 'Policy v24',
    risk: 'low',
    detail: { ack: true, version: 24 },
    ago: days(2) + minutes(3),
  },
  {
    action: 'OTA 回滚',
    source: 'admin',
    actor: 'admin@corp.local',
    targetType: 'release',
    targetId: 'v1.1.5',
    risk: 'high',
    detail: { target: 'v1.2.0' },
    ago: days(18),
  },
  {
    action: 'Skill 安全扫描',
    source: 'session',
    actor: 'Scanner Worker',
    targetType: 'skill',
    targetId: 'skill-contract-diff',
    risk: 'medium',
    detail: { status: 'pending', rules: 128 },
    ago: hours(11),
  },
  {
    action: '账号创建',
    source: 'admin',
    actor: 'admin@corp.local',
    targetType: 'account',
    targetId: 'usr-dept-019',
    risk: 'low',
    detail: { role: 'dept_admin', department: '法务合规部' },
    ago: days(6),
  },
  {
    action: '审批过期',
    source: 'session',
    actor: 'System',
    targetType: 'approval',
    targetId: 'appr_4390',
    risk: 'medium',
    detail: { reason: 'ttl_expired' },
    ago: days(4),
  },
  {
    action: '全员通知',
    source: 'admin',
    actor: 'admin@corp.local',
    targetType: 'notice',
    targetId: 'notice-2',
    risk: 'medium',
    detail: { title: '安全提醒', delivered: 142, read: 131 },
    ago: days(5),
  },
  {
    action: '策略草案保存',
    source: 'admin',
    actor: 'admin@corp.local',
    targetType: 'policy',
    targetId: 'Policy v24-draft',
    risk: 'low',
    detail: { scope: 'company' },
    ago: days(3) + hours(2),
  },
  {
    action: '任务完成',
    source: 'session',
    actor: 'SF/DX 课题初审员',
    targetType: 'task',
    targetId: 'task_sfdx_0916',
    risk: 'low',
    detail: { status: 'COMPLETED', costCny: 1.82, tokens: 18420 },
    ago: hours(10),
  },
  {
    action: 'OTA 发包',
    source: 'admin',
    actor: 'admin@corp.local',
    targetType: 'release',
    targetId: 'v1.2.0',
    risk: 'high',
    detail: { installer: 'Bluejay-Setup-1.2.0.exe', rollout: 100 },
    ago: days(18),
  },
  {
    action: '策略下发',
    source: 'admin',
    actor: '王五',
    targetType: 'policy',
    targetId: 'Dept Policy v7',
    risk: 'medium',
    detail: { scope: 'department', department: '数字化推进部' },
    ago: days(5),
  },
  {
    action: 'Bug 处理',
    source: 'admin',
    actor: 'admin@corp.local',
    targetType: 'bug',
    targetId: 'ERR_PYTHON_EMBED_MISSING',
    risk: 'low',
    detail: { to: 'resolved' },
    ago: days(1) + hours(3),
  },
];

export const initialAudit: AuditLogEntry[] = auditSeeds
  .sort((a, b) => a.ago - b.ago)
  .map((seed, index) => ({
    id: 1000 - index,
    source: seed.source,
    actorName: seed.actor,
    action: seed.action,
    targetType: seed.targetType,
    targetId: seed.targetId ?? null,
    riskLevel: seed.risk,
    detail: seed.detail,
    createdAt: iso(seed.ago),
  }));

export interface MockAccount {
  id: string;
  email: string;
  name: string;
  role: 'employee' | 'dept_admin' | 'platform_admin';
  status: 'active' | 'disabled';
  employeeNo: string | null;
  departmentId: string;
  departmentName: string;
  createdAt: string;
}

function qualityTotals(total: number, accepted: number, corrected: number, rejected: number): EvalQualityTotals {
  const rate = (n: number) => (total > 0 ? Math.round((n / total) * 10000) / 10000 : null);
  return {
    total,
    accepted,
    corrected,
    rejected,
    acceptRate: rate(accepted),
    rejectRate: rate(rejected),
    correctionRate: rate(corrected),
  };
}

/** 演示用质量聚合：口径与真实接口一致，不含业务正文。 */
export function makeEvalQuality(): EvalQualityReport {
  const employees = [
    { employeeKey: 'sfdx-project-reviewer', employeeName: 'SF/DX 课题初审员', employeeVersion: '1.0.1', total: 128, accepted: 112, corrected: 12, rejected: 4, lastFeedbackAt: iso(hours(2)) },
    { employeeKey: 'contract-clause-reviewer', employeeName: '合同条款比对员', employeeVersion: '0.9.2', total: 64, accepted: 55, corrected: 7, rejected: 2, lastFeedbackAt: iso(hours(9)) },
    { employeeKey: 'expense-auditor', employeeName: '差旅报销稽核员', employeeVersion: '1.2.0', total: 21, accepted: 14, corrected: 5, rejected: 2, lastFeedbackAt: iso(days(1) + hours(3)) },
    { employeeKey: 'meeting-minutes', employeeName: '会议纪要整理员', employeeVersion: '1.0.3', total: 9, accepted: 8, corrected: 1, rejected: 0, lastFeedbackAt: iso(days(2)) },
  ].map((row) => ({ ...row, ...qualityTotals(row.total, row.accepted, row.corrected, row.rejected) }));

  const versions = employees.map((row) => ({
    employeeKey: row.employeeKey,
    employeeName: row.employeeName,
    employeeVersion: row.employeeVersion,
    lastFeedbackAt: row.lastFeedbackAt,
    ...qualityTotals(row.total, row.accepted, row.corrected, row.rejected),
  }));

  const skills = [
    { stepSkill: 'sfdx-review-report-gen@1.0.1', total: 118, accepted: 104, corrected: 12, rejected: 2, lastFeedbackAt: iso(hours(2)) },
    { stepSkill: 'sfdx-roi-sanity-check@1.0.0', total: 52, accepted: 46, corrected: 4, rejected: 2, lastFeedbackAt: iso(hours(9)) },
    { stepSkill: 'sfdx-duplicate-and-align@1.0.2', total: 28, accepted: 23, corrected: 3, rejected: 2, lastFeedbackAt: iso(days(1)) },
    { stepSkill: 'local-doc-extract@1.1.0', total: 18, accepted: 12, corrected: 4, rejected: 2, lastFeedbackAt: iso(days(2)) },
    { stepSkill: null, total: 6, accepted: 4, corrected: 2, rejected: 0, lastFeedbackAt: iso(days(3)) },
  ].map((row) => ({ ...row, ...qualityTotals(row.total, row.accepted, row.corrected, row.rejected) }));

  return {
    generatedAt: new Date().toISOString(),
    rangeDays: 30,
    totals: qualityTotals(222, 189, 25, 8),
    employees,
    versions,
    skills,
  };
}

export interface MockState {
  user: UserProfile;
  overview: OverviewStats;
  policies: ManagedPolicyRecord[];
  releases: OtaRelease[];
  notices: BroadcastNotice[];
  bugs: BugGroup[];
  assets: AssetReview[];
  quotas: DepartmentQuota[];
  audit: AuditLogEntry[];
  connectors: McpToolRecord[];
  accounts: MockAccount[];
  evalQuality: EvalQualityReport;
  llm: { baseUrl: string | null; model: string; apiKeyConfigured: boolean; apiKeyHint: string | null; source: 'database' | 'env' | 'none' };
  seq: number;
}

export function createMockState(): MockState {
  return {
    user: { ...mockUser },
    overview: structuredClone(overviewStats),
    policies: structuredClone(initialPolicies),
    releases: structuredClone(initialReleases),
    notices: structuredClone(initialNotices),
    bugs: structuredClone(initialBugs),
    assets: structuredClone(initialAssets),
    quotas: structuredClone(initialQuotas),
    audit: structuredClone(initialAudit),
    connectors: structuredClone(initialConnectors),
    accounts: structuredClone(initialAccounts),
    evalQuality: makeEvalQuality(),
    llm: { baseUrl: 'http://litellm.internal:4000/v1', model: 'internal-fast', apiKeyConfigured: true, apiKeyHint: '••••8f3a', source: 'database' },
    seq: 100,
  };
}

export function nextId(state: MockState, prefix: string): string {
  state.seq += 1;
  return `${prefix}-${state.seq}`;
}

export const initialAccounts: MockAccount[] = [
  {
    id: 'usr-admin-001',
    email: MOCK_LOGIN_EMAIL,
    name: '张启明',
    role: 'platform_admin',
    status: 'active',
    employeeNo: 'A0001',
    departmentId: 'dept-digital',
    departmentName: '数字化推进部',
    createdAt: iso(days(320)),
  },
  {
    id: 'usr-dept-002',
    email: 'liuwei@corp.local',
    name: '刘伟',
    role: 'dept_admin',
    status: 'active',
    employeeNo: 'A0032',
    departmentId: 'dept-supply',
    departmentName: '供应链中心',
    createdAt: iso(days(210)),
  },
  {
    id: 'usr-emp-003',
    email: 'chenyu@corp.local',
    name: '陈宇',
    role: 'employee',
    status: 'active',
    employeeNo: 'A0117',
    departmentId: 'dept-supply',
    departmentName: '供应链中心',
    createdAt: iso(days(120)),
  },
  {
    id: 'usr-emp-004',
    email: 'zhaomin@corp.local',
    name: '赵敏',
    role: 'employee',
    status: 'disabled',
    employeeNo: 'A0145',
    departmentId: 'dept-digital',
    departmentName: '数字化推进部',
    createdAt: iso(days(64)),
  },
];
