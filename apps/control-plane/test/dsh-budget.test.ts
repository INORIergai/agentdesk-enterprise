import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import pg from 'pg';
import { createTestEnv, waitFor, type TestEnv } from './helpers.js';

/**
 * DSH 预算 Guard 集成用例（真实 taskEngine → runDsh → 假 DSH 子进程）：
 * 入口余额为 0 直接拦截、运行中越线中止、预算充足正常完成并计入成本。
 */

const FAKE_DSH = `const { createInterface } = require('node:readline');
const send = (o) => process.stdout.write(JSON.stringify(o) + '\\n');
createInterface({ input: process.stdin }).on('line', (line) => {
  let m;
  try { m = JSON.parse(line); } catch { return; }
  if (m.method === 'initialize') { send({ jsonrpc: '2.0', id: m.id, result: {} }); return; }
  if (m.method === 'session/query') {
    send({ jsonrpc: '2.0', method: 'session.event', params: { event: {
      type: 'assistant/message',
      data: {
        message: { content: [{ type: 'text', text: '你好' }] },
        stream: [{ chunk: { type: 'usage', usage: { inputTokens: ${'${USAGE_IN}'}, outputTokens: ${'${USAGE_OUT}'}, totalTokens: 0 } } }],
      },
    } } });
    send({ jsonrpc: '2.0', method: 'session.status', params: { status: 'idle' } });
    send({ jsonrpc: '2.0', id: m.id, result: {} });
    return;
  }
  if (m.method === 'shutdown') process.exit(0);
});
setInterval(() => {}, 1000);
`;

let env: TestEnv;
let token: string;
let dir: string;

beforeAll(async () => {
  dir = mkdtempSync(path.join(tmpdir(), 'dsh-budget-test-'));
  mkdirSync(path.join(dir, 'home'), { recursive: true });
  mkdirSync(path.join(dir, 'patches'), { recursive: true });
  mkdirSync(path.join(dir, 'workspace'), { recursive: true });
  const fakeBin = path.join(dir, 'fake-dsh.js');
  writeFileSync(fakeBin, FAKE_DSH.replace('${USAGE_IN}', '100000').replace('${USAGE_OUT}', '10000'), 'utf8');
  env = await createTestEnv({
    dshKernelEnabled: true,
    dshBinPath: fakeBin,
    dshHome: path.join(dir, 'home'),
    dshPatchDir: path.join(dir, 'patches'),
    dshWorkspaceDir: path.join(dir, 'workspace'),
    llmBaseUrl: 'http://192.168.31.143:3425/v1',
    llmApiKey: 'test-key',
    llmModel: 'fake-model',
  });
  token = await env.login('wangwu@agentdesk.local');
});

afterAll(async () => {
  await env.cleanup();
  for (let i = 0; i < 6; i++) {
    try {
      rmSync(dir, { recursive: true, force: true });
      break;
    } catch {
      await new Promise((r) => setTimeout(r, 300));
    }
  }
});

async function setBudgetCny(value: number | null): Promise<void> {
  const client = new pg.Client({ connectionString: env.config.databaseUrl });
  await client.connect();
  try {
    await client.query(`SET search_path TO "${env.config.dbSchema}"`);
    await client.query(`UPDATE ai_employee_runtime SET budget_cny=$1 WHERE employee_key='code-agent'`, [
      value,
    ]);
  } finally {
    await client.end();
  }
}

async function runTask(prompt: string) {
  const r = await env.api('POST', '/api/tasks', {
    token,
    body: { employeeKey: 'code-agent', prompt, inputFiles: [] },
  });
  expect(r.status).toBe(201);
  return r.body.id as string;
}

async function waitStatus(taskId: string, status: string, timeoutMs = 20_000) {
  return waitFor(async () => {
    const r = await env.api('GET', `/api/tasks/${taskId}`, { token });
    return r.body?.status === status ? r.body : null;
  }, timeoutMs);
}

describe('DSH 预算 Guard', () => {
  it('入口余额为 0：不启动内核，直接 BUDGET_EXCEEDED', async () => {
    await setBudgetCny(0);
    try {
      const taskId = await runTask('随便聊聊');
      const detail = await waitStatus(taskId, 'FAILED');
      const blocked = detail.events.find(
        (e: any) => e.eventType === 'guard_blocked' && e.payload?.code === 'BUDGET_EXCEEDED',
      );
      expect(blocked).toBeTruthy();
      expect(detail.deliverables).toHaveLength(0);
    } finally {
      await setBudgetCny(null);
    }
  });

  it('运行中估算越线：中止会话并置为 FAILED', async () => {
    await setBudgetCny(0.01);
    try {
      const taskId = await runTask('写很多内容');
      const detail = await waitStatus(taskId, 'FAILED');
      const blocked = detail.events.find(
        (e: any) => e.eventType === 'guard_blocked' && e.payload?.code === 'BUDGET_EXCEEDED',
      );
      expect(blocked).toBeTruthy();
      expect(detail.deliverables).toHaveLength(0);
      expect(Number(detail.totalCostCny ?? 0)).toBeGreaterThan(0);
    } finally {
      await setBudgetCny(null);
    }
  }, 30_000);

  it('预算充足：正常完成并把 token 折算成成本', async () => {
    await setBudgetCny(5);
    try {
      const taskId = await runTask('你好');
      const detail = await waitStatus(taskId, 'COMPLETED');
      expect(detail.deliverables).toHaveLength(1);
      expect(detail.deliverables[0].content).toBe('你好');
      const agentEvent = detail.events.find((e: any) => e.skillRef === 'dsh:agent');
      expect(agentEvent).toBeTruthy();
      expect(Number(agentEvent.payload?.costCny ?? 0)).toBeGreaterThan(0);
      expect(Number(detail.totalCostCny ?? 0)).toBeGreaterThan(0);
    } finally {
      await setBudgetCny(null);
    }
  }, 30_000);
});
