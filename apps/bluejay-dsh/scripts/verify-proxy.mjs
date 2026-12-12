// 反向代理自检（确定性，不依赖 DSH 浏览器握手）：
//   - HTTP：/u/alice/* → alice 上游，/u/bob/* → bob 上游，未知用户 404
//   - WebSocket：经网关 'upgrade' 隧道到正确上游并回显
import http from 'node:http';
import net from 'node:net';
import { createHash } from 'node:crypto';
import { createGateway } from '../src/proxy.mjs';

function mockUpstream(id) {
  const server = http.createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ id, method: req.method, path: req.url }));
  });
  server.on('upgrade', (req, socket) => {
    const key = req.headers['sec-websocket-key'] || '';
    const accept = createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
    socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ' + accept + '\r\n\r\n');
    socket.on('data', (d) => socket.write(Buffer.concat([Buffer.from(id + ':'), d])));
    socket.on('error', () => {});
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port })));
}

function httpGet(port, path) {
  return new Promise((resolve, reject) => {
    http.get({ host: '127.0.0.1', port, path }, (res) => {
      let b = ''; res.on('data', (d) => (b += d)); res.on('end', () => resolve({ status: res.statusCode, body: b }));
    }).on('error', reject);
  });
}

function wsEcho(port, path, expectId) {
  return new Promise((resolve, reject) => {
    const s = net.connect(port, '127.0.0.1');
    let upgraded = false; let buf = Buffer.alloc(0);
    const t = setTimeout(() => { s.destroy(); reject(new Error('ws timeout')); }, 6000);
    s.on('connect', () => {
      s.write('GET ' + path + ' HTTP/1.1\r\nHost: 127.0.0.1:' + port + '\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n');
    });
    s.on('data', (d) => {
      buf = Buffer.concat([buf, d]);
      if (!upgraded) {
        const idx = buf.indexOf('\r\n\r\n');
        if (idx === -1) return;
        const head = buf.toString('latin1', 0, idx);
        if (!/ 101 /.test(head)) { clearTimeout(t); s.destroy(); reject(new Error('no 101: ' + head.split('\r\n')[0])); return; }
        upgraded = true; buf = buf.slice(idx + 4); s.write('ping');
      }
      if (upgraded && buf.toString('latin1').includes(expectId + ':ping')) { clearTimeout(t); s.destroy(); resolve(true); }
    });
    s.on('error', (e) => { clearTimeout(t); reject(e); });
  });
}

console.error('[verify-proxy] 启动 mock 上游…');
const a = await mockUpstream('alice');
const b = await mockUpstream('bob');
const routes = new Map([['alice', { port: a.port }], ['bob', { port: b.port }]]);
const gw = createGateway({ routes, mode: 'path' });
const entry = await gw.listen(0);
console.error('[verify-proxy] 网关监听 ' + entry);

const results = {};
const r1 = await httpGet(entry, '/u/alice/hello?x=1');
results.httpAlice = { status: r1.status, id: JSON.parse(r1.body).id, path: JSON.parse(r1.body).path };
const r2 = await httpGet(entry, '/u/bob/world');
results.httpBob = { status: r2.status, id: JSON.parse(r2.body).id, path: JSON.parse(r2.body).path };
const r3 = await httpGet(entry, '/u/carol/nope');
results.httpUnknownUser = { status: r3.status };
results.wsAlice = await wsEcho(entry, '/u/alice/ws', 'alice').catch((e) => 'ERR:' + e.message);
results.wsBob = await wsEcho(entry, '/u/bob/ws', 'bob').catch((e) => 'ERR:' + e.message);

const ok = results.httpAlice.id === 'alice' && results.httpAlice.path === '/hello?x=1'
  && results.httpBob.id === 'bob' && results.httpBob.path === '/world'
  && results.httpUnknownUser.status === 404
  && results.wsAlice === true && results.wsBob === true;

console.log(JSON.stringify({ ok, entryPort: entry, ...results }, null, 2));
process.exit(ok ? 0 : 1);
