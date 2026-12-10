import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createServer, type Server } from 'node:http';
import pg from 'pg';
import { createTestEnv, waitFor, type TestEnv } from './helpers.js';

/**
 * runPlanned() 集成用例：用本地假模型网关驱动「规划 → 逐步执行」，
 * 覆盖 chat / sop / 预算超限 / 执行中取消 四个分支。
 */

interface LlmScript {
  plan: unknown;
  stepContent?: string;
  stepDelayMs?: number;
  usage?: { prompt_tokens: number; completion_tokens: number };
}

let env: TestEnv;
let token: string;
let server: Server;
let baseUrl: string;
let script: LlmScript;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

beforeAll(async () => {
  server = createServer(async (req, res) => {
    if (req.method !== 'POST') {
      res.statusCode = 404;
      res.end();
      return;
    }
    let raw = '';
    for await (const chunk of req) raw += chunk;
    let prompt = '';
    let streaming = false;
    try {
      const body = JSON.parse(raw) as { messages?: Array<{ content?: string }>; stream?: boolean };
      prompt = (body.messages ?? []).map((m) => m.content ?? '').join('\n');
      streaming = body.stream === true;
    } catch {
      /* fall through: treat as step call */
    }
    let content: string;
    if (prompt.includes('只输出 JSON')) {
      content = JSON.stringify(script.plan);
    } else {
      if (script.stepDelayMs) await sleep(script.stepDelayMs);
      content = script.stepContent ?? '## 步骤产出\n\n这是测试用正文。';
    }
    if (streaming) {
      res.setHeader('content-type', 'text/event-stream');
      for (const part of content.match(/[\s\S]{1,24}/g) ?? [content]) {
        res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: part } }] })}\n\n`);
      }
      res.write(
        `data: ${JSON.stringify({ choices: [{ delta: {} }], usage: script.usage ?? { prompt_tokens: 20, completion_tokens: 10 } })}\n\n`,
      );
      res.write('data: [DONE]\n\n');
      res.end();
      return;
    }
    res.setHeader('content-type', 'application/json');
    res.end(
      JSON.stringify({
        choices: [{ message: { content } }],
        usage: script.usage ?? { prompt_tokens: 20, completion_tokens: 10 },
      }),
    );
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('fake llm server failed to bind');
  baseUrl = `http://127.0.0.1:${address.port}`;
  env = await createTestEnv({ llmBaseUrl: baseUrl });
  token = await env.login('wangwu@agentdesk.local');
});

afterAll(async () => {
  await env.cleanup();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

async function createTask(prompt: string): Promise<string> {
  const r = await env.api('POST', '/api/tasks', {
    token,
    body: { employeeKey: 'code-agent', prompt, inputFiles: [] },
  });
  expect(r.status).toBe(201);
  return r.body.id as string;
}

async function waitStatus(taskId: string, status: string, timeoutMs = 15_000) {
  return waitFor(async () => {
    const r = await env.api('GET', `/api/tasks/${taskId}`, { token });
    return r.body?.status === status ? r.body : null;
  }, timeoutMs);
}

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

describe('runPlanned 规划循环', () => {
  it('chat：直接回答生成一条交付物并完成', async () => {
    script = {
      plan: { type: 'chat', reply: '这是直接回答，不需要执行多步。', steps: [] },
    };
    const taskId = await createTask('介绍一下你自己');
    const detail = await waitStatus(taskId, 'COMPLETED');
    expect(detail.deliverables).toHaveLength(1);
    expect(detail.deliverables[0].title).toBe('回答');
    expect(detail.deliverables[0].content).toContain('直接回答');
    const planEvent = detail.events.find(
      (e: any) => e.skillRef === 'agent:plan' && e.payload?.planType === 'chat',
    );
    expect(planEvent).toBeTruthy();
  });

  it('sop：按计划逐步执行并即时落库两项交付物', async () => {
    script = {
      plan: {
        type: 'sop',
        steps: [
          { title: '需求分析', instruction: '分析用户诉求', produce: 'markdown' },
          { title: '结论建议', instruction: '给出结论', produce: 'markdown' },
        ],
      },
    };
    const taskId = await createTask('写一份简短的分析');
    const detail = await waitStatus(taskId, 'COMPLETED');
    expect(detail.deliverables.map((d: any) => d.title)).toEqual(['需求分析', '结论建议']);
    const stepEvents = detail.events.filter((e: any) => String(e.skillRef ?? '').startsWith('plan:'));
    expect(stepEvents).toHaveLength(2);
    expect(detail.deliverables.every((d: any) => d.turn === 1)).toBe(true);
  });

  it('预算超限：Guard 拦截并置为 FAILED', async () => {
    await setBudgetCny(0.001);
    try {
      script = {
        plan: {
          type: 'sop',
          steps: [
            { title: '第一步', instruction: '分析', produce: 'markdown' },
            { title: '第二步', instruction: '总结', produce: 'markdown' },
          ],
        },
        usage: { prompt_tokens: 5000, completion_tokens: 10 },
      };
      const taskId = await createTask('写一份长报告');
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

  it('执行中取消：不会被随后的步骤改回 COMPLETED', async () => {
    script = {
      plan: {
        type: 'sop',
        steps: [
          { title: '长步骤一', instruction: '生成', produce: 'markdown' },
          { title: '长步骤二', instruction: '生成', produce: 'markdown' },
        ],
      },
      stepDelayMs: 600,
    };
    const taskId = await createTask('执行一个较慢的任务');
    await waitFor(async () => {
      const r = await env.api('GET', `/api/tasks/${taskId}`, { token });
      return (r.body?.events ?? []).some(
        (e: any) => e.skillRef === 'agent:plan' && e.eventType === 'tool_called',
      )
        ? r.body
        : null;
    }, 10_000);

    const cancel = await env.api('POST', `/api/tasks/${taskId}/cancel`, { token });
    expect(cancel.status).toBe(200);
    const cancelled = await waitStatus(taskId, 'CANCELLED', 5_000);
    expect(cancelled.deliverables).toHaveLength(0);

    await sleep(1400);
    const after = await env.api('GET', `/api/tasks/${taskId}`, { token });
    expect(after.body.status).toBe('CANCELLED');
    expect(after.body.deliverables).toHaveLength(0);
  }, 30_000);
});
