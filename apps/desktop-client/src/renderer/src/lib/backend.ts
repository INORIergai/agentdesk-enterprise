import type {
  AiEmployeeSummary,
  AiEmployeeDetail,
  AppendTaskMessageInput,
  AppendTaskMessageResult,
  SkillSummary,
  TaskDetail,
  TaskSummary,
  ApprovalDto,
  StreamEvent,
  McpToolRecord,
  PluginSummary,
  Deliverable,
} from '@agentdesk/shared-types';
import type { AppInfo } from '../../../shared/ipc';
import { mockBackend } from './mock';

let info: AppInfo | null = null;

export async function initBackend(): Promise<AppInfo> {
  if (!info) info = await window.agentAPI.app.getInfo();
  return info;
}

export function isMock(): boolean {
  return Boolean(info?.mock);
}

export function appInfo(): AppInfo | null {
  return info;
}

/** Re-read AppInfo (e.g. after the user changes the control-plane address) and refresh the cache. */
export async function refreshBackend(): Promise<AppInfo> {
  info = await window.agentAPI.app.getInfo();
  return info;
}

async function authToken(): Promise<string> {
  try {
    return await window.agentAPI.auth.getAccessToken();
  } catch {
    return '';
  }
}

/** 渲染层所有请求都必须落到已配置的控制面；空地址会导致相对路径请求（app:// 404）且服务端无日志。 */
async function requireBaseUrl(): Promise<string> {
  if (!info) info = await window.agentAPI.app.getInfo();
  const base = info?.controlPlaneUrl?.replace(/\/+$/, '');
  if (!base) throw new Error('尚未配置控制面地址，请在登录页填写后重试');
  return base;
}

async function http<T>(path: string, init: RequestInit = {}): Promise<T> {
  const base = await requireBaseUrl();
  const token = await authToken();
  const headers: Record<string, string> = {
    authorization: `Bearer ${token}`,
    ...(init.body ? { 'content-type': 'application/json' } : {}),
    ...((init.headers as Record<string, string>) ?? {}),
  };
  const res = await fetch(`${base}${path}`, { ...init, headers }).catch((error) => {
    // 渲染层网络失败（CSP/地址不可达/证书）必须留痕，便于主进程日志排查。
    console.error(`[api] ${init.method ?? 'GET'} ${base}${path} failed`, error);
    throw error;
  });
  if (!res.ok) {
    console.error(`[api] ${init.method ?? 'GET'} ${base}${path} -> HTTP ${res.status}`);
  }
  if (!res.ok) {
    let message = `HTTP ${res.status}`;
    try {
      const body = (await res.json()) as { error?: { message?: string } };
      message = body.error?.message ?? message;
    } catch {
      /* ignore */
    }
    throw new Error(message);
  }
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

// ---------------------------------------------------------------- market
export async function listEmployees(scope?: string): Promise<AiEmployeeSummary[]> {
  if (isMock()) return mockBackend.listEmployees(scope);
  return http(`/api/market/employees${scope ? `?scope=${scope}` : ''}`);
}

export async function getEmployee(key: string): Promise<AiEmployeeDetail> {
  if (isMock()) return mockBackend.getEmployee(key);
  return http(`/api/market/employees/${encodeURIComponent(key)}`);
}

export async function listSkills(): Promise<SkillSummary[]> {
  if (isMock()) return mockBackend.listSkills();
  return http('/api/market/skills');
}

// ---------------------------------------------------------------- tasks
export async function createTask(input: {
  employeeKey: string;
  inputFiles: Array<{ name: string; path: string; text?: string }>;
  prompt: string;
  context?: string;
  mode?: 'ask' | 'auto' | 'full';
  workspace?: string;
  /** 客户端已加载的托管策略版本；控制面开启握手校验时用于比对 */
  policyVersion?: number;
}): Promise<TaskSummary> {
  if (isMock()) return mockBackend.createTask(input);
  return http('/api/tasks', { method: 'POST', body: JSON.stringify(input) });
}

export async function listTasks(): Promise<TaskSummary[]> {
  if (isMock()) return mockBackend.listTasks();
  return http('/api/tasks');
}

export async function getTask(id: string): Promise<TaskDetail> {
  if (isMock()) return mockBackend.getTask(id);
  return http(`/api/tasks/${id}`);
}

export async function cancelTask(id: string): Promise<TaskSummary> {
  if (isMock()) return mockBackend.cancelTask(id);
  return http(`/api/tasks/${id}/cancel`, { method: 'POST' });
}

/** 回答澄清追问：不新增轮次，只把口径写回本轮后从同一轮继续执行。 */
export async function answerElicitation(
  id: string,
  elicitationId: string,
  input: { value?: string; text?: string },
): Promise<AppendTaskMessageResult> {
  if (isMock()) {
    return mockBackend.appendTaskMessage(id, { content: input.text ?? input.value ?? '' });
  }
  return http(`/api/tasks/${id}/elicitation/${encodeURIComponent(elicitationId)}/answer`, {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

/** 任务内多轮：追加追问 / 编辑上一条 / 重新生成。 */
export async function appendTaskMessage(
  id: string,
  input: AppendTaskMessageInput,
): Promise<AppendTaskMessageResult> {
  if (isMock()) return mockBackend.appendTaskMessage(id, input);
  return http(`/api/tasks/${id}/messages`, {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export async function observe(
  taskId: string,
  verdict: 'accepted' | 'corrected' | 'rejected',
  correction?: string,
  meta?: { deliverableId?: string; stepRef?: string },
): Promise<void> {
  if (isMock()) return mockBackend.observe(taskId, verdict);
  await http(`/api/tasks/${taskId}/observe`, {
    method: 'POST',
    body: JSON.stringify({ verdict, correction, ...meta }),
  });
}

export async function listApprovals(status = 'PENDING'): Promise<ApprovalDto[]> {
  if (isMock()) return mockBackend.listApprovals();
  return http(`/api/approvals?status=${status}`);
}

export async function decideApproval(
  id: string,
  decision: 'approved' | 'rejected',
  version: number,
  comment?: string,
): Promise<ApprovalDto> {
  if (isMock()) return mockBackend.decideApproval(id, decision);
  return http(`/api/approvals/${id}/decide`, {
    method: 'POST',
    body: JSON.stringify({ decision, version, comment, channel: 'desktop' }),
  });
}

/** SSE 订阅：真实模式用 fetch 流式解析（带 Bearer），mock 模式用内置脚本回放。 */
export async function streamTask(
  taskId: string,
  onEvent: (event: StreamEvent) => void,
  signal: AbortSignal,
  lastEventId = 0,
): Promise<void> {
  if (isMock()) return mockBackend.streamTask(taskId, onEvent, signal, lastEventId);
  const base = await requireBaseUrl();
  const token = await authToken();
  const res = await fetch(`${base}/api/tasks/${taskId}/stream`, {
    headers: {
      authorization: `Bearer ${token}`,
      accept: 'text/event-stream',
      ...(lastEventId > 0 ? { 'last-event-id': String(lastEventId) } : {}),
    },
    signal,
  });
  if (!res.ok || !res.body) throw new Error(`stream failed: ${res.status}`);
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let idx: number;
      while ((idx = buffer.indexOf('\n\n')) >= 0) {
        const chunk = buffer.slice(0, idx);
        buffer = buffer.slice(idx + 2);
        const data = chunk
          .split('\n')
          .filter((l) => l.startsWith('data:'))
          .map((l) => l.slice(5).trim())
          .join('\n');
        if (!data) continue;
        try {
          onEvent(JSON.parse(data) as StreamEvent);
        } catch {
          /* ignore malformed */
        }
      }
    }
  } finally {
    reader.releaseLock();
  }
}

// ---------------------------------------------------------------- approval
export interface ApproverOption {
  id: string;
  name: string;
  email: string;
  role: string;
  departmentName: string;
}

export interface ApproverSetting {
  approverId: string | null;
  approverName: string | null;
  candidates: ApproverOption[];
}

/** 审批人：员工自选（优先），未设置时服务端回退部门管理员/平台管理员。 */
export async function getApproverSetting(): Promise<ApproverSetting> {
  if (isMock()) return { approverId: null, approverName: null, candidates: [] };
  return http('/api/client/approver');
}

export async function setApprover(approverId: string | null): Promise<ApproverSetting> {
  if (isMock()) return { approverId, approverName: null, candidates: [] };
  return http('/api/client/approver', {
    method: 'PUT',
    body: JSON.stringify({ approverId }),
  });
}

// ---------------------------------------------------------------- misc
export async function listConnectors(): Promise<McpToolRecord[]> {
  if (isMock()) return mockBackend.listConnectors();
  return http('/api/connectors');
}

/** 插件目录：只包含管理员对全员开放的能力包。 */
export async function listPlugins(): Promise<PluginSummary[]> {
  if (isMock()) return mockBackend.listPlugins();
  return http('/api/plugins');
}

export interface UsageStats {
  heatmap: Array<{ day: string; count: number }>;
  trend: Array<{ day: string; tokens: number; costCny: number }>;
  totalTasks: number;
  totalCostCny: number;
}

export async function usageStats(): Promise<UsageStats> {
  if (isMock()) return mockBackend.usageStats();
  return http('/api/usage/stats');
}

export type { Deliverable };
