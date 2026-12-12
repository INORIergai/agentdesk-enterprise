// 真机只读对话 e2e：真实引擎 + 内网模型，断言「零工具 + 正文回复」。
// 需要：INTRANET_LLM_API_KEY（网关密钥）+ 可用的 tmp/dsh-probe（含 sdk profile）。
// 用法：INTRANET_LLM_API_KEY=xxx node scripts/e2e-readonly.mjs
import { spawn, spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { resolve } from 'node:path';
import { resolveDshBin, llmDefaults, APP_ROOT } from '../src/config.mjs';
import { ZERO_EGRESS_ROWS } from '../src/profile.mjs';

const PROBE = resolve(APP_ROOT, '../../tmp/dsh-probe');
const BIN = resolveDshBin();
const DSH_HOME = process.env.BLUEJAY_E2E_HOME || resolve(PROBE, '.dsh-home');
const key = process.env.INTRANET_LLM_API_KEY;
if (!key) { console.error('缺少 INTRANET_LLM_API_KEY'); process.exit(2); }
const llm = llmDefaults();

// 真实工具提供行（跨 profile 的超集）；执行器/注册表（tool-executor-*、tools）保留
const TOOL_PROVIDERS = ['tool-fs','tool-fs-search','tool-pwsh','tool-bash','tool-web','tool-todo','tool-skill','tool-subagent','tool-subagent-control','tool-subagent-fork','tool-agent-team','tool-workflow','tool-goal','tool-jobs','tool-working-directory','office-kit','workspace-dependencies','skill-office','plugin-manager','tool-plugin-manager','present','tool-present','tool-ask-user','tool-schedule'];

const env = { ...process.env, DSH_HOME, DSH_TELEMETRY_MODE: 'DISABLED' };
const dump = spawnSync(process.execPath, [BIN, '--profile', 'sdk', '--dump-default-config'], { cwd: PROBE, encoding: 'utf8', maxBuffer: 64 << 20, env });
if (dump.status !== 0) { console.error('dump 失败', (dump.stderr||'').slice(-500)); process.exit(1); }
const ids = [...dump.stdout.matchAll(/^- id: (.+)$/gm)].map((m) => m[1].trim());
const toolish = ids.filter((id) => TOOL_PROVIDERS.includes(id));

const q = (v) => "'" + String(v).replace(/'/g, "''") + "'";
const L = ['# e2e 只读 overlay（动态生成）'];
for (const row of ZERO_EGRESS_ROWS) {
  if (!ids.includes(row.id)) continue;
  L.push('- id: ' + row.id, "  name: '" + row.name + "'", '  disabled: true');
  if (row.config) { L.push('  config:', row.config); }
}
for (const id of toolish) L.push('- id: ' + id, '  disabled: true');
L.push('- id: agent-default-model', "  name: '@deepseek-ai/dsh-agent-default-model'", '  config:', '    provider: intranet', '    model: ' + q(llm.model));
L.push('- id: llm-pi-ai', "  name: '@deepseek-ai/dsh-llm-pi-ai'", '  config:', '    providers:', '      intranet:', '        displayName: 内网模型网关', '        apiKeyEnv: ' + q('INTRANET_LLM_API_KEY'), '        api: openai-completions', '        baseURL: ' + q(llm.baseUrl), '        compat:', '          thinkingFormat: deepseek', '        models:', '          - id: ' + q(llm.model), '            name: ' + q(llm.model), '            contextWindow: 128000');
const overlay = resolve(PROBE, 'bluejay-e2e.overlay.yml');
writeFileSync(overlay, L.join('\n'));

const child = spawn(process.execPath, [BIN, '--profile', 'sdk', '--patch', overlay], { cwd: PROBE, env: { ...env, DSH_PERMISSION_MODE: 'read-only', INTRANET_LLM_API_KEY: key }, stdio: ['pipe','pipe','pipe'] });
const events = []; let resolveIdle; const waitP = new Promise((r) => (resolveIdle = r));
let nextId = 1; const pending = new Map(); const stderr = [];
child.stderr.on('data', (x) => stderr.push(x.toString()));
const rl = createInterface({ input: child.stdout });
rl.on('line', (l) => {
  const t = l.trim(); if (!t.startsWith('{')) return; let m; try { m = JSON.parse(t); } catch { return; }
  if (m.id !== undefined && m.method === undefined) { const p = pending.get(m.id); if (p) { pending.delete(m.id); p(m); } return; }
  if (m.method && m.id !== undefined) { send({ jsonrpc: '2.0', id: m.id, result: m.method === 'approval/request' ? { outcome: 'rejected' } : { cancelled: true } }); return; }
  if (m.method) { events.push(m); if (m.method === 'session.status' && m.params?.status === 'idle') resolveIdle?.(); }
});
function send(o) { child.stdin.write(JSON.stringify(o) + '\n'); }
function request(m, p) { const id = nextId++; return new Promise((r) => { pending.set(id, r); send({ jsonrpc: '2.0', id, method: m, params: p }); }); }
const timer = setTimeout(() => { console.error(JSON.stringify({ ok: false, reason: 'TIMEOUT', stderr: stderr.join('').slice(-600) })); child.kill(); process.exit(1); }, 200000);

const prompt = ['# 角色\n代码助手\n沟通风格：结论先行', '# 用户诉求\n请列出你能调用的工具名称。如果你没有任何可用工具，请直接回答「当前没有可用工具」。', '# 本轮边界\n你处于只读对话模式：没有可用的文件、命令或网络工具。请直接回答用户，不要声称已读取文件、已执行命令或已修改任何内容。'].join('\n\n');

const init = await request('initialize', { cwd: PROBE, provider: 'intranet', model: llm.model, approvalRequests: false, capabilities: { userQuestions: false } });
await request('session/query', { sessionId: 'e2e-' + Date.now(), contentBlocks: [{ type: 'text', text: prompt }] });
await Promise.race([waitP, new Promise((r) => setTimeout(r, 170000))]);

let reply = '', usage = null, turnEnd = null; const toolCalls = [];
for (const e of events) {
  const ev = e.params?.event; const ty = String(ev?.type ?? e.method);
  if (ty === 'assistant/message') {
    for (const b of (ev?.data?.message?.content ?? [])) if (b?.type === 'text') reply = b.text;
    for (const part of (ev?.data?.stream ?? [])) { const c = part?.chunk ?? part; if (c?.type === 'usage') usage = c.usage; }
  }
  if (ty.indexOf('tool/') === 0) toolCalls.push(ty);
  if (ty === 'turn/end') turnEnd = ev?.data?.reason;
}
const completed = turnEnd?.kind === 'completed';
const ok = !init.error && completed && toolCalls.length === 0 && reply.length > 0;
console.log(JSON.stringify({ ok, initError: init.error || null, toolCalls, reply: reply.slice(0, 300), usage, turnEnd }, null, 2));
await request('shutdown', {}).catch(() => {}); clearTimeout(timer); child.kill(); process.exit(ok ? 0 : 1);
