import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createServer, type Server } from 'node:http';
import type { AppConfig } from '../src/config.js';
import { generateStep } from '../src/services/llm.js';

let server: Server;
let baseUrl: string;

const config = {
  llmTimeoutMs: 5_000,
  llmCostPer1kPromptCny: 0.002,
  llmCostPer1kCompletionCny: 0.006,
} as unknown as AppConfig;

const stepInput = {
  employeeName: '代码工程 Agent',
  personaIdentity: '代码工程 Agent',
  communication: '结论先行',
  mission: '完成任务',
  step: '编写看板',
  skill: 'plan:1',
  request: '写一个 HTML 看板',
};

beforeAll(async () => {
  server = createServer(async (req, res) => {
    for await (const _chunk of req) {
      /* drain */
    }
    res.setHeader('content-type', 'text/event-stream');
    for (const part of ['## 结论\n\n', '这是', '流式', '输出。']) {
      res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: part } }] })}\n\n`);
    }
    res.write(
      `data: ${JSON.stringify({
        choices: [{ delta: {} }],
        usage: { prompt_tokens: 100, completion_tokens: 20 },
      })}\n\n`,
    );
    res.write('data: [DONE]\n\n');
    res.end();
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('listen failed');
  baseUrl = `http://127.0.0.1:${address.port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

describe('generateStep 流式输出', () => {
  it('逐段回调 token，并返回完整内容与用量', async () => {
    const chunks: string[] = [];
    const result = await generateStep(
      config,
      stepInput,
      { baseUrl, apiKey: null, model: 'fake-model' },
      (delta) => chunks.push(delta),
    );
    expect(chunks.join('')).toBe(result.content);
    expect(result.content).toContain('流式输出');
    expect(result.mock).toBe(false);
    expect(result.model).toBe('fake-model');
    expect(result.promptTokens).toBe(100);
    expect(result.completionTokens).toBe(20);
    expect(result.costCny).toBeGreaterThan(0);
  });

  it('网关不可用时回退 mock，也回调一次完整文本', async () => {
    const chunks: string[] = [];
    const result = await generateStep(
      config,
      stepInput,
      { baseUrl: 'http://127.0.0.1:1', apiKey: null, model: 'fake-model' },
      (delta) => chunks.push(delta),
    );
    expect(result.mock).toBe(true);
    expect(chunks.join('')).toBe(result.content);
    expect(result.content.length).toBeGreaterThan(0);
  });
});
