#!/usr/bin/env node
// A stand-in for a framework's dev server (Next.js, Vite, webpack-dev-server), for the preview's tests and its real run
// (tools/preview-real-run.mjs). What a preview depends on, as the real ones do it:
// - a request whose Host is not its own local one (localhost:P, 127.0.0.1:P) gets 403 "Blocked request. This host is not
//   allowed." (Vite's and webpack's allowedHosts); a dev resource (/_dev/*) or the hot-reload socket (/_dev/hmr) from an
//   Origin that is not a loopback one is refused (Next.js's allowedDevOrigins); a socket without an Origin is let in;
// - the first page takes 6 s (a first compile; a page asked meanwhile waits for the same compile);
// - the page connects ws(s)://<location.host>/_dev/hmr, writes "hmr: connected", and shows a text pushed on it without
//   a reload; a change of <dir>/page.txt is pushed; /_dev/loads says how many pages were loaded;
// - it reads <dir>/.env WITHOUT overwriting its environment; POST /login redirects to ${SITE_URL}/account and sets
//   __Host-session (Secure; Path=/; HttpOnly) only when SITE_URL starts with https://; /account says "signed in as
//   demo" only with that cookie;
// - /health answers 200; /rows prints the rows of the JSON file DATABASE_URL names (file:<path>).
//
//   node devserver.mjs <dir> [--port P]     (P: else the environment's PORT)
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { dataFile, settings } from './env.mjs';

const args = process.argv.slice(2);
const at = args.indexOf('--port');
const port = Number(at >= 0 ? args[at + 1] : process.env.PORT);
const dir = path.resolve(args.find((a, i) => !a.startsWith('--') && i !== at + 1) || '.');
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  console.error('usage: devserver.mjs <dir> --port P');
  process.exit(2);
}
const env = settings(dir);
const COMPILE_MS = 6000;
const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);
const ownHost = (h) => [`localhost:${port}`, `127.0.0.1:${port}`].includes(String(h || '').toLowerCase());
const localOrigin = (o) => {
  try {
    return LOOPBACK.has(new URL(o).hostname);
  } catch {
    return false;
  }
};
const pageText = () => {
  try {
    return fs.readFileSync(path.join(dir, 'page.txt'), 'utf8').trim();
  } catch {
    return '';
  }
};
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const PAGE = (text) => `<!doctype html><html><head><meta charset="utf-8"><link rel="icon" href="data:,"><title>shop</title></head>
<body><p id="text">${esc(text)}</p><p id="hmr">hmr: waiting</p>
<form method="post" action="/login"><button>Sign in</button></form>
<script>
const ws = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/_dev/hmr');
ws.onopen = () => { document.getElementById('hmr').textContent = 'hmr: connected'; };
ws.onmessage = (e) => { document.getElementById('text').textContent = e.data; };
</script></body></html>`;

let compiled = null;
let loads = 0;
const sockets = new Set();
const frame = (text) => {
  const b = Buffer.from(text);
  const head = b.length < 126 ? Buffer.from([0x81, b.length]) : Buffer.from([0x81, 126, b.length >> 8, b.length & 255]);
  return Buffer.concat([head, b]);
};
const push = (text) => {
  for (const s of sockets) s.write(frame(text));
};
let last = pageText();
setInterval(() => {
  const now = pageText();
  if (now !== last) {
    last = now;
    push(now);
  }
}, 200).unref();

// Every answer of its own says so (X-Standin), so a run through a real tunnel can tell it from anything else's.
const send = (res, status, body, headers = {}) => res.writeHead(status, { 'content-type': 'text/plain; charset=utf-8', 'x-standin': 'shop', ...headers }).end(body);
const server = http.createServer(async (req, res) => {
  if (!ownHost(req.headers.host)) return send(res, 403, 'Blocked request. This host is not allowed.');
  const p = new URL(req.url, `http://localhost:${port}`).pathname;
  if (p.startsWith('/_dev/')) {
    if (req.headers.origin && !localOrigin(req.headers.origin)) return send(res, 403, 'Cross-origin request to a dev resource blocked.');
    if (p === '/_dev/loads') return send(res, 200, `${loads}\n`);
    return send(res, 404, 'not found');
  }
  if (p === '/health') return send(res, 200, 'ok\n');
  if (p === '/' && req.method === 'GET') {
    compiled ||= new Promise((r) => setTimeout(r, COMPILE_MS));
    await compiled;
    loads++;
    return send(res, 200, PAGE(pageText()), { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
  }
  if (p === '/login' && req.method === 'POST') {
    req.resume();
    const site = String(env.SITE_URL || '').replace(/\/+$/, '');
    const cookie = site.startsWith('https://') ? { 'set-cookie': ['__Host-session=demo; Secure; Path=/; HttpOnly; SameSite=Lax'] } : {};
    return send(res, 303, '', { location: `${site}/account`, ...cookie });
  }
  if (p === '/account') {
    const mine = /(?:^|;\s*)__Host-session=demo(?:;|$)/.test(String(req.headers.cookie || ''));
    return send(res, 200, `<!doctype html><p>${mine ? 'signed in as demo' : 'not signed in'}</p>`, { 'content-type': 'text/html; charset=utf-8' });
  }
  if (p === '/rows') {
    const file = dataFile(dir, env.DATABASE_URL);
    let rows = [];
    try {
      rows = JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch {
      return send(res, 500, 'the database cannot be read\n');
    }
    return send(res, 200, `${rows.map((r) => r.name).join('\n')}\n`);
  }
  return send(res, 404, `shop stand-in: no page ${p}\n`);
});
server.on('upgrade', (req, sock) => {
  const p = new URL(req.url, `http://localhost:${port}`).pathname;
  const no = (code, why) => sock.end(`HTTP/1.1 ${code} ${why}\r\nX-Standin: shop\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
  if (!ownHost(req.headers.host)) return no(403, 'Forbidden');
  if (p !== '/_dev/hmr') return no(404, 'Not Found (shop stand-in)');
  if (req.headers.origin && !localOrigin(req.headers.origin)) return no(403, 'Forbidden');
  const key = req.headers['sec-websocket-key'];
  if (!key) return no(400, 'Bad Request');
  const accept = crypto.createHash('sha1').update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest('base64');
  sock.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
  sockets.add(sock);
  sock.on('data', (b) => {
    if ((b[0] & 0x0f) === 8) sock.end(); // a close frame
  });
  sock.on('close', () => sockets.delete(sock));
  sock.on('error', () => sockets.delete(sock));
});
server.listen(port, '127.0.0.1', () => console.log(`ready on http://localhost:${port}`));
for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, () => process.exit(0));
