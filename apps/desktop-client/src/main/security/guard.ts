import { outputPathFor, resolveInsideAnyRoot, SandboxViolation, type ResolvedSandboxPath } from './path-sandbox';
import type { LocalToolName, MandateScope } from '@agentdesk/shared-types';

export type GuardErrorCode =
  | 'SIGNATURE_MISSING'
  | 'SIGNATURE_INVALID'
  | 'TOOL_DENIED'
  | 'TOOL_NOT_ALLOWED'
  | 'MANDATE_EXPIRED'
  | 'INVALID_ARGS'
  | 'PATH_OUTSIDE'
  | 'WRITE_POLICY';

export interface GuardDecision {
  ok: boolean;
  code?: GuardErrorCode;
  reason?: string;
  resolved?: ResolvedSandboxPath;
}

export interface GuardContext {
  roots: string[];
  now?: () => number;
}

export function verifyMandateSignature(signature: unknown): { ok: boolean; reason?: string } {
  if (typeof signature !== 'string' || signature.trim() === '') {
    return { ok: false, reason: 'Mandate 签名字段缺失' };
  }
  const trimmed = signature.trim();
  if (trimmed.length < 24) return { ok: false, reason: 'Mandate 签名长度异常' };
  if (!/^[A-Za-z0-9+/=_-]+$/.test(trimmed)) return { ok: false, reason: 'Mandate 签名格式非法' };
  return { ok: true };
}

function pathArgs(tool: LocalToolName, args: Record<string, unknown>): string[] {
  if (typeof args.path === 'string') return [args.path];
  if (Array.isArray(args.paths) && args.paths.every((p) => typeof p === 'string')) return args.paths as string[];
  // write_output 由服务端传 {folder,name}（控制面可能是另一台机器，不做路径拼接），
  // 这里在桌面端算出 <folder>/_agent_output/<safeName> 再做沙箱校验。
  if (tool === 'local-filesystem.write_output' && typeof args.folder === 'string' && typeof args.name === 'string') {
    try {
      return [outputPathFor(args.folder, args.name)];
    } catch {
      return [];
    }
  }
  return [];
}

/**
 * Local Guard: runs in the main process before every local MCP tool execution.
 * Verifies the mandate signature is present/bound, the tool is allowed, the mandate is live,
 * and every path argument resolves inside the authorized roots (realpath checked).
 */
export function authorizeLocalTool(
  tool: LocalToolName,
  args: Record<string, unknown>,
  scope: MandateScope,
  context: GuardContext
): GuardDecision {
  if (!Array.isArray(scope.allowTools) || !Array.isArray(scope.denyTools)) {
    return { ok: false, code: 'INVALID_ARGS', reason: 'Mandate 授权范围缺失' };
  }
  if (scope.denyTools.includes(tool)) {
    return { ok: false, code: 'TOOL_DENIED', reason: `工具被 Mandate 明确拒绝：${tool}` };
  }
  if (!scope.allowTools.includes(tool)) {
    return { ok: false, code: 'TOOL_NOT_ALLOWED', reason: `工具不在 Mandate 允许列表：${tool}` };
  }

  const now = context.now?.() ?? Date.now();
  const expires = Date.parse(scope.expiresAt);
  if (Number.isFinite(expires) && expires < now - 60_000) {
    return { ok: false, code: 'MANDATE_EXPIRED', reason: 'Mandate 已过期' };
  }

  if (tool === 'local-filesystem.write_output' && scope.writePolicy === 'none') {
    return { ok: false, code: 'WRITE_POLICY', reason: 'Mandate write_policy=none，禁止任何写操作' };
  }

  const paths = pathArgs(tool, args);
  if (!paths.length) {
    return { ok: false, code: 'INVALID_ARGS', reason: '缺少 path/paths 参数' };
  }
  try {
    let lastResolved: ResolvedSandboxPath | undefined;
    for (const target of paths) {
      lastResolved = resolveInsideAnyRoot(
        context.roots,
        target,
        tool === 'local-filesystem.write_output' ? 'write' : 'read'
      );
    }
    return { ok: true, resolved: lastResolved };
  } catch (error) {
    if (error instanceof SandboxViolation) {
      return { ok: false, code: 'PATH_OUTSIDE', reason: error.message };
    }
    return { ok: false, code: 'PATH_OUTSIDE', reason: (error as Error).message };
  }
}

/** Entry point used by the WS `local_tool_call` handler: signature + scope checks first. */
export function authorizeLocalToolCall(
  call: { tool: LocalToolName; args: Record<string, unknown>; mandateSignature: string; mandateScope: MandateScope },
  context: GuardContext
): GuardDecision {
  const signature = verifyMandateSignature(call.mandateSignature);
  if (!signature.ok) {
    return { ok: false, code: 'SIGNATURE_MISSING', reason: signature.reason };
  }
  return authorizeLocalTool(call.tool, call.args, call.mandateScope, context);
}
