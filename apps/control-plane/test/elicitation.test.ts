import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import pg from 'pg';
import { createTestEnv, waitFor, type TestEnv } from './helpers.js';

let env: TestEnv;
let empToken: string;
/** 审批人是发起人所在部门的 dept_admin */
let deptToken: string;

// 与 fixtures/dx-history.json 第一条高度重合，触发「仅桩结果也要确认口径」的澄清门。
const STUB_HIT_PROMPT =
  '总装车间设备数据采集与 OEE 看板：在总装车间部署 PLC 数据采集网关，建设 OEE 实时看板，' +
  '提升设备综合效率，采集设备状态、停机原因与产量数据。关键词：设备采集 OEE 看板 总装 停机。' +
  '本项目投资 500 万元，预计年收益 900 万元。';

beforeAll(async () => {
  env = await createTestEnv();
  empToken = await env.login('wangwu@agentdesk.local');
  deptToken = await env.login('dept@agentdesk.local');
});

afterAll(async () => {
  await env.cleanup();
});

/** 直接读隔离 schema 的原始行，验证「落库」而不是只看接口回显。 */
async function queryDb<T = Record<string, unknown>>(
  sql: string,
  params: unknown[] = [],
): Promise<T[]> {
  const client = new pg.Client({ connectionString: env.config.databaseUrl });
  await client.connect();
  try {
    const res = await client.query(sql.replace(/__SCHEMA__/g, `"${env.schema}"`), params);
    return res.rows as T[];
  } finally {
    await client.end();
  }
}

async function createClarifiedTask(): Promise<{ taskId: string; elicitationId: string }> {
  const created = await env.api('POST', '/api/tasks', {
    token: empToken,
    body: {
      employeeKey: 'sfdx-project-reviewer',
      prompt: STUB_HIT_PROMPT,
      inputFiles: [
        {
          name: '课题申报书.md',
          path: 'C:\\agentdesk-workspace\\proposal.md',
          text: '本项目投资 500 万元，预计年收益 900 万元，用于总装车间数据采集与 OEE 看板建设。',
        },
      ],
    },
  });
  expect(created.status).toBe(201);
  const taskId = created.body.id as string;

  const detail = await waitFor(async () => {
    const r = await env.api('GET', `/api/tasks/${taskId}`, { token: empToken });
    return r.body?.status === 'SUSPENDED_WAITING_INPUT' ? r.body : null;
  });

  const requested = (detail.events as Array<Record<string, any>>).find(
    (e) => e.eventType === 'elicitation_requested',
  );
  expect(requested).toBeTruthy();
  const elicitation = (requested!.payload as Record<string, any>).elicitation;
  expect(elicitation.kind).toBe('single');
  expect(elicitation.options).toHaveLength(3);
  const payload = requested!.payload as Record<string, any>;
  // 62% 落在灰区：reason 说分数规则，prompt 额外披露“桩结果”来源。
  expect(String(payload.reason)).toMatch(/灰区|桩/);
  expect(String(elicitation.prompt)).toContain('尚未接入企业知识库');
  expect(detail.pendingApproval).toBeNull();
  return { taskId, elicitationId: elicitation.id as string };
}

describe('澄清追问状态机', () => {
  it('桩查重命中时挂起 SUSPENDED_WAITING_INPUT，并把问题持久化', async () => {
    const { taskId, elicitationId } = await createClarifiedTask();

    const rows = await queryDb<{ status: string; asked: any; answer: any }>(
      'SELECT status, input_json->\'clarificationAsked\' AS asked, input_json->\'clarificationAnswer\' AS answer FROM __SCHEMA__.tasks WHERE id=$1',
      [taskId],
    );
    expect(rows[0]!.status).toBe('SUSPENDED_WAITING_INPUT');
    expect(rows[0]!.asked.id).toBe(elicitationId);
    expect(rows[0]!.asked.skillRef).toBe('sfdx-duplicate-and-align@1.0.2');
    expect(rows[0]!.asked.candidates.length).toBeGreaterThan(0);
    expect(rows[0]!.answer).toBeNull();

  });

  it('等待澄清时拒绝新增消息，并拒绝错误的澄清编号', async () => {
    const { taskId, elicitationId } = await createClarifiedTask();

    const message = await env.api('POST', `/api/tasks/${taskId}/messages`, {
      token: empToken,
      body: { content: '顺便再改一版' },
    });
    expect(message.status).toBe(409);
    expect(message.body.error.code).toBe('TASK_WAITING_INPUT');

    const wrong = await env.api('POST', `/api/tasks/${taskId}/elicitation/not-a-real-id/answer`, {
      token: empToken,
      body: { value: 'treat-new' },
    });
    expect(wrong.status).toBe(404);

    const empty = await env.api('POST', `/api/tasks/${taskId}/elicitation/${elicitationId}/answer`, {
      token: empToken,
      body: {},
    });
    expect(empty.status).toBe(400);
  });

  it('回答后回写口径并从同一轮续跑到审批挂起', async () => {
    const { taskId, elicitationId } = await createClarifiedTask();

    const answered = await env.api('POST', `/api/tasks/${taskId}/elicitation/${elicitationId}/answer`, {
      token: empToken,
      body: { value: 'treat-new', text: '立项会已口头确认按新课题处理' },
    });
    expect(answered.status).toBe(200);
    expect(answered.body.task.id).toBe(taskId);

    const detail = await waitFor(async () => {
      const r = await env.api('GET', `/api/tasks/${taskId}`, { token: empToken });
      return r.body?.status === 'SUSPENDED_WAITING_APPROVAL' ? r.body : null;
    });
    expect(detail.pendingApproval).toBeTruthy();

    const rows = await queryDb<{ answer: any; asked: any }>(
      'SELECT input_json->\'clarificationAnswer\' AS answer, input_json->\'clarificationAsked\' AS asked FROM __SCHEMA__.tasks WHERE id=$1',
      [taskId],
    );
    expect(rows[0]!.answer.value).toBe('treat-new');
    expect(rows[0]!.answer.text).toContain('立项会');
    expect(rows[0]!.answer.elicitationId).toBe(elicitationId);
    expect(rows[0]!.asked.id).toBe(elicitationId);

    const events = await queryDb<{ event_type: string; payload: any }>(
      'SELECT event_type, payload FROM __SCHEMA__.session_events WHERE task_id=$1 ORDER BY seq_no',
      [taskId],
    );
    const answeredEvent = events.find((e) => e.event_type === 'elicitation_answered');
    expect(answeredEvent).toBeTruthy();
    expect(answeredEvent!.payload.value).toBe('treat-new');
    expect(events.filter((e) => e.event_type === 'task_started')).toHaveLength(2);
  });
});

describe('驳回采样落库', () => {
  it('审批驳回写入 eval_samples 并记 observe_feedback', async () => {
    const { taskId, elicitationId } = await createClarifiedTask();
    await env.api('POST', `/api/tasks/${taskId}/elicitation/${elicitationId}/answer`, {
      token: empToken,
      body: { value: 'treat-new' },
    });

    const suspended = await waitFor(async () => {
      const r = await env.api('GET', `/api/tasks/${taskId}`, { token: empToken });
      return r.body?.status === 'SUSPENDED_WAITING_APPROVAL' ? r.body : null;
    });
    const approval = suspended.pendingApproval as { id: string; version: number };

    const rejected = await env.api('POST', `/api/approvals/${approval.id}/decide`, {
      token: deptToken,
      body: { decision: 'rejected', comment: 'ROI 明显高估，需重算', version: approval.version },
    });
    expect(rejected.status).toBe(200);

    await waitFor(async () => {
      const r = await env.api('GET', `/api/tasks/${taskId}`, { token: empToken });
      return r.body?.status === 'REJECTED' ? r.body : null;
    });

    const samples = await queryDb<{
      id: string;
      dataset_id: string;
      human_verdict: string;
      human_correction: any;
      employee_version: string;
      reviewer_id: string;
      agent_output: any;
    }>('SELECT * FROM __SCHEMA__.eval_samples WHERE source_task_id=$1', [taskId]);
    expect(samples).toHaveLength(1);
    const sample = samples[0]!;
    expect(sample.dataset_id).toBe('ds_sfdx_v1');
    expect(sample.human_verdict).toBe('rejected');
    expect(sample.human_correction.reason).toBe('approval_rejected');
    expect(sample.human_correction.comment).toContain('ROI');
    expect(sample.employee_version).toBe('1.0.0');
    expect(sample.reviewer_id).toBeTruthy();
    expect(Array.isArray(sample.agent_output.deliverables)).toBe(true);
    expect(sample.agent_output.deliverables.length).toBeGreaterThan(0);

    const events = await queryDb<{ event_type: string; payload: any }>(
      'SELECT event_type, payload FROM __SCHEMA__.session_events WHERE task_id=$1 ORDER BY seq_no',
      [taskId],
    );
    const feedback = events.find(
      (e) => e.event_type === 'observe_feedback' && e.payload.source === 'approval_reject',
    );
    expect(feedback).toBeTruthy();
    expect(feedback!.payload.sampleId).toBe(sample.id);
    expect(feedback!.payload.verdict).toBe('rejected');

    const afterReject = await env.api('POST', `/api/tasks/${taskId}/elicitation/${elicitationId}/answer`, {
      token: empToken,
      body: { value: 'treat-new' },
    });
    expect(afterReject.status).toBe(409);
  });
});
