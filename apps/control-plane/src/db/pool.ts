import pg from 'pg';
import type { AppConfig } from '../config.js';

const { Pool } = pg;
export type DbPool = pg.Pool;
export type DbClient = pg.PoolClient;

export function createPool(config: Pick<AppConfig, 'databaseUrl' | 'dbSchema'>): DbPool {
  return new Pool({
    connectionString: config.databaseUrl,
    max: 10,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
    // A dedicated schema (tests) must be the only schema on the path so the
    // bootstrap check cannot accidentally see tables in "public".
    options: config.dbSchema ? `-c search_path=${config.dbSchema}` : undefined,
    application_name: 'agentdesk-control-plane',
  });
}

export async function withTransaction<T>(
  pool: DbPool,
  fn: (client: DbClient) => Promise<T>,
): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch {
      /* ignore rollback failure */
    }
    throw err;
  } finally {
    client.release();
  }
}

export type Db = DbPool | DbClient;
