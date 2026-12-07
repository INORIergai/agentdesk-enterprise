import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestEnv, waitFor, type TestEnv } from './helpers.js';

let env: TestEnv;
let adminToken: string;
let deptToken: string;
let empToken: string;

beforeAll(async () => {
  env = await createTestEnv();
  adminToken = await env.login('admin@agentdesk.local');
  deptToken = await env.login('dept@agentdesk.local');
  empToken = await env.login('wangwu@agentdesk.local');
});

afterAll(async () => {
  await env.cleanup();
});

async function createAndSuspend(): Promise<{ taskId: string; approvalId: string; version: number }> {
  const created = await env.api('POST', '/api/tasks', {
    token: empToken,
    body: {
      employeeKey: 'sfdx-project-reviewer',
      prompt: '请初审本课题',
      inputFiles: [
        {
          name: '课题申报书.md',
          path: 'C:\\agentdesk-workspace\\proposal.md',
          text: '本项目投资 500 万元，预计年收益 900 万元，用于产线数字化改造。',
        },
      ],
    },
  });
  expect(created.status).toBe(201);
  const taskId = created.body.id as string;

  const detail = await waitFor(async () => {
    const r = await env.api('GET', `/api/tasks/${taskId}`, { token: empToken });
    return r.body?.status === 'SUSPENDED_WAITING_APPROVAL' ? r.body : null;
  });
  expect(detail.pendingApproval).toBeTruthy();
  return {
    taskId,
    approvalId: detail.pendingApproval.id as string,
    version: detail.pendingApproval.version as number,
  };
}

describe('健康检查与认证', () => {
  it('healthz 正常', async () => {
    const r = await env.api('GET', '/healthz');
    expect(r.status).toBe(200);
    expect(r.body.status).toBe('ok');
  });

  it('正确登录返回 token 与用户信息', async () => {
    const r = await env.api('POST', '/api/auth/login', {
      body: { email: 'admin@agentdesk.local', password: env.password },
    });
    expect(r.status).toBe(200);
    expect(r.body.accessToken).toBeTruthy();
    expect(r.body.user.role).toBe('platform_admin');
  });

  it('错误密码 401', async () => {
    const r = await env.api('POST', '/api/auth/login', {
      body: { email: 'admin@agentdesk.local', password: 'wrong-password' },
    });
    expect(r.status).toBe(401);
  });

  it('员工访问管理端接口 403', async () => {
    const r = await env.api('GET', '/api/admin/overview', { token: empToken });
    expect(r.status).toBe(403);
  });

  it('无 token 访问受保护接口 401', async () => {
    const r = await env.api('GET', '/api/tasks');
    expect(r.status).toBe(401);
  });
});

describe('管理端总览与策略', () => {
  it('总览返回结构完整', async () => {
    const r = await env.api('GET', '/api/admin/overview', { token: adminToken });
    expect(r.status).toBe(200);
    expect(typeof r.body.onlineClients).toBe('number');
    expect(Array.isArray(r.body.activeTerminals7d)).toBe(true);
  });

  it('发布公司策略并锁定字段，客户端生效结果体现锁定来源', async () => {
    const pub = await env.api('POST', '/api/admin/policies/publish', {
      token: adminToken,
      body: {
        scopeType: 'company',
        policy: { 'cli.allowShell': false, 'llm.defaultModel': 'internal-fast' },
        lockedFields: ['cli.allowShell'],
      },
    });
    expect([200, 201]).toContain(pub.status);
    expect(pub.body.version).toBeGreaterThan(0);

    const eff = await env.api('GET', '/api/client/policy', { token: empToken });
    expect(eff.status).toBe(200);
    expect(eff.body.lockedFields).toContain('cli.allowShell');
    expect(eff.body.sources['cli.allowShell']).toBe('company');
    expect(eff.body.policy['cli.allowShell']).toBe(false);
  });
});

describe('通知中心', () => {
  it('发布通知→客户端待收→撤回', async () => {
    const created = await env.api('POST', '/api/admin/notices', {
      token: adminToken,
      body: {
        title: '系统维护通知',
        content: '今晚 22:00 进行内网维护',
        displayType: 'banner',
        severity: 'warning',
        targetScope: 'all',
        targetDeptIds: [],
      },
    });
    expect([200, 201]).toContain(created.status);
    const id = created.body.id as string;

    const pending = await env.api('GET', '/api/client/notices/pending', { token: empToken });
    expect(pending.status).toBe(200);
    expect(pending.body.some((n: { id: string }) => n.id === id)).toBe(true);

    const recall = await env.api('POST', `/api/admin/notices/${id}/recall`, { token: adminToken });
    expect([200, 204]).toContain(recall.status);
    const after = await env.api('GET', '/api/client/notices/pending', { token: empToken });
    expect(after.body.some((n: { id: string }) => n.id === id)).toBe(false);
  });
});

describe('Bug 上报与脱敏聚合', () => {
  it('上报后按指纹聚合，详情已脱敏并生成 GitHub Issue 模板', async () => {
    const created = await env.api('POST', '/api/client/bugs', {
      token: empToken,
      body: {
        errorCode: 'RENDERER_CRASH',
        errorMessage: 'render failed with Bearer SECRETTOKENVALUE99 and phone 13900139000',
        stackTrace:
          'Error: boom\n    at handler (C:\\Users\\alice\\app\\bundle.js:10:5)\n    at main (C:\\Users\\alice\\app\\main.js:20:3)',
        sourceProcess: 'renderer',
        severity: 'P1',
        appVersion: '1.0.0',
        osVersion: 'Windows 11',
        breadcrumbs: [{ ts: '2026-12-08T00:00:00Z', type: 'click', message: 'password=HUNTER2TESTVALUE' }],
      },
    });
    expect([200, 201]).toContain(created.status);

    const list = await env.api('GET', '/api/admin/bugs?status=open', { token: adminToken });
    expect(list.status).toBe(200);
    const group = list.body.find((g: { errorCode: string }) => g.errorCode === 'RENDERER_CRASH');
    expect(group).toBeTruthy();
    expect(group.occurrences).toBeGreaterThanOrEqual(1);

    const detail = await env.api('GET', `/api/admin/bugs/${group.fingerprint}`, { token: adminToken });
    expect(detail.status).toBe(200);
    expect(detail.raw).not.toContain('SECRETTOKENVALUE99');
    expect(detail.raw).not.toContain('13900139000');
    expect(detail.raw).not.toContain('HUNTER2TESTVALUE');
    expect(detail.raw).not.toContain('alice');
    expect(detail.raw).toContain('REDACTED');
    expect(typeof detail.body.githubIssueMarkdown).toBe('string');
    expect(detail.body.githubIssueMarkdown.length).toBeGreaterThan(10);
  });
});

describe('SF/DX 任务全链路', () => {
  it('创建任务→挂起→并发审批（一成功一冲突）→完成并产出交付物', async () => {
    const { taskId, approvalId, version } = await createAndSuspend();

    const [a, b] = await Promise.all([
      env.api('POST', `/api/approvals/${approvalId}/decide`, {
        token: deptToken,
        body: { decision: 'approved', version, comment: '同意回写' },
      }),
      env.api('POST', `/api/approvals/${approvalId}/decide`, {
        token: deptToken,
        body: { decision: 'approved', version, comment: '并发重复提交' },
      }),
    ]);
    const statuses = [a.status, b.status].sort();
    expect(statuses).toEqual([200, 409]);

    const done = await waitFor(async () => {
      const r = await env.api('GET', `/api/tasks/${taskId}`, { token: empToken });
      return r.body?.status === 'COMPLETED' ? r.body : null;
    });
    expect(done.deliverables.length).toBeGreaterThan(0);
    expect(done.events.some((e: { eventType: string }) => e.eventType === 'task_completed')).toBe(true);
    expect(done.events.some((e: { eventType: string }) => e.eventType === 'guard_blocked')).toBe(false);
  });

  it('驳回后任务进入 REJECTED', async () => {
    const { taskId, approvalId, version } = await createAndSuspend();
    const rej = await env.api('POST', `/api/approvals/${approvalId}/decide`, {
      token: deptToken,
      body: { decision: 'rejected', version, comment: '材料不足' },
    });
    expect(rej.status).toBe(200);

    const detail = await waitFor(async () => {
      const r = await env.api('GET', `/api/tasks/${taskId}`, { token: empToken });
      return r.body?.status === 'REJECTED' ? r.body : null;
    });
    expect(detail.status).toBe('REJECTED');
    expect(detail.pendingApproval).toBeNull();
  });

  it('任务创建写入 session_events 且 seq 单调', async () => {
    const { taskId } = await createAndSuspend();
    const r = await env.api('GET', `/api/tasks/${taskId}`, { token: empToken });
    const seqs = r.body.events.map((e: { seqNo: number }) => e.seqNo);
    expect(seqs.length).toBeGreaterThan(0);
    for (let i = 1; i < seqs.length; i += 1) expect(seqs[i]).toBeGreaterThan(seqs[i - 1]);
  });
});

describe('审计日志不可变（只追加）', () => {
  it('审计查询可见登录/任务等事件', async () => {
    const r = await env.api('GET', '/api/admin/audit?limit=50', { token: adminToken });
    expect(r.status).toBe(200);
    expect(Array.isArray(r.body.items)).toBe(true);
    expect(r.body.total).toBeGreaterThan(0);
  });
});
