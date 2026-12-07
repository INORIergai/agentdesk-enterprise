import { spawn } from 'node:child_process';
import path from 'node:path';

export interface CliPolicy {
  /** Executable basenames (without .exe), lower-case. */
  allowlist: string[];
  /** Kept for compatibility; this sandbox NEVER uses a shell regardless of the flag. */
  allowShell?: boolean;
}

export interface CliDecision {
  ok: boolean;
  code?: 'EMPTY_COMMAND' | 'NOT_ALLOWLISTED' | 'SHELL_FORBIDDEN' | 'INVALID_ARGS' | 'PATH_IN_COMMAND';
  reason?: string;
}

export const DEFAULT_CLI_ALLOWLIST = ['python', 'python3', 'py', 'git', 'node'];
/** Interpreters that can turn any string into arbitrary code are hard-denied even if allowlisted. */
const SHELL_DENYLIST = new Set(['cmd', 'cmd.exe', 'powershell', 'powershell.exe', 'pwsh', 'pwsh.exe', 'bash', 'sh', 'zsh', 'wsl']);
const ARG_METACHARS = /[&|;<>^`\r\n\0]|\$\(/;

export function normalizeExecutable(command: string): string {
  return path.basename(command.trim()).toLowerCase().replace(/\.exe$/i, '');
}

export function validateCliCommand(command: string, args: string[], policy: CliPolicy): CliDecision {
  if (typeof command !== 'string' || command.trim() === '') {
    return { ok: false, code: 'EMPTY_COMMAND', reason: '命令为空' };
  }
  const normalized = normalizeExecutable(command);
  if (SHELL_DENYLIST.has(normalized)) {
    return { ok: false, code: 'SHELL_FORBIDDEN', reason: `禁止调用 Shell：${normalized}` };
  }
  if (/[\\/:]/.test(command.trim())) {
    return { ok: false, code: 'PATH_IN_COMMAND', reason: '只允许白名单可执行文件名，禁止传入路径' };
  }
  const allow = new Set(policy.allowlist.map((item) => normalizeExecutable(item)));
  if (!allow.has(normalized)) {
    return { ok: false, code: 'NOT_ALLOWLISTED', reason: `命令不在白名单：${normalized}` };
  }
  if (!Array.isArray(args) || args.some((arg) => typeof arg !== 'string')) {
    return { ok: false, code: 'INVALID_ARGS', reason: '参数必须是字符串数组' };
  }
  for (const arg of args) {
    if (ARG_METACHARS.test(arg)) {
      return { ok: false, code: 'INVALID_ARGS', reason: `参数包含 Shell 元字符：${arg}` };
    }
  }
  return { ok: true };
}

export interface CliRunResult {
  code: number | null;
  signal: NodeJS.Signals | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
}

export interface CliRunOptions {
  cwd?: string;
  timeoutMs?: number;
  maxOutputBytes?: number;
  env?: NodeJS.ProcessEnv;
}

/**
 * Spawn an allowlisted executable with an argument array and `shell: false`.
 * Command strings are never concatenated, so injection is structurally impossible.
 */
export function runCli(
  command: string,
  args: string[],
  policy: CliPolicy,
  options: CliRunOptions = {}
): Promise<CliRunResult> {
  const decision = validateCliCommand(command, args, policy);
  if (!decision.ok) return Promise.reject(new Error(decision.reason ?? '命令被拒绝'));

  const timeoutMs = options.timeoutMs ?? 30_000;
  const maxBytes = options.maxOutputBytes ?? 512 * 1024;
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      shell: false,
      windowsHide: true,
      cwd: options.cwd,
      env: { ...process.env, ...options.env }
    });
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill('SIGKILL');
    }, timeoutMs);

    child.stdout.on('data', (chunk: Buffer) => {
      if (stdout.length < maxBytes) stdout += chunk.toString('utf8').slice(0, maxBytes - stdout.length);
    });
    child.stderr.on('data', (chunk: Buffer) => {
      if (stderr.length < maxBytes) stderr += chunk.toString('utf8').slice(0, maxBytes - stderr.length);
    });
    child.on('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on('close', (code, signal) => {
      clearTimeout(timer);
      resolve({ code, signal, stdout, stderr, timedOut });
    });
  });
}
