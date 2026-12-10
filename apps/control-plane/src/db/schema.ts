import { readFileSync } from 'node:fs';
import type { AppConfig } from '../config.js';
import type { DbPool } from './pool.js';

/**
 * Idempotent schema bootstrap. If `departments` is absent (local PG not yet
 * initialised by docker-entrypoint), execute the canonical DDL from db/init.
 * A docker-init'ed database already has the schema and only needs the
 * append-only column migration below.
 */
export async function ensureSchema(pool: DbPool, config: AppConfig): Promise<{ created: boolean }> {
  const exists = await pool.query("SELECT to_regclass('departments') AS reg");
  const created = !exists.rows[0]?.reg;
  if (created) {
    const ddl = readFileSync(config.schemaSqlPath, 'utf8');
    await pool.query(ddl);
  }
  await runAppendOnlyMigrations(pool);
  return { created };
}

/**
 * Additive, backwards-compatible columns. The task permits only appending
 * fields/indexes to db/init; these ALTERs mirror that in live databases.
 */
export async function runAppendOnlyMigrations(pool: DbPool): Promise<void> {
  await pool.query(`
    ALTER TABLE asset_reviews
      ADD COLUMN IF NOT EXISTS security_scan_status VARCHAR(16) NOT NULL DEFAULT 'pending',
      ADD COLUMN IF NOT EXISTS security_scan_report JSONB NOT NULL DEFAULT '{}'::jsonb
  `);
  await pool.query(`
    DO $$
    BEGIN
      IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'asset_reviews_security_scan_status_check'
      ) THEN
        ALTER TABLE asset_reviews
          ADD CONSTRAINT asset_reviews_security_scan_status_check
          CHECK (security_scan_status IN ('pending', 'passed', 'failed'));
      END IF;
    END $$;
  `);
  // 运行期可配置项（模型网关地址/模型/加密后的 API Key）。IF NOT EXISTS 保证已初始化库平滑升级。
  await pool.query(`
    CREATE TABLE IF NOT EXISTS app_settings (
      key         TEXT PRIMARY KEY,
      value       TEXT NOT NULL,
      updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  // 反馈样本定位到具体交付物 / SOP 步骤，并记录产出该输出的员工版本（Issue #4）。
  // 旧数据保持 NULL，聚合查询会回退到员工当前上架版本。
  await pool.query(`
    ALTER TABLE eval_samples
      ADD COLUMN IF NOT EXISTS deliverable_id TEXT,
      ADD COLUMN IF NOT EXISTS step_skill VARCHAR(128),
      ADD COLUMN IF NOT EXISTS employee_version VARCHAR(32)
  `);
  // 任务内多轮：追加追问 / 修改 / 重新生成都写入同一任务的 task_messages。
  // 旧任务没有历史消息时按空会话处理，不影响已完成的审计与交付物。
  await pool.query(`
    CREATE TABLE IF NOT EXISTS task_messages (
      id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      task_id       UUID NOT NULL REFERENCES tasks(id),
      turn_no       INT NOT NULL CHECK (turn_no >= 1),
      role          VARCHAR(16) NOT NULL CHECK (role IN ('user', 'assistant')),
      content       TEXT NOT NULL DEFAULT '',
      input_files   JSONB NOT NULL DEFAULT '[]'::jsonb,
      superseded_by UUID REFERENCES task_messages(id),
      created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await pool.query(`
    CREATE INDEX IF NOT EXISTS idx_task_messages_task_turn
      ON task_messages(task_id, turn_no, created_at)
  `);
  await pool.query(`
    CREATE INDEX IF NOT EXISTS idx_task_messages_live
      ON task_messages(task_id, created_at) WHERE superseded_by IS NULL
  `);

  // v1.7：任务租约。执行者每次迭代续租；进程崩溃后租约过期即可被回收，不再出现「永远执行中」。
  await pool.query('ALTER TABLE tasks ADD COLUMN IF NOT EXISTS lease_until TIMESTAMPTZ');

  // v1.7：子 Agent 运行记录（explore / verifier 只读委派，独立上下文，只回传结构化结论）。
  // 不建外键：父任务删除时保留子 Agent 轨迹用于审计。
  await pool.query(`
    CREATE TABLE IF NOT EXISTS subagent_tasks (
      id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      parent_task_id UUID NOT NULL,
      template       VARCHAR(32) NOT NULL CHECK (template IN ('explore', 'worker', 'verifier')),
      status         VARCHAR(16) NOT NULL DEFAULT 'running'
                     CHECK (status IN ('running', 'succeeded', 'failed')),
      goal           TEXT NOT NULL DEFAULT '',
      result_json    JSONB,
      created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      finished_at    TIMESTAMPTZ
    )
  `);
  await pool.query(
    'CREATE INDEX IF NOT EXISTS idx_subagent_tasks_parent ON subagent_tasks(parent_task_id, created_at)',
  );

  // v1.7：逐 AI 员工的运行配置（管理员可调，覆盖 Manifest 默认）。
  // 默认 approval_mode='off'：先关掉全部人工审核，让基础链路不被审批打断。
  await pool.query(`
    CREATE TABLE IF NOT EXISTS ai_employee_runtime (
      -- 不建外键：ai_employees 的唯一键是 (employee_key, version)，单列无唯一约束。
      employee_key   VARCHAR(128) PRIMARY KEY,
      enabled        BOOLEAN NOT NULL DEFAULT TRUE,
      approval_mode  VARCHAR(16) NOT NULL DEFAULT 'off'
                     CHECK (approval_mode IN ('off', 'enterprise', 'all')),
      max_loops      INT,
      budget_cny     NUMERIC(10, 2),
      tools_allow    TEXT[],
      tools_deny     TEXT[],
      prompt_append  TEXT NOT NULL DEFAULT '',
      updated_by     UUID REFERENCES accounts(id),
      updated_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);

  // v1.7：审批人可配置（员工自选优先，管理员可代设），为空回退部门/平台管理员。
  await pool.query(
    'ALTER TABLE accounts ADD COLUMN IF NOT EXISTS approver_id UUID REFERENCES accounts(id)',
  );

  // v1.7：澄清追问成为一等状态（SUSPENDED_WAITING_INPUT）与独立事件类型。
  // 约束名由 PostgreSQL 按 table_column_check 规则自动生成；先 DROP IF EXISTS 保证重复执行安全。
  await pool.query('ALTER TABLE tasks DROP CONSTRAINT IF EXISTS tasks_status_check');
  await pool.query(`
    ALTER TABLE tasks ADD CONSTRAINT tasks_status_check CHECK (status IN (
      'CREATED', 'RUNNING', 'SUSPENDED_WAITING_APPROVAL', 'SUSPENDED_WAITING_INPUT',
      'RESUMING', 'COMPLETED', 'FAILED', 'REJECTED', 'CANCELLED'
    ))
  `);
  await pool.query(
    'ALTER TABLE session_events DROP CONSTRAINT IF EXISTS session_events_event_type_check',
  );
  await pool.query(`
    ALTER TABLE session_events ADD CONSTRAINT session_events_event_type_check CHECK (event_type IN (
      'task_started', 'skill_invoked', 'tool_called',
      'guard_blocked', 'approval_requested', 'approval_decided',
      'observe_feedback', 'task_completed', 'error',
      'elicitation_requested', 'elicitation_answered'
    ))
  `);
}
