/**
 * 多用户编排（决策 §4.1 A）：每用户独立 DSH 进程 + 独立 DSH_HOME + 独占端口。
 * 纯 Node 实现，复用 bin/bluejay.mjs 单用户启动器。
 */
import { spawn } from 'node:child_process';
import { connect } from 'node:net';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
export const LAUNCHER = resolve(HERE, '../bin/bluejay.mjs');

/** 从 base 起顺序分配 count 个端口。 */
export function allocatePorts(base, count) {
  return Array.from({ length: count }, (_, i) => base + i);
}

/** 为某用户拉起一个独立 DSH 进程。 */
export function spawnUser(user, port, extraEnv = {}, extraArgs = []) {
  const child = spawn(process.execPath, [LAUNCHER, '--user', user, '--port', String(port), '--no-open', ...extraArgs], {
    env: { ...process.env, ...extraEnv },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const rec = { user, port, child, logs: [], exit: null };
  const push = (d) => rec.logs.push(d.toString());
  child.stdout.on('data', push);
  child.stderr.on('data', push);
  child.on('exit', (code, signal) => { rec.exit = { code, signal }; });
  return rec;
}

/** 轮询等待端口可连接（accept / 401 都算存活）。 */
export function waitForPort(port, host = '127.0.0.1', timeoutMs = 40000) {
  const started = Date.now();
  return new Promise((res, rej) => {
    const attempt = () => {
      const s = connect({ port, host });
      s.once('connect', () => { s.destroy(); res(true); });
      s.once('error', () => {
        s.destroy();
        if (Date.now() - started > timeoutMs) rej(new Error('port ' + port + ' 未就绪'));
        else setTimeout(attempt, 300);
      });
    };
    attempt();
  });
}

/** 停掉一个用户进程。 */
export function stopUser(rec) {
  if (rec.child && rec.exit === null) { try { rec.child.kill(); } catch {} }
}
