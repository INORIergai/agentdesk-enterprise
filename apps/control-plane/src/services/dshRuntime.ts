/**
 * DSH 运行时桥接（M1）。
 *
 * 通过 `dsh --profile sdk`（stdio JSON-RPC）驱动 DSH agent loop，
 * 把 DSH 的 session 事件翻译成我们的 SessionEvent / StreamEvent 语义。
 *
 * 约束：
 *  - stdout 只收 JSON-RPC 帧，非 `{` 开头的行一律忽略（PoC 已验证）；
 *  - 子进程环境强制 DSH_TELEMETRY_MODE=DISABLED，凭证经 apiKeyEnv 注入；
 *  - M1 只读：工具白名单为空，模型只能对话，不产生副作用；
 *  - 审批请求（M1 不放行工具，理论上不会来）一律 fail-closed。
 */
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { createInterface } from 'node:readline';
import { randomUUID } from 'node:crypto';

export interface DshRuntimeOptions {
  /** dsh 可执行入口（node <bin.js>） */
  binPath: string;
  /** patch 文件路径 */
  patchPath: string;
  /** DSH_HOME（隔离 profile，避免与其它运行实例串扰） */
  dshHome: string;
  /** 启动 cwd */
  cwd: string;
  /** 凭证环境变量名 */
  apiKeyEnv: string;
  /** 凭证明文（只进子进程 env，不落盘） */
  apiKey: string;
  /** provider 路由名（patch 里定义的 intranet） */
  provider: string;
  /** 模型名 */
  model: string;
  /** 单次会话超时（毫秒） */
  timeoutMs: number;
}

export interface DshEvent {
  /** DSH 原始事件类型，例如 assistant/message、tool/call */
  type: string;
  /** DSH 事件 data（结构随 type 变化） */
  data: Record<string, unknown>;
  /** 原始整条通知，便于全量落审计 */
  raw: Record<string, unknown>;
}

/** 从 assistant/message 里抽出的文本块。 */
export interface DshAssistantMessage {
  /** 推理过程（thinking） */
  reasoning: string;
  /** 面向用户的最终回复 */
  text: string;
}

export interface DshRunResult {
  ok: boolean;
  /** 最终回复文本 */
  text: string;
  /** 推理过程 */
  reasoning: string;
  /** DSH 事件全量列表（用于落 session_events） */
  events: DshEvent[];
  /** token 用量（DSH usage，单位 token，不折算金额） */
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  /** 失败原因 */
  error?: string;
}

interface JsonRpcMessage {
  jsonrpc?: string;
  id?: number | string;
  method?: string;
  params?: Record<string, unknown>;
  result?: unknown;
  error?: { code: number; message: string; data?: unknown };
}

/** DSH 的 usage chunk 形状。 */
function readUsage(data: Record<string, unknown>): {
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
} {
  let inputTokens = 0;
  let outputTokens = 0;
  let totalTokens = 0;
  const stream = Array.isArray(data.stream) ? (data.stream as Array<Record<string, unknown>>) : [];
  for (const part of stream) {
    const chunk = (part?.chunk ?? part) as Record<string, unknown>;
    if (chunk?.type === 'usage') {
      const usage = (chunk.usage ?? {}) as Record<string, unknown>;
      inputTokens += Number(usage.inputTokens ?? 0) || 0;
      outputTokens += Number(usage.outputTokens ?? 0) || 0;
      totalTokens += Number(usage.totalTokens ?? 0) || 0;
    }
  }
  return { inputTokens, outputTokens, totalTokens };
}

/** 从 assistant/message 的 content 数组里分出 reasoning 与 text。 */
export function splitAssistantMessage(data: Record<string, unknown>): DshAssistantMessage {
  const message = (data.message ?? {}) as Record<string, unknown>;
  const content = Array.isArray(message.content) ? (message.content as Array<Record<string, unknown>>) : [];
  const reasoning: string[] = [];
  const text: string[] = [];
  for (const block of content) {
    if (typeof block?.text !== 'string' || !block.text) continue;
    // PoC 实测：content[0] 为英文推理，content[1] 为面向用户的回复。
    // 优先按 type 判定；DSH 未标注 type 时退回「首块是推理」的启发式。
    if (block.type === 'thinking' || block.type === 'reasoning') reasoning.push(block.text);
    else if (block.type === 'text') text.push(block.text);
    else if (reasoning.length === 0 && text.length === 0) reasoning.push(block.text);
    else text.push(block.text);
  }
  return { reasoning: reasoning.join('\n'), text: text.join('\n') };
}

/**
 * 一次 DSH 会话：initialize → session/query → 等待 idle → shutdown。
 * 进程随会话结束销毁，不做池化（M1 简单优先；M5 再评估复用）。
 */
export class DshSession {
  private child: ChildProcessWithoutNullStreams | null = null;
  private nextId = 1;
  private readonly pending = new Map<number, (msg: JsonRpcMessage) => void>();
  private readonly events: DshEvent[] = [];
  private resolveIdle: (() => void) | null = null;
  private stderr: string[] = [];
  private closed = false;

  constructor(private readonly options: DshRuntimeOptions) {}

  private send(msg: Record<string, unknown>): void {
    this.child?.stdin.write(JSON.stringify(msg) + '\n');
  }

  private request(method: string, params: Record<string, unknown>): Promise<JsonRpcMessage> {
    const id = this.nextId++;
    return new Promise((resolve) => {
      this.pending.set(id, resolve);
      this.send({ jsonrpc: '2.0', id, method, params });
    });
  }

  private handleLine(line: string): void {
    const t = line.trim();
    if (!t.startsWith('{')) return;
    let msg: JsonRpcMessage;
    try {
      msg = JSON.parse(t) as JsonRpcMessage;
    } catch {
      return;
    }
    // 响应
    if (msg.id !== undefined && msg.method === undefined) {
      const resolver = this.pending.get(Number(msg.id));
      if (resolver) {
        this.pending.delete(Number(msg.id));
        resolver(msg);
      }
      return;
    }
    // server → client 请求：M1 一律 fail-closed。
    if (msg.method && msg.id !== undefined) {
      if (msg.method === 'approval/request') {
        this.send({ jsonrpc: '2.0', id: msg.id, result: { outcome: 'rejected' } });
      } else if (msg.method === 'user-question/ask') {
        this.send({ jsonrpc: '2.0', id: msg.id, result: { cancelled: true } });
      } else {
        this.send({
          jsonrpc: '2.0',
          id: msg.id,
          error: { code: -32601, message: 'unsupported by control-plane M1 bridge' },
        });
      }
      return;
    }
    // 通知
    if (msg.method === 'session.event') {
      const event = (msg.params?.event ?? {}) as Record<string, unknown>;
      this.events.push({
        type: String(event.type ?? ''),
        data: (event.data ?? {}) as Record<string, unknown>,
        raw: msg.params ?? {},
      });
      return;
    }
    if (msg.method === 'session.status' && msg.params?.status === 'idle') {
      this.resolveIdle?.();
    }
  }

  private async start(): Promise<JsonRpcMessage> {
    this.child = spawn(process.execPath, [this.options.binPath, '--profile', 'sdk', '--patch', this.options.patchPath], {
      cwd: this.options.cwd,
      env: {
        ...process.env,
        DSH_HOME: this.options.dshHome,
        // 零遥测：必须显式注入，不能依赖默认值（默认是 FEEDBACK_ONLY，会外发）。
        DSH_TELEMETRY_MODE: 'DISABLED',
        // 只读沙箱：M1 不允许任何写操作。
        DSH_PERMISSION_MODE: 'read-only',
        [this.options.apiKeyEnv]: this.options.apiKey,
      },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    this.child.stderr.on('data', (d) => this.stderr.push(String(d)));
    const rl = createInterface({ input: this.child.stdout });
    rl.on('line', (line) => this.handleLine(line));
    this.child.on('exit', () => {
      this.closed = true;
      this.resolveIdle?.();
    });

    return this.request('initialize', {
      cwd: this.options.cwd,
      provider: this.options.provider,
      model: this.options.model,
      // M1 不放行工具，审批请求理论上不会来；保留 false 让 DSH 走内置 answerer。
      approvalRequests: false,
      capabilities: { userQuestions: false },
    });
  }

  /** 跑一轮对话，返回聚合结果。 */
  async run(prompt: string): Promise<DshRunResult> {
    const init = await this.start();
    if (init.error) {
      this.dispose();
      return {
        ok: false,
        text: '',
        reasoning: '',
        events: this.events,
        inputTokens: 0,
        outputTokens: 0,
        totalTokens: 0,
        error: `initialize failed: ${init.error.message}`,
      };
    }

    const idle = new Promise<void>((resolve) => {
      this.resolveIdle = resolve;
    });
    await this.request('session/query', {
      sessionId: `agentdesk-${randomUUID()}`,
      contentBlocks: [{ type: 'text', text: prompt }],
    });
    await Promise.race([
      idle,
      new Promise<void>((resolve) => setTimeout(resolve, this.options.timeoutMs)),
    ]);

    // 聚合结果
    let text = '';
    let reasoning = '';
    let inputTokens = 0;
    let outputTokens = 0;
    let totalTokens = 0;
    let error: string | undefined;
    for (const ev of this.events) {
      if (ev.type === 'assistant/message') {
        const split = splitAssistantMessage(ev.data);
        if (split.text) text = split.text;
        if (split.reasoning) reasoning = split.reasoning;
      }
      if (ev.type === 'assistant/attempt' || ev.type === 'assistant/message') {
        const u = readUsage(ev.data);
        inputTokens += u.inputTokens;
        outputTokens += u.outputTokens;
        totalTokens += u.totalTokens;
      }
      if (ev.type === 'turn/end') {
        const reason = (ev.data.reason ?? {}) as Record<string, unknown>;
        if (reason.kind === 'error') {
          const err = (reason.error ?? {}) as Record<string, unknown>;
          error = String(err.message ?? 'unknown turn error');
        }
      }
    }

    this.dispose();
    return {
      ok: !error && Boolean(text),
      text,
      reasoning,
      events: this.events,
      inputTokens,
      outputTokens,
      totalTokens,
      ...(error ? { error } : {}),
    };
  }

  dispose(): void {
    if (this.closed) return;
    this.closed = true;
    try {
      this.send({ jsonrpc: '2.0', id: this.nextId++, method: 'shutdown', params: {} });
    } catch {
      /* 子进程可能已退出 */
    }
    setTimeout(() => {
      try {
        this.child?.kill();
      } catch {
        /* ignore */
      }
    }, 500).unref?.();
  }
}
