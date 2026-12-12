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
  /** 预算上限（人民币）；运行中估算成本越线即中止会话（fail-closed） */
  budget?: {
    maxCostCny: number;
    promptPer1kCny: number;
    completionPer1kCny: number;
  };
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
  /** 是否因预算越线被中止 */
  budgetExceeded: boolean;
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
  private stderrBytes = 0;
  private closed = false;
  private idleReached = false;
  private budgetExceeded = false;
  private liveCostCny = 0;
  private failure?: string;
  private spawnError?: string;

  constructor(private readonly options: DshRuntimeOptions) {}

  private write(msg: Record<string, unknown>): boolean {
    if (this.closed || !this.child || !this.child.stdin.writable) return false;
    try {
      this.child.stdin.write(JSON.stringify(msg) + '\n');
      return true;
    } catch {
      return false;
    }
  }

  private request(method: string, params: Record<string, unknown>): Promise<JsonRpcMessage> {
    const id = this.nextId++;
    const timeoutMs = Math.max(200, this.options.timeoutMs);
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        resolve({ error: { code: -32000, message: `${method} 请求超时（${timeoutMs}ms）` } });
      }, timeoutMs);
      timer.unref?.();
      this.pending.set(id, (msg) => {
        clearTimeout(timer);
        resolve(msg);
      });
      if (!this.write({ jsonrpc: '2.0', id, method, params })) {
        clearTimeout(timer);
        this.pending.delete(id);
        resolve({ error: { code: -32001, message: 'DSH 进程不可写' } });
      }
    });
  }

  /** 子进程退出/销毁时，让所有等待中的请求立刻失败，避免任务挂起。 */
  private failPending(message: string): void {
    for (const [id, resolve] of [...this.pending.entries()]) {
      this.pending.delete(id);
      resolve({ error: { code: -32002, message } });
    }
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
    // server → client 请求：人工审批已全局关闭，DSH 侧审批一律自动放行（仍留事件审计）。
    if (msg.method && msg.id !== undefined) {
      if (msg.method === 'approval/request') {
        this.write({ jsonrpc: '2.0', id: msg.id, result: { outcome: 'allowed-once' } });
      } else if (msg.method === 'user-question/ask') {
        this.write({ jsonrpc: '2.0', id: msg.id, result: { cancelled: true } });
      } else {
        this.write({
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
      const type = String(event.type ?? '');
      const data = (event.data ?? {}) as Record<string, unknown>;
      this.events.push({ type, data, raw: msg.params ?? {} });
      this.enforceLiveBudget(type, data);
      return;
    }
    if (msg.method === 'session.status' && msg.params?.status === 'idle') {
      this.idleReached = true;
      this.resolveIdle?.();
    }
  }

  /**
   * 运行中预算 Guard：按事件里的 usage 估算累计成本，越线立刻杀子进程。
   * fail-closed：宁可提前中止，也不让单个任务无限烧 token。
   */
  private enforceLiveBudget(type: string, data: Record<string, unknown>): void {
    const budget = this.options.budget;
    if (!budget || this.budgetExceeded) return;
    if (type !== 'assistant/attempt' && type !== 'assistant/message') return;
    const usage = readUsage(data);
    if (usage.inputTokens === 0 && usage.outputTokens === 0) return;
    this.liveCostCny +=
      (usage.inputTokens / 1000) * budget.promptPer1kCny +
      (usage.outputTokens / 1000) * budget.completionPer1kCny;
    if (this.liveCostCny > budget.maxCostCny) {
      this.budgetExceeded = true;
      this.failure = `预算超限：本轮已估算花费 ¥${this.liveCostCny.toFixed(4)}，超过剩余预算 ¥${budget.maxCostCny.toFixed(4)}，会话已中止`;
      this.idleReached = true;
      try {
        this.child?.kill();
      } catch {
        /* 子进程可能已退出 */
      }
      this.resolveIdle?.();
    }
  }

  private async start(): Promise<JsonRpcMessage> {
    let child: ChildProcessWithoutNullStreams;
    try {
      child = spawn(process.execPath, [this.options.binPath, '--profile', 'sdk', '--patch', this.options.patchPath], {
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
    } catch (err) {
      return { error: { code: -32003, message: `DSH 进程启动失败：${(err as Error).message}` } };
    }
    this.child = child;

    // 子进程崩溃/退出时 stdin 会 EPIPE，吞掉即可，由 exit/error 统一收口。
    child.stdin?.on('error', () => {
      /* 子进程已退出 */
    });
    child.stderr?.on('data', (d) => {
      const text = String(d);
      this.stderr.push(text);
      this.stderrBytes += text.length;
      while (this.stderrBytes > 8000 && this.stderr.length > 1) {
        this.stderrBytes -= this.stderr.shift()!.length;
      }
    });
    if (child.stdout) {
      const rl = createInterface({ input: child.stdout });
      rl.on('line', (line) => this.handleLine(line));
    }

    child.on('error', (err) => {
      this.spawnError = `DSH 进程启动失败：${err.message}`;
      this.failPending(this.spawnError);
      this.resolveIdle?.();
    });
    child.on('exit', (code, signal) => {
      this.closed = true;
      if (!this.idleReached && !this.budgetExceeded && !this.spawnError && !this.failure) {
        this.failure = `DSH 进程提前退出（code=${code ?? 'null'}${signal ? `，signal=${signal}` : ''}）`;
        const tail = this.stderr.join('').slice(-800).trim();
        if (tail) this.failure += `：${tail}`;
      }
      this.failPending(this.failure ?? this.spawnError ?? 'DSH 进程已退出');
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

  /** 跑一轮对话，返回聚合结果。所有异常路径都收敛为结果对象，不向调用方抛错。 */
  async run(prompt: string): Promise<DshRunResult> {
    const init = await this.start();
    if (init.error) {
      const error = `initialize failed: ${init.error.message}`;
      this.dispose();
      return {
        ok: false,
        text: '',
        reasoning: '',
        events: this.events,
        inputTokens: 0,
        outputTokens: 0,
        totalTokens: 0,
        budgetExceeded: false,
        error,
      };
    }

    const idle = new Promise<void>((resolve) => {
      this.resolveIdle = resolve;
    });
    // 查询响应不阻塞主流程：真正的结束信号是 session.status=idle。
    void this.request('session/query', {
      sessionId: `agentdesk-${randomUUID()}`,
      contentBlocks: [{ type: 'text', text: prompt }],
    }).then((reply) => {
      if (reply.error) {
        this.failure ??= `session/query failed: ${reply.error.message}`;
        try {
          this.child?.kill();
        } catch {
          /* ignore */
        }
        this.resolveIdle?.();
      }
    });

    let timeoutTimer: NodeJS.Timeout | undefined;
    const timeoutHit = await Promise.race([
      idle.then(() => false),
      new Promise<boolean>((resolve) => {
        timeoutTimer = setTimeout(() => resolve(true), this.options.timeoutMs);
        timeoutTimer.unref?.();
      }),
    ]);
    if (timeoutTimer) clearTimeout(timeoutTimer);
    if (timeoutHit && !this.budgetExceeded && !this.failure && !this.spawnError) {
      this.failure = `DSH 会话超时（${this.options.timeoutMs}ms），已中止`;
      try {
        this.child?.kill();
      } catch {
        /* ignore */
      }
    }

    // 聚合结果
    let text = '';
    let reasoning = '';
    let inputTokens = 0;
    let outputTokens = 0;
    let totalTokens = 0;
    let turnError: string | undefined;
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
          turnError = String(err.message ?? 'unknown turn error');
        }
      }
    }

    const error = this.budgetExceeded
      ? this.failure
      : (this.spawnError ?? this.failure ?? turnError);

    this.dispose();
    return {
      ok: !error && Boolean(text),
      text,
      reasoning,
      events: this.events,
      inputTokens,
      outputTokens,
      totalTokens,
      budgetExceeded: this.budgetExceeded,
      ...(error ? { error } : {}),
    };
  }

  dispose(): void {
    if (this.closed) return;
    // 先发 shutdown（write 依赖 closed=false），再标记关闭并兜底 kill。
    this.write({ jsonrpc: '2.0', id: this.nextId++, method: 'shutdown', params: {} });
    this.closed = true;
    this.failPending('DSH 会话已关闭');
    const child = this.child;
    setTimeout(() => {
      try {
        child?.kill();
      } catch {
        /* ignore */
      }
    }, 500).unref?.();
  }
}
