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
}
