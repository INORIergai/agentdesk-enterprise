/**
 * 对内入口反向代理：按用户把请求路由到各自的 DSH 实例端口，支持 HTTP 与 WebSocket 隧道。
 * 两种路由模式：
 *   - path：请求路径 /u/<user>/<rest> → 转发到该用户实例的 /<rest>（可配合 dsh --public-url 携带前缀）
 *   - host：Host 头 <user>.<baseDomain> → 转发到该用户实例，路径原样透传
 * WebSocket 走 server 'upgrade'：向上游重写握手请求行与 Host，之后双向 TCP 隧道（与具体 WS 协议无关）。
 */
import http from 'node:http';
import net from 'node:net';

function resolveTarget(req, routes, mode, baseDomain) {
  if (mode === 'host') {
    const host = String(req.headers.host || '').split(':')[0].toLowerCase();
    if (baseDomain && host.endsWith('.' + baseDomain)) {
      const user = host.slice(0, host.length - baseDomain.length - 1);
      const r = routes.get(user);
      if (r) return { user, ...r, path: req.url };
    }
    return null;
  }
  const u = new URL(req.url, 'http://gateway');
  const m = u.pathname.match(/^\/u\/([^/]+)(\/.*)?$/);
  if (!m) return null;
  const user = decodeURIComponent(m[1]);
  const r = routes.get(user);
  if (!r) return null;
  return { user, ...r, path: (m[2] || '/') + u.search };
}

/**
 * 创建网关。
 * @param {{routes: Map<string,{port:number,host?:string}>, mode?:'path'|'host', baseDomain?:string}} opts
 */
export function createGateway(opts) {
  const routeMap = opts.routes;
  const routes = new Map();
  for (const [k, v] of routeMap) routes.set(k, { port: v.port, host: v.host || '127.0.0.1' });
  const mode = opts.mode || 'path';
  const baseDomain = opts.baseDomain;
  const resolveRoute = opts.resolveRoute; // 可选：自定义路由决策（SSO 用）
  const preHandler = opts.preHandler;     // 可选：先于路由的处理（管理 API 用），返回 true 表示已处理

  const decide = (req) => (resolveRoute ? resolveRoute(req) : resolveTarget(req, routes, mode, baseDomain));

  const server = http.createServer(async (req, res) => {
    if (preHandler) { try { if (await preHandler(req, res)) return; } catch (e) { if (!res.headersSent) { res.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' }); res.end('preHandler error: ' + e.message); } return; } }
    const t = decide(req);
    if (t && t.kind === 'redirect') { res.writeHead(303, { location: t.to, 'cache-control': 'no-store' }); res.end(); return; }
    if (t && t.kind === 'error') { res.writeHead(t.status || 403, { 'content-type': 'text/plain; charset=utf-8' }); res.end(t.message || 'forbidden'); return; }
    if (!t) { res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }); res.end('bluejay gateway: no route for ' + req.url); return; }
    const headers = { ...req.headers, host: t.authority || t.host + ':' + t.port };
    const up = http.request({ host: t.host, port: t.port, method: req.method, path: t.path, headers }, (upres) => {
      res.writeHead(upres.statusCode || 502, upres.headers);
      upres.pipe(res);
    });
    up.on('error', (e) => { if (!res.headersSent) { res.writeHead(502, { 'content-type': 'text/plain; charset=utf-8' }); res.end('bluejay gateway: upstream error ' + e.message); } else { res.destroy(); } });
    req.pipe(up);
  });

  server.on('upgrade', (req, socket, head) => {
    const t = decide(req);
    if (!t || (t.kind !== undefined && t.kind !== 'node') || !t.port) { socket.destroy(); return; }
    const up = net.connect(t.port, t.host, () => {
      const lines = [req.method + ' ' + t.path + ' HTTP/' + req.httpVersion];
      const raw = req.rawHeaders;
      for (let i = 0; i < raw.length; i += 2) {
        const k = raw[i], v = raw[i + 1];
        if (k.toLowerCase() === 'host') lines.push(k + ': ' + (t.authority || t.host + ':' + t.port));
        else lines.push(k + ': ' + v);
      }
      lines.push('', '');
      up.write(lines.join('\r\n'));
      if (head && head.length) up.write(head);
      up.pipe(socket);
      socket.pipe(up);
    });
    up.on('error', () => socket.destroy());
    socket.on('error', () => up.destroy());
  });

  return {
    server,
    listen(port, host = '127.0.0.1') {
      return new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(port, host, () => resolve(server.address().port));
      });
    },
    close() { return new Promise((resolve) => server.close(() => resolve())); },
  };
}
