/**
 * @bluejay/audit-pg — 审计插件
 *
 * 订阅 DSH 的 session/event，把每个事件 append-only 写入 PostgreSQL 的
 * bluejay_session_events 表（附篡改拒绝触发器，呼应「审计不可篡改」红线）。
 *
 * 配置（Loader 行 config 或环境变量）：
 *   connectionString / BLUEJAY_AUDIT_PG_URL  — PG 连接串（必填，否则审计关闭）
 * pg 驱动解析：优先 require('pg')；失败则 require(process.env.BLUEJAY_PG_MODULE)。
 */
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);

export const name = 'bluejay-audit-pg';

function loadPg() {
  try { return require('pg'); }
  catch (e) {
    const p = process.env.BLUEJAY_PG_MODULE;
    if (p) return require(p);
    throw new Error('bluejay-audit-pg: 无法加载 pg 驱动（依赖未装且未设 BLUEJAY_PG_MODULE）');
  }
}

const DDL = [
  'create table if not exists bluejay_session_events (',
  '  id bigserial primary key,',
  '  session_id text not null,',
  '  seq bigint,',
  '  type text not null,',
  '  data jsonb,',
  '  ingested_at timestamptz not null default now()',
  ');',
  'create index if not exists bluejay_session_events_session_idx on bluejay_session_events(session_id, id);',
  'create or replace function bluejay_session_events_append_only() returns trigger as $$',
  "begin raise exception 'bluejay_session_events is append-only (audit integrity)'; end; $$ language plpgsql;",
  'drop trigger if exists bluejay_session_events_no_mutate on bluejay_session_events;',
  'create trigger bluejay_session_events_no_mutate before update or delete on bluejay_session_events',
  '  for each row execute function bluejay_session_events_append_only();',
].join('\n');

function safeJson(v) {
  if (v === undefined) return null;
  try { return JSON.stringify(v).replace(/\\u0000/g, ''); } catch { return null; }
}

export function apply(ctx, config = {}) {
  const conn = config.connectionString || process.env.BLUEJAY_AUDIT_PG_URL;
  if (!conn) { console.error('[audit-pg] 未配置 BLUEJAY_AUDIT_PG_URL / connectionString，审计关闭'); return; }
  const pg = loadPg();
  const pool = new pg.Pool({ connectionString: conn, max: 4 });
  pool.query(DDL).then(() => console.error('[audit-pg] 就绪，订阅 session/event')).catch((e) => console.error('[audit-pg] DDL 失败: ' + e.message));

  ctx.on('session/event', (session, event) => {
    const seq = typeof event?.seq === 'number' ? event.seq : null;
    const sid = String(session?.id ?? '');
    const type = String(event?.type ?? 'unknown');
    pool.query(
      'insert into bluejay_session_events(session_id, seq, type, data) values($1,$2,$3,$4::jsonb)',
      [sid, seq, type, safeJson(event?.data)],
    ).catch((e) => console.error('[audit-pg] insert 失败: ' + e.message));
  });

  ctx.effect(() => () => { pool.end().catch(() => {}); });
}
