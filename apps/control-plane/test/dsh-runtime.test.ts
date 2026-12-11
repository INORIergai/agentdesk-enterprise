import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DshSession, type DshRuntimeOptions } from '../src/services/dshRuntime.js';

/**
 * DSH 子进程异常处理用例：正常一轮、预算越线、提前退出、初始化超时。
 * 用本地假 DSH 入口驱动，不依赖真实内核与模型网关。
 */

let dir: string;
let normalBin: string;
let expensiveBin: string;
let crashBin: string;
let hangBin: string;

const FAKE_HEADER = `const { createInterface } = require('node:readline');
const send = (o) => process.stdout.write(JSON.stringify(o) + '\\n');
const reply = (m, inputTokens, outputTokens) => send({
  jsonrpc: '2.0',
  method: 'session.event',
  params: {
    event: {
      type: 'assistant/message',
      data: {
        message: { content: [{ type: 'reasoning', text: '先想' }, { type: 'text', text: '你好' }] },
        stream: [{ chunk: { type: 'usage', usage: { inputTokens, outputTokens, totalTokens: inputTokens + outputTokens } } }],
      },
    },
  },
});
createInterface({ input: process.stdin }).on('line', (line) => {
  let m;
  try { m = JSON.parse(line); } catch { return; }
  if (m.method === 'initialize') { send({ jsonrpc: '2.0', id: m.id, result: {} }); return; }
  if (m.method === 'session/query') {
    reply(m, __IN__, __OUT__);
    send({ jsonrpc: '2.0', method: 'session.status', params: { status: 'idle' } });
    send({ jsonrpc: '2.0', id: m.id, result: {} });
    return;
  }
  if (m.method === 'shutdown') process.exit(0);
});
setInterval(() => {}, 1000);
`;

beforeAll(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'dsh-runtime-test-'));
  const write = (name: string, content: string) => {
    const file = path.join(dir, name);
    writeFileSync(file, content, 'utf8');
    return file;
  };
  normalBin = write('normal.js', FAKE_HEADER.replace('__IN__', '1000').replace('__OUT__', '500'));
  expensiveBin = write(
    'expensive.js',
    FAKE_HEADER.replace('__IN__', '100000').replace('__OUT__', '10000'),
  );
  crashBin = write('crash.js', 'process.exit(3);\n');
  hangBin = write(
    'hang.js',
    "require('node:readline').createInterface({ input: process.stdin });\nsetInterval(() => {}, 1000);\n",
  );
});

afterAll(async () => {
  // Windows 上子进程退出后目录锁释放有延迟，重试几次再清理。
  for (let i = 0; i < 6; i++) {
    try {
      rmSync(dir, { recursive: true, force: true });
      break;
    } catch {
      await new Promise((r) => setTimeout(r, 300));
    }
  }
});

function options(binPath: string, extra: Partial<DshRuntimeOptions> = {}): DshRuntimeOptions {
  return {
    binPath,
    patchPath: path.join(dir, 'unused.patch.yml'),
    dshHome: dir,
    cwd: dir,
    apiKeyEnv: 'TEST_INTRANET_KEY',
    apiKey: 'test-key',
    provider: 'intranet',
    model: 'fake-model',
    timeoutMs: 3000,
    ...extra,
  };
}

describe('DshSession 子进程异常处理', () => {
  it('正常一轮：返回文本、推理与 token 用量', async () => {
    const session = new DshSession(options(normalBin));
    const result = await session.run('你好');
    expect(result.ok).toBe(true);
    expect(result.text).toBe('你好');
    expect(result.reasoning).toBe('先想');
    expect(result.inputTokens).toBe(1000);
    expect(result.outputTokens).toBe(500);
    expect(result.totalTokens).toBe(1500);
    expect(result.budgetExceeded).toBe(false);
    expect(result.error).toBeUndefined();
  });

  it('预算越线：运行中杀子进程并标记 budgetExceeded', async () => {
    const session = new DshSession(
      options(expensiveBin, {
        budget: { maxCostCny: 0.01, promptPer1kCny: 0.002, completionPer1kCny: 0.006 },
      }),
    );
    const result = await session.run('写很多字');
    expect(result.budgetExceeded).toBe(true);
    expect(result.ok).toBe(false);
    expect(result.error).toContain('预算超限');
  });

  it('子进程提前退出：立即失败，不挂起', async () => {
    const session = new DshSession(options(crashBin));
    const started = Date.now();
    const result = await session.run('你好');
    expect(Date.now() - started).toBeLessThan(2000);
    expect(result.ok).toBe(false);
    expect(result.error).toContain('提前退出');
  }, 8000);

  it('初始化无响应：按超时失败并回收子进程', async () => {
    const session = new DshSession(options(hangBin, { timeoutMs: 300 }));
    const started = Date.now();
    const result = await session.run('你好');
    expect(Date.now() - started).toBeLessThan(5000);
    expect(result.ok).toBe(false);
    expect(result.error).toContain('超时');
  }, 8000);
});
