// verify-firstscreen.mjs — 一条命令无人值守验证「首屏可输入 + 真实模型回复」。
//
// 零第三方依赖：用 CDP（Chrome DevTools Protocol）直连本机 Edge/Chrome 无头实例。
// 断言（全部自动，无需人工点击）：
//   1. editorReady       输入框元素出现且可见
//   2. introDialogClosed 首屏「预览版说明」弹窗被插件自动关闭
//   3. centerHitEditor   输入框中心 elementFromPoint 命中编辑器（未被遮挡）
//   4. keyboardWrites    键盘输入能写入编辑器
//   5. modelReplied      发送后拿到真实模型回复（出现「已完成」且正文非空）
//   6. noConsoleErrors   控制台无 error
//
// 用法：INTRANET_LLM_API_KEY=<密钥> node scripts/verify-firstscreen.mjs
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const APP = resolve(fileURLToPath(new URL('..', import.meta.url)));
const STAMP = Date.now();
const HOME = resolve('D:/ai program/easywork/tmp/bluejay-uicheck-' + STAMP);
const PROFILE = resolve('D:/ai program/easywork/tmp/edge-uicheck-' + STAMP);
const APP_PORT = 8791;
const CDP_PORT = 9300 + (STAMP % 300);
const PROMPT = '回复OK两个字';
const SEL = '[contenteditable="true"]';

const key = process.env.INTRANET_LLM_API_KEY;
if (!key) { console.error('缺少 INTRANET_LLM_API_KEY'); process.exit(2); }
mkdirSync(HOME, { recursive: true });
mkdirSync(PROFILE, { recursive: true });

const delay = (ms) => new Promise((r) => setTimeout(r, ms));
const fails = [];
const detail = {};
function check(name, ok, info) {
  detail[name] = { ok: !!ok, info: info === undefined ? null : info };
  if (!ok) fails.push(name);
}
async function pollUntil(fn, timeoutMs, intervalMs) {
  const t0 = Date.now();
  const step = intervalMs || 300;
  for (;;) {
    let v = null;
    try { v = await fn(); } catch { v = null; }
    if (v) return v;
    if (Date.now() - t0 > timeoutMs) return null;
    await delay(step);
  }
}
function killTree(pid) {
  if (!pid) return;
  try { spawn('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' }); } catch {}
}

// ---------- 1) 启动 Bluejay 实例（全新 DSH_HOME） ----------
const employee = process.env.BLUEJAY_TEST_EMPLOYEE;
const appChild = employee ? {} : spawn(process.execPath, [join(APP, 'bin/bluejay.mjs'), '--user', 'uicheck', '--port', String(APP_PORT), '--no-open'], {
  cwd: APP,
  env: Object.assign({}, process.env, { BLUEJAY_DSH_HOME: HOME, DSH_TELEMETRY_MODE: 'DISABLED', INTRANET_LLM_API_KEY: key }),
  stdio: ['ignore', 'pipe', 'pipe'],
});
let appOut = '';
appChild.stdout?.on('data', (d) => { appOut += String(d); });
appChild.stderr?.on('data', (d) => { appOut += String(d); });

const url = employee ? 'http://127.0.0.1:18999/login' : await pollUntil(() => {
  const m = /http:\/\/127\.0\.0\.1:\d+\/\?token=[^\s\r\n]+/.exec(appOut);
  return m ? m[0].replace(/:\d+\//, ':' + APP_PORT + '/') : null;
}, 60000, 400);
if (!url) {
  console.log(JSON.stringify({ ok: false, stage: 'app-boot', tail: appOut.slice(-600) }, null, 2));
  killTree(appChild.pid);
  process.exit(1);
}

// ---------- 2) 启动无头浏览器 ----------
const EDGES = [
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
];
const browserExe = EDGES.find((p) => existsSync(p));
if (!browserExe) {
  console.log(JSON.stringify({ ok: false, stage: 'browser-missing', tried: EDGES }, null, 2));
  killTree(appChild.pid);
  process.exit(1);
}
function launchBrowser(mode) {
  return spawn(browserExe, [mode, '--remote-debugging-port=' + CDP_PORT, '--user-data-dir=' + PROFILE,
    '--no-first-run', '--no-default-browser-check', '--disable-gpu', '--disable-extensions',
    '--window-size=1440,1024', '--disable-background-networking', 'about:blank'], { stdio: 'ignore' });
}
async function cdpVersion() {
  try {
    const r = await fetch('http://127.0.0.1:' + CDP_PORT + '/json/version');
    return r.ok ? await r.json() : null;
  } catch { return null; }
}
let browser = launchBrowser('--headless=new');
let version = await pollUntil(cdpVersion, 15000, 400);
if (!version) {
  killTree(browser.pid);
  browser = launchBrowser('--headless');
  version = await pollUntil(cdpVersion, 15000, 400);
}
if (!version) {
  console.log(JSON.stringify({ ok: false, stage: 'browser-start' }, null, 2));
  killTree(browser.pid); killTree(appChild.pid);
  process.exit(1);
}

const created = await (await fetch('http://127.0.0.1:' + CDP_PORT + '/json/new?' + encodeURIComponent('about:blank'), { method: 'PUT' })).json();
if (!created || !created.webSocketDebuggerUrl) {
  console.log(JSON.stringify({ ok: false, stage: 'cdp-target', created }, null, 2));
  killTree(browser.pid); killTree(appChild.pid);
  process.exit(1);
}

// ---------- 3) CDP 会话 ----------
const consoleErrors = [];
const networkErrors = [];
let socketOpened = false;
const cdp = await new Promise((resolveConn, rejectConn) => {
  const ws = new WebSocket(created.webSocketDebuggerUrl);
  let seq = 0;
  const pending = new Map();
  ws.addEventListener('message', (ev) => {
    let msg;
    try { msg = JSON.parse(String(ev.data)); } catch { return; }
    if (msg.method === 'Network.webSocketHandshakeResponseReceived' && msg.params.response.status === 101) socketOpened = true;
    if (msg.method === 'Network.responseReceived' && msg.params.response.status >= 400) {
      const response = msg.params.response;
      networkErrors.push([response.status, new URL(response.url).pathname]);
    }
    if (msg.id !== undefined && pending.has(msg.id)) {
      const p = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) p.reject(new Error(msg.error.message || 'cdp error'));
      else p.resolve(msg.result);
      return;
    }
    if (msg.method === 'Runtime.consoleAPICalled' && msg.params && msg.params.type === 'error') {
      const txt = (msg.params.args || []).map((a) => (a && (a.value || a.description)) || '').join(' ');
      consoleErrors.push(String(txt).slice(0, 200));
    }
    if (msg.method === 'Runtime.exceptionThrown') {
      const d = msg.params && msg.params.exceptionDetails;
      consoleErrors.push(String((d && d.text) || 'exception').slice(0, 200));
    }
  });
  ws.addEventListener('open', () => resolveConn({
    send(method, params) {
      const id = ++seq;
      return new Promise((res, rej) => {
        pending.set(id, { resolve: res, reject: rej });
        ws.send(JSON.stringify({ id: id, method: method, params: params || {} }));
      });
    },
    close() { try { ws.close(); } catch {} },
  }));
  ws.addEventListener('error', () => rejectConn(new Error('CDP 连接失败')));
});

async function evalOn(expr) {
  const r = await cdp.send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
  if (r && r.exceptionDetails) throw new Error(r.exceptionDetails.text || 'eval error');
  return r && r.result ? r.result.value : undefined;
}
const q = (s) => JSON.stringify(s);

await cdp.send('Page.enable');
await cdp.send('Network.enable');
await cdp.send('Runtime.enable');
await cdp.send('Page.navigate', { url: url });
if (employee) {
  const ready = await pollUntil(() => evalOn('!!document.querySelector("form")'), 10000);
  check('loginForm', !!ready);
  if (ready) {
    await evalOn('document.querySelector("[name=email]").value=' + q(employee + '@bluejay.internal'));
    await evalOn('document.querySelector("[name=password]").value=' + q(process.env.BLUEJAY_TEST_PASS));
    await evalOn('document.querySelector("form").requestSubmit()');
  }
  const loaded = await pollUntil(() => evalOn('location.pathname==="/" && !!document.querySelector(' + q(SEL) + ')'), 30000);
  check('workspace', !!loaded, networkErrors.slice(0, 5));
  if (!loaded) {
    console.error('workspace failed', await evalOn('location.pathname'), networkErrors.slice(0, 5), consoleErrors.slice(0, 2));
    killTree(browser.pid);
    process.exit(1);
  }
  const group = await evalOn('fetch("/api/me/policy").then(res=>res.json()).then(data=>data.policy.testGroup)');
  check('department', group === employee);
  await cdp.send('Page.reload');
  await delay(1200);
}

// ---------- 4) 断言 ----------
const editorReady = await pollUntil(() => evalOn('(()=>{const e=document.querySelector(' + q(SEL) + ');return !!e && e.getBoundingClientRect().height>10})()'), 45000, 500);
check('editorReady', !!editorReady);

const dialogClosed = await pollUntil(() => evalOn('!document.querySelector(' + q('[role="dialog"]') + ')'), 25000, 400);
check('introDialogClosed', !!dialogClosed);

const hit = await evalOn('(()=>{const e=document.querySelector(' + q(SEL) + ');if(!e)return null;const r=e.getBoundingClientRect();const t=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);return t?{same:!!(t===e||e.contains(t)),top:t.tagName,haspopup:e.getAttribute("aria-haspopup")}:null})()');
check('centerHitEditor', !!(hit && hit.same === true), hit);

const focused = await evalOn('(()=>{const e=document.querySelector(' + q(SEL) + ');if(!e)return false;e.focus();return document.activeElement===e})()');
await delay(400);
for (const ch of PROMPT) {
  await cdp.send('Input.dispatchKeyEvent', { type: 'char', text: ch });
  await delay(40);
}
await delay(600);
const draft = await evalOn('(document.querySelector(' + q(SEL) + ')||{}).innerText || ""');
check('keyboardWrites', !!draft && String(draft).indexOf(PROMPT) >= 0, { focused: !!focused, draft: String(draft).slice(0, 80) });

await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13, text: '\r' });
await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });

const replied = editorReady && await pollUntil(async () => {
  const txt = await evalOn('(document.body&&document.body.innerText)||""');
  if (!txt) return null;
  const idx = String(txt).lastIndexOf(PROMPT);
  if (idx < 0) return null;
  const after = String(txt).slice(idx + PROMPT.length);
  if (after.indexOf('已完成') >= 0 && after.replace(/\s+/g, '').length > 20) {
    return { after: after.replace(/\s+/g, ' ').slice(0, 160) };
  }
  return null;
}, 120000, 2000);
check('modelReplied', !!replied && /\bOK\b/i.test(replied.after), replied);
if (employee) check('webSocket', socketOpened);
check('noConsoleErrors', consoleErrors.length === 0, consoleErrors.slice(0, 3));
if (employee) {
  await cdp.send('Page.navigate', { url: new URL('/auth/logout', url).href });
  const loggedOut = await pollUntil(() => evalOn('location.pathname==="/login" && !!document.querySelector("form")'), 10000);
  check('logout', !!loggedOut && await evalOn('fetch("/api/me/policy").then(res=>res.status===401)'));
}

// ---------- 5) 收尾 ----------
try { await cdp.send('Browser.close'); } catch {}
try { cdp.close(); } catch {}
killTree(browser.pid);
killTree(appChild.pid);

const ok = fails.length === 0;
console.log(JSON.stringify({
  ok: ok,
  url: url.replace(/token=[^&\s]+/, 'token=***'),
  home: HOME,
  checks: detail,
  failures: fails,
}, null, 2));
process.exit(ok ? 0 : 1);
