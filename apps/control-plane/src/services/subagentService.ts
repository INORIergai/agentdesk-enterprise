import type { DbPool } from '../db/pool.js';
import type { ReadOnlyTemplate } from '../lib/subagents.js';

/** 子 Agent 运行记录：每次委派一行，result_json 只存结构化结论（不含原始日志）。 */
export class SubagentService {
  constructor(private readonly pool: DbPool) {}

  async start(parentTaskId: string, template: ReadOnlyTemplate, goal: string): Promise<string> {
    const res = await this.pool.query<{ id: string }>(
      `INSERT INTO subagent_tasks (parent_task_id, template, goal, status)
       VALUES ($1,$2,$3,'running') RETURNING id`,
      [parentTaskId, template, goal.slice(0, 500)],
    );
    return res.rows[0]!.id;
  }

  async finish(
    id: string,
    status: 'succeeded' | 'failed',
    result: Record<string, unknown>,
  ): Promise<void> {
    await this.pool.query(
      `UPDATE subagent_tasks SET status=$2, result_json=$3, finished_at=NOW() WHERE id=$1`,
      [id, status, JSON.stringify(result)],
    );
  }
}
