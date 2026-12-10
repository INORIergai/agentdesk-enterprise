import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import path from 'node:path';
import type { LocalToolName, MandateScope } from '@agentdesk/shared-types';
import type { LocalHealth, LocalToolLog } from '../../shared/ipc';
import { authorizeLocalToolCall, type GuardDecision } from '../security/guard';
import { outputPathFor, SandboxViolation, resolveInsideAnyRoot } from '../security/path-sandbox';
import { detectPlaywright } from './playwright-sandbox';

export interface LocalToolCall {
  callId: string;
  taskId: string;
  tool: LocalToolName;
  args: Record<string, unknown>;
  mandateSignature: string;
  mandateScope: MandateScope;
}

export interface LocalToolResult {
  ok: boolean;
  result?: unknown;
  error?: string;
  guardBlocked?: boolean;
}

const MAX_READ_BYTES = 5 * 1024 * 1024;
const MAX_LIST_ENTRIES = 500;

export class LocalMcpHost {
  private readonly getRoots: () => string[];
  private readonly onLog: (log: LocalToolLog) => void;
  private readonly aborted = new Set<string>();

  constructor(options: { getRoots: () => string[]; onLog: (log: LocalToolLog) => void }) {
    this.getRoots = options.getRoots;
    this.onLog = options.onLog;
  }

  abortTask(taskId: string): void {
    this.aborted.add(taskId);
  }

  private emit(call: LocalToolCall, ok: boolean, message: string, guardBlocked = false): void {
    this.onLog({
      id: call.callId,
      taskId: call.taskId,
      tool: call.tool,
      ok,
      guardBlocked,
      message,
      at: new Date().toISOString()
    });
  }

  async getHealth(): Promise<LocalHealth> {
    const playwright = await detectPlaywright();
    return {
      filesystem: 'ready',
      playwright: playwright.state === 'ready' ? 'ready' : playwright.state === 'not-installed' ? 'not-installed' : 'error',
      cli: 'ready'
    };
  }

  /** WS local_tool_call entry point: Guard first, then the in-process tool. */
  async execute(call: LocalToolCall): Promise<LocalToolResult> {
    if (this.aborted.has(call.taskId)) {
      this.aborted.delete(call.taskId);
      this.emit(call, false, '任务已被本地中止');
      return { ok: false, error: 'TASK_ABORTED' };
    }
    const decision = authorizeLocalToolCall(call, { roots: this.getRoots() });
    if (!decision.ok) {
      this.emit(call, false, `Guard 拦截：${decision.reason ?? decision.code}`, true);
      return { ok: false, error: `${decision.code}: ${decision.reason}`, guardBlocked: true };
    }
    try {
      const result = await this.runTool(call, decision);
      this.emit(call, true, `${call.tool} 执行完成`);
      return { ok: true, result };
    } catch (error) {
      const message = error instanceof SandboxViolation ? error.message : (error as Error).message;
      this.emit(call, false, `工具执行失败：${message}`, error instanceof SandboxViolation);
      return { ok: false, error: message, guardBlocked: error instanceof SandboxViolation };
    }
  }

  private async runTool(call: LocalToolCall, decision: GuardDecision): Promise<unknown> {
    const args = call.args ?? {};
    switch (call.tool) {
      case 'local-filesystem.list': {
        const resolved = decision.resolved ?? resolveInsideAnyRoot(this.getRoots(), String(args.path), 'read');
        const entries = await fs.readdir(resolved.resolvedPath, { withFileTypes: true });
        return {
          path: resolved.resolvedPath,
          entries: entries.slice(0, MAX_LIST_ENTRIES).map((entry) => {
            let size = 0;
            let mtime: string | null = null;
            try {
              const stat = fsSync.statSync(path.join(resolved.resolvedPath, entry.name));
              size = stat.size;
              mtime = stat.mtime.toISOString();
            } catch {
              // unreadable entry: still return metadata
            }
            return {
              name: entry.name,
              isDirectory: entry.isDirectory(),
              size,
              mtime
            };
          }),
          truncated: entries.length > MAX_LIST_ENTRIES
        };
      }
      case 'local-filesystem.read': {
        const resolved = decision.resolved ?? resolveInsideAnyRoot(this.getRoots(), String(args.path), 'read');
        const stat = await fs.stat(resolved.resolvedPath);
        if (!stat.isFile()) throw new Error('目标不是文件');
        if (stat.size > MAX_READ_BYTES) throw new Error('文件超过 5MB 读取上限');
        const buffer = await fs.readFile(resolved.resolvedPath);
        if (buffer.includes(0)) throw new Error('拒绝读取二进制文件');
        return {
          path: resolved.resolvedPath,
          relativePath: resolved.relativePath,
          size: stat.size,
          mtime: stat.mtime.toISOString(),
          encoding: 'utf8',
          content: buffer.toString('utf8')
        };
      }
      case 'local-filesystem.write_output': {
        const target =
          typeof args.path === 'string'
            ? args.path
            : outputPathFor(String(args.folder), String(args.name));
        const resolved = decision.resolved ?? resolveInsideAnyRoot(this.getRoots(), target, 'write');
        const content = typeof args.content === 'string' ? args.content : '';
        await fs.mkdir(path.dirname(resolved.resolvedPath), { recursive: true });
        await fs.writeFile(resolved.resolvedPath, content, 'utf8');
        return {
          path: resolved.resolvedPath,
          relativePath: resolved.relativePath,
          bytes: Buffer.byteLength(content, 'utf8')
        };
      }
      default:
        throw new Error(`不支持的本地工具：${String(call.tool)}`);
    }
  }
}
