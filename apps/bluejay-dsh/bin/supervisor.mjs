#!/usr/bin/env node
/**
 * 多用户编排 CLI（§4.1 A）。
 *   node bin/supervisor.mjs --users alice,bob --base-port 8800
 * 每用户一进程一端口一 DSH_HOME；Ctrl+C 统一停服。凭证经 INTRANET_LLM_API_KEY 继承。
 */
import { spawnUser, waitForPort, allocatePorts, stopUser } from '../src/supervisor.mjs';

function parseArgs(argv) {
  const o = { users: [], basePort: 8800 };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--users') o.users = String(argv[++i] || '').split(',').map((s) => s.trim()).filter(Boolean);
    else if (argv[i] === '--base-port') o.basePort = Number(argv[++i]);
  }
  return o;
}

const { users, basePort } = parseArgs(process.argv.slice(2));
if (users.length === 0) { console.error('用法: node bin/supervisor.mjs --users alice,bob --base-port 8800'); process.exit(2); }

const ports = allocatePorts(basePort, users.length);
const recs = users.map((u, i) => spawnUser(u, ports[i]));
let stopping = false;
function shutdown() {
  if (stopping) return; stopping = true;
  console.log('\n[supervisor] 停止全部实例…');
  for (const r of recs) stopUser(r);
  setTimeout(() => process.exit(0), 500);
}
process.on('SIGINT', shutdown); process.on('SIGTERM', shutdown);

try {
  await Promise.all(recs.map((r) => waitForPort(r.port)));
  console.log('[supervisor] 全部实例已就绪：');
  for (const r of recs) console.log('  - ' + r.user + '  →  http://127.0.0.1:' + r.port);
  console.log('[supervisor] Ctrl+C 停止。');
} catch (e) {
  console.error('[supervisor] 启动失败：' + e.message);
  for (const r of recs) console.error('  ' + r.user + ' 日志：' + r.logs.join('').slice(-400));
  shutdown();
}
// 常驻：任一子进程异常退出则整体退出
for (const r of recs) r.child.on('exit', () => { if (!stopping) { console.error('[supervisor] ' + r.user + ' 退出，停止全部。'); shutdown(); } });
setInterval(() => {}, 1 << 30);
