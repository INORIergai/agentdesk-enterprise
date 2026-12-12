// 审计插件自检：真实引擎跑一轮对话 → 断言 session/event 已 append-only 落 PG → 验证篡改被拒。
// 需要 INTRANET_LLM_API_KEY；pg 驱动从 control-plane 解析（无需本包安装）。
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { createRequire } from 'node:module';
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { resolveDshBin, llmDefaults, APP_ROOT } from '../src/config.mjs';

const req = createRequire(import.meta.url);
let pg; try { pg = req('pg'); } catch { pg = req('D:/ai program/easywork/apps/control-plane/node_modules/pg'); }
const PG_ENTRY = 'D:/ai program/easywork/apps/control-plane/node_modules/pg';

const PROBE = resolve(APP_ROOT, '../../tmp/dsh-probe');
const DSH_HOME = resolve(PROBE, '.dsh-home');
const BIN = resolveDshBin();
const key = process.env.INTRANET_LLM_API_KEY;
if (!key) { console.error('缺 INTRANET_LLM_API_KEY'); process.exit(2); }
const llm = llmDefaults();

// 1) 读 .env → PG 连接串
const envTxt = readFileSync('D:/ai program/easywork/.env', 'utf8');
const E = Object.fromEntries(envTxt.split(/\r?\n/).filter((l) => /^[A-Za-z0-9_]+\s*=/.test(l)).map((l) => { const i = l.indexOf('='); return [l.slice(0, i).trim(), l.slice(i + 1).trim()]; }));
const PG = {
  host: process.env.BLUEJAY_AUDIT_PG_HOST || '127.0.0.1',
  port: Number(process.env.BLUEJAY_AUDIT_PG_PORT || 5433),
  user: process.env.BLUEJAY_AUDIT_PG_USER || E.POSTGRES_USER,
  password: process.env.BLUEJAY_AUDIT_PG_PASSWORD || E.POSTGRES_PASSWORD,
  db: process.env.BLUEJAY_AUDIT_PG_DB || E.POSTGRES_DB,
};
const conn = 'postgres://' + encodeURIComponent(PG.user) + ':' + encodeURIComponent(PG.password) + '@' + PG.host + ':' + PG.port + '/' + encodeURIComponent(PG.db);

const client = new pg.Client({ connectionString: conn });
await client.connect();

// 2) 安装插件到 sdk profile 的 node_modules
const dest = resolve(DSH_HOME, 'profiles/sdk/node_modules/@bluejay/audit-pg');
rmSync(dest, { recursive: true, force: true });
mkdirSync(dest, { recursive: true });
cpSync(resolve(APP_ROOT, 'audit-plugin/package.json'), resolve(dest, 'package.json'));
cpSync(resolve(APP_ROOT, 'audit-plugin/index.mjs'), resolve(dest, 'index.mjs'));

// 3) overlay：插入审计行 + 内网模型
const q = (x) => "'" + String(x).replace(/'/g, "''") + "'";
const overlay = resolve(PROBE, 'audit.overlay.yml');
writeFileSync(overlay, [
  '- insert:', '    - id: bluejay-audit-pg', "      name: '@bluejay/audit-pg'",
  '- id: agent-default-model', "  name: '@deepseek-ai/dsh-agent-default-model'", '  config:', '    provider: intranet', '    model: ' + q(llm.model),
  '- id: llm-pi-ai', "  name: '@deepseek-ai/dsh-llm-pi-ai'", '  config:', '    providers:', '      intranet:', '        displayName: 内网模型网关', '        apiKeyEnv: ' + q('INTRANET_LLM_API_KEY'), '        api: openai-completions', '        baseURL: ' + q(llm.baseUrl), '        compat:', '          thinkingFormat: deepseek', '        models:', '          - id: ' + q(llm.model), '            name: ' + q(llm.model), '            contextWindow: 128000',
].join('\n'));

// 4) 跑一轮对话
const sessionId = 'audit-' + Date.now();
const child = spawn(process.execPath, [BIN, '--profile', 'sdk', '--patch', overlay], {
  cwd: PROBE, env: { ...process.env, DSH_HOME, DSH_TELEMETRY_MODE: 'DISABLED', DSH_PERMISSION_MODE: 'read-only', INTRANET_LLM_API_KEY: key, BLUEJAY_AUDIT_PG_URL: conn, BLUEJAY_PG_MODULE: PG_ENTRY, NODE_PATH: 'D:/ai program/easywork/apps/control-plane/node_modules' }, stdio: ['pipe', 'pipe', 'pipe'],
});
const events = []; let resolveIdle; const waitP = new Promise((r) => (resolveIdle = r));
let nextId = 1; const pending = new Map(); const stderr = [];
child.stderr.on('data', (x) => stderr.push(x.toString()));
const rl = createInterface({ input: child.stdout });
rl.on('line', (l) => { const t = l.trim(); if (!t.startsWith('{')) return; let m; try { m = JSON.parse(t); } catch { return; } if (m.id !== undefined && m.method === undefined) { const p = pending.get(m.id); if (p) { pending.delete(m.id); p(m); } return; } if (m.method && m.id !== undefined) { send({ jsonrpc: '2.0', id: m.id, result: m.method === 'approval/request' ? { outcome: 'rejected' } : { cancelled: true } }); return; } if (m.method) { events.push(m); if (m.method === 'session.status' && m.params?.status === 'idle') resolveIdle?.(); } });
function send(o) { child.stdin.write(JSON.stringify(o) + '\n'); }
function request(m, p) { const id = nextId++; return new Promise((r) => { pending.set(id, r); send({ jsonrpc: '2.0', id, method: m, params: p }); }); }
const timer = setTimeout(() => { console.error('[verify-audit] TIMEOUT ' + stderr.join('').slice(-500)); child.kill(); process.exit(1); }, 200000);

await request('initialize', { cwd: PROBE, provider: 'intranet', model: llm.model, approvalRequests: false, capabilities: { userQuestions: false } });
await request('session/query', { sessionId, contentBlocks: [{ type: 'text', text: '审计自检：请只回复两个字：收到' }] });
await Promise.race([waitP, new Promise((r) => setTimeout(r, 170000))]);
await delay(1800); // 等异步 insert 落库
await request('shutdown', {}).catch(() => {});
await delay(600);
try { child.kill(); } catch {}
clearTimeout(timer);

// 5) 查库断言
let count = 0, types = [];
try {
  const q2 = await client.query('select count(*)::int as n, array_agg(distinct type) as types from bluejay_session_events where session_id=$1', [sessionId]);
  count = q2.rows[0].n; types = (q2.rows[0].types || []).filter(Boolean);
} catch (e) { console.error('[verify-audit] 查询失败: ' + e.message); }
const hasStart = types.includes('turn/start') || types.includes('user/message');
const hasEnd = types.includes('turn/end') || types.includes('assistant/message');

// 6) 篡改拒绝验证
let tamperRejected = false;
try { await client.query("update bluejay_session_events set type='hacked' where session_id=$1", [sessionId]); }
catch { tamperRejected = true; }

await client.end();
const ok = count > 0 && hasStart && hasEnd && tamperRejected;
console.log(JSON.stringify({ ok, sessionId, rowCount: count, eventTypes: types, tamperRejected, auditLog: stderr.join('').split('\n').filter((l) => l.includes('[audit-pg]')).slice(0, 4) }, null, 2));
process.exit(ok ? 0 : 1);
