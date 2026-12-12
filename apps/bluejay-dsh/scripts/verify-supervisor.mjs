// 多用户编排自检：起两个独立实例 → 端口就绪 → 断言存活 → 关停。
import { setTimeout as delay } from 'node:timers/promises';
import { spawnUser, waitForPort, stopUser } from '../src/supervisor.mjs';

process.env.LOCALAPPDATA = process.env.LOCALAPPDATA || 'D:\\ai program\\easywork\\tmp\\bluejay-multi';
if (!process.env.INTRANET_LLM_API_KEY) process.env.INTRANET_LLM_API_KEY = 'verify-dummy';
delete process.env.BLUEJAY_DSH_HOME;

const users = ['alice', 'bob'];
const ports = [18801, 18802];
const recs = users.map((u, i) => spawnUser(u, ports[i]));
let ok = false;
try {
  await Promise.all(recs.map((r) => waitForPort(r.port)));
  ok = recs.every((r) => r.exit === null);
} finally {
  for (const r of recs) stopUser(r);
  await delay(1000);
}
console.log(JSON.stringify({ ok, instances: recs.map((r) => ({ user: r.user, port: r.port, stopped: r.exit !== null })) }, null, 2));
process.exit(ok ? 0 : 1);
