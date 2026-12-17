/** Single-machine, simulated operator console. No upstream execution. */
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { Vault, databasePath } from './vault.js';
import { archive } from './ledger.js';
import { int, record, requireThat as must } from './guard.js';

const staticFiles = new Map(
  [
    'index.html',
    'console.css',
    'desk.js',
    'views.js',
    'guard.js',
    'ledger.js',
    'scenarios.js',
    'logo.svg',
  ].map((name) => ['/' + name, name]),
);
const mime = { html: 'text/html', js: 'text/javascript', css: 'text/css', svg: 'image/svg+xml' };
export function createDesk(vault) {
  return createServer(async (req, res) => {
    const send = (status, value, type = 'application/json') => {
      res.writeHead(status, {
        'content-type': type + '; charset=utf-8',
        'cache-control': 'no-store',
        'x-content-type-options': 'nosniff',
        'referrer-policy': 'no-referrer',
        'content-security-policy':
          "default-src 'self'; base-uri 'none'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; form-action 'self'",
      });
      res.end(type === 'application/json' ? JSON.stringify(value) : value);
    };
    try {
      const host = '127.0.0.1:' + req.socket.localPort;
      if (req.headers.host !== host || (req.headers.origin && req.headers.origin !== 'http://' + host))
        return send(403, { message: '只允许环回地址同源访问' });
      const path = req.url.split('?')[0];
      const file = staticFiles.get(path === '/' ? '/index.html' : path);
      if (req.method === 'GET' && file)
        return send(200, readFileSync(new URL(file, import.meta.url)), mime[file.split('.').pop()]);
      if (req.method === 'GET' && path === '/api/ledger') {
        const { state, head } = vault.read();
        return send(200, { head, archive: archive(state) });
      }
      if (req.method === 'POST' && path === '/api/commands') {
        if (
          !/^application\/json(?:;|$)/i.test(req.headers['content-type'] ?? '') ||
          req.headers['x-scopebrake'] !== 'desk'
        )
          return send(415, { message: '仅接受控制台 JSON 请求' });
        const buffers = [];
        let size = 0;
        for await (const chunk of req) {
          size += chunk.length;
          if (size > 8192) return send(413, { message: '请求过大' });
          buffers.push(chunk);
        }
        const body = JSON.parse(Buffer.concat(buffers).toString());
        record(body, ['head', 'command'], '输入');
        must(typeof body.head === 'string' && body.head.length === 64, '缺少账本版本');
        const { state, head, event } = vault.send(body.command, body.head);
        return send(200, { head, event, archive: archive(state) });
      }
      return send(404, { message: '不存在的接口' });
    } catch (e) {
      const status =
        e.code === 'STALE'
          ? 409
          : e.code === 'FULL'
            ? 507
            : e.code === 'INVALID' || e instanceof SyntaxError
              ? 400
              : 500;
      send(status, { message: status === 500 ? '账本校验失败或不可用，请检查本地存储' : e.message });
    }
  });
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const port = Number(process.env.PORT || 7416);
  int(port, 1024, 65535, '端口');
  const vault = new Vault(databasePath(), process.argv.includes('--example'));
  const server = createDesk(vault);
  server.once('close', () => vault.close());
  server.listen(port, '127.0.0.1', () =>
    console.log('ScopeBrake • http://127.0.0.1:' + port + '/?desk=1\n' + databasePath()),
  );
  for (const signal of ['SIGTERM', 'SIGINT']) process.once(signal, () => server.close());
}
