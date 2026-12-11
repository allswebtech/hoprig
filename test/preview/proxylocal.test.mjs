// The local way in (src/preview/proxy.mjs): a preview opened on the computer itself goes through the private proxy too,
// on a port of its own for each preview, on this computer's loopback only. A one-time ticket from the dashboard signs the
// page in; its cookie is for that loopback name and port only. The dev server always sees one Host and Origin.
import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import test from 'node:test';
import { WebSocket, WebSocketServer } from 'ws';
import { PreviewProxy } from '../../src/preview/proxy.mjs';
import { ownPort } from './ownports.mjs';

const seen = [];
const dev = http.createServer((req, res) => {
  seen.push({ url: req.url, host: req.headers.host, origin: req.headers.origin || null, cookie: req.headers.cookie || null });
  if (req.url === '/redir') return res.writeHead(302, { location: `http://localhost:${dev.address().port}/next` }).end();
  res.writeHead(200, { 'content-type': 'text/html' }).end('<h1>the app</h1>');
});
const wss = new WebSocketServer({ server: dev });
wss.on('connection', (ws, req) => ws.send(JSON.stringify({ origin: req.headers.origin, host: req.headers.host })));
await new Promise((r) => dev.listen(0, '127.0.0.1', r));
const devPort = dev.address().port;

let now = { state: 'ready' };
const proxy = new PreviewProxy({ status: () => now });
const { port: mainPort } = await proxy.listen(0);
const q1 = await proxy.local('p1-l');
proxy.add({ id: 'p1-l', of: 'p1', local: true, port: devPort, ancestors: ['http://localhost:7433'] });
const q2 = await proxy.local('p2-l');
proxy.add({ id: 'p2-l', of: 'p2', local: true, port: devPort });
test.after(async () => {
  await proxy.close();
  wss.close();
  dev.closeAllConnections();
  await new Promise((r) => dev.close(r));
});

const get = (port, path, { host, headers = {}, method = 'GET' } = {}) =>
  new Promise((resolve, reject) => {
    const r = http.request({ host: '127.0.0.1', port, path, method, headers: { host: host || `127.0.0.1:${port}`, ...headers }, agent: false }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text: Buffer.concat(chunks).toString() }));
    });
    r.on('error', reject);
    r.end();
  });
/** The Open link's ticket for `name`, swapped: the cookie header the page then sends. */
async function signIn(id, name, port) {
  const url = proxy.ticket(id, { name });
  assert.ok(url, 'a ticket');
  const t = new URL(url);
  assert.equal(t.host, `${name}:${port}`, 'the ticket is for that name and the preview\'s own port');
  assert.equal(t.protocol, 'http:');
  const r = await get(port, `${t.pathname}${t.search}`, { host: t.host });
  assert.equal(r.status, 302);
  assert.equal(r.headers.location, '/');
  return { set: r.headers['set-cookie'], cookie: r.headers['set-cookie'].map((c) => c.split(';')[0]).join('; ') };
}

test('each local preview has a port of its own on loopback, never the dev server\'s, never the main port', async () => {
  assert.ok(Number.isInteger(q1) && q1 > 0);
  assert.notEqual(q1, q2);
  assert.notEqual(q1, devPort);
  assert.notEqual(q1, mainPort);
  assert.equal(await proxy.local('p1-l'), q1, 'asked again: the same port (the same address after Stop and Start)');
  const addr = proxy.locals.get('p1-l').server.address();
  assert.equal(addr.address, '127.0.0.1');
});

test('without the ticket: the private page, and the dev server is never asked', async () => {
  const before = seen.length;
  for (const headers of [{}, { cookie: 'sid=dash' }, { cookie: `hoprig_pv_${q1}=guess` }]) {
    const r = await get(q1, '/', { headers });
    assert.equal(r.status, 401);
    assert.match(r.text, /This preview is private\. Open it from your Hoprig\./);
  }
  assert.equal(seen.length, before);
});

test('the ticket signs that name and port in; the dev server sees one Host and Origin and none of our cookies', async () => {
  const { set, cookie } = await signIn('p1-l', '127.0.0.1', q1);
  assert.match(set[0], new RegExp(`^hoprig_pv_${q1}=[A-Za-z0-9_-]{43}; Path=/; HttpOnly; SameSite=Lax; Max-Age=43200$`), 'host-only, no Secure on plain http');
  // The pane beside the chat is another site (the other loopback name): a Lax cookie is neither set nor sent in its
  // frame, so the same sign-in is also kept in a partitioned cookie (only for frames of the page that opened it).
  assert.match(set[1], new RegExp(`^hoprig_pvf_${q1}=[A-Za-z0-9_-]{43}; Path=/; HttpOnly; SameSite=None; Secure; Partitioned; Max-Age=43200$`));
  assert.equal(set[0].split(';')[0].split('=')[1], set[1].split(';')[0].split('=')[1], 'one sign-in, two jars');
  assert.ok(set.every((c) => !/Domain/i.test(c)));
  const r = await get(q1, '/', { headers: { cookie: `${cookie}; sid=dash; app=1`, origin: `http://127.0.0.1:${q1}` } });
  assert.equal(r.status, 200);
  assert.match(r.text, /the app/);
  const last = seen.at(-1);
  assert.equal(last.host, `localhost:${devPort}`);
  assert.equal(last.origin, `http://localhost:${devPort}`);
  assert.equal(last.cookie, 'app=1');
  // the same preview on the other loopback name (a tab of a dashboard opened on the other name) needs its own ticket,
  // and the dev server sees the very same Host and Origin
  const other = await signIn('p1-l', 'localhost', q1);
  const r2 = await get(q1, '/', { host: `localhost:${q1}`, headers: { cookie: other.cookie, origin: `http://localhost:${q1}` } });
  assert.equal(r2.status, 200);
  assert.equal(seen.at(-1).host, `localhost:${devPort}`);
  assert.equal(seen.at(-1).origin, `http://localhost:${devPort}`);
  assert.equal((await get(q1, '/', { host: `localhost:${q1}`, headers: { cookie } })).status, 401, 'the cookie of 127.0.0.1 is not for localhost');
  // a redirect of the dev server to its own address comes back as the preview's address
  const red = await get(q1, '/redir', { headers: { cookie } });
  assert.equal(red.headers.location, `http://127.0.0.1:${q1}/next`);
});

test('a name that is not a loopback one is refused (a page that rebinds its name to this computer)', async () => {
  const { cookie } = await signIn('p1-l', '127.0.0.1', q1);
  for (const host of [`evil.example:${q1}`, 'evil.example', `127.0.0.1:${q1 + 1}`]) {
    const r = await get(q1, '/', { host, headers: { cookie } });
    assert.equal(r.status, 404, host);
  }
  assert.equal(proxy.ticket('p1-l', { name: 'evil.example' }), null);
  assert.equal(proxy.ticket('p1-l'), null, 'a local ticket names its loopback name');
});

test('one local preview\'s cookie does not open another, and the main port does not serve a local preview', async () => {
  const a = await signIn('p1-l', '127.0.0.1', q1);
  assert.equal((await get(q2, '/', { headers: { cookie: a.cookie.replaceAll(String(q1), String(q2)) } })).status, 401);
  assert.equal((await get(mainPort, '/', { host: `127.0.0.1:${q1}`, headers: { cookie: a.cookie } })).status, 404);
});

test('while it starts: the waiting page for a page load, 503 with Retry-After for the rest, nothing reaches the app', async () => {
  const { cookie } = await signIn('p1-l', '127.0.0.1', q1);
  now = { state: 'starting', name: 'counter', kind: 'flutter', seconds: 3, about: null };
  try {
    const before = seen.length;
    const page = await get(q1, '/', { headers: { cookie, 'sec-fetch-dest': 'document' } });
    assert.equal(page.status, 503);
    assert.match(page.text, /Starting…/);
    const js = await get(q1, '/main.dart.js', { headers: { cookie, 'sec-fetch-dest': 'script' } });
    assert.equal(js.status, 503);
    assert.equal(js.headers['retry-after'], '2');
    assert.equal(seen.length, before);
  } finally {
    now = { state: 'ready' };
  }
});

test('the hot-reload websocket passes with the cookie and its own origin, as on the domain', async () => {
  const { cookie } = await signIn('p1-l', '127.0.0.1', q1);
  const ws = new WebSocket(`ws://127.0.0.1:${q1}/ws`, { headers: { cookie, origin: `http://127.0.0.1:${q1}` } });
  const msg = await new Promise((resolve, reject) => {
    ws.once('message', (m) => resolve(JSON.parse(String(m))));
    ws.once('error', reject);
  });
  ws.close();
  assert.equal(msg.host, `localhost:${devPort}`);
  assert.equal(msg.origin, `http://localhost:${devPort}`);
  const no = new WebSocket(`ws://127.0.0.1:${q1}/ws`, { headers: { origin: `http://127.0.0.1:${q1}` } });
  const code = await new Promise((resolve) => no.once('unexpected-response', (_q, res) => resolve(res.statusCode)));
  assert.equal(code, 401);
});

test('a port change while it starts keeps the sign-in; Stop says not running and keeps the address; remove frees it', async () => {
  const { cookie } = await signIn('p2-l', '127.0.0.1', q2);
  proxy.add({ id: 'p2-l', of: 'p2', local: true, port: devPort });
  assert.equal((await get(q2, '/', { headers: { cookie } })).status, 200, 'the same run: the cookie still opens it');
  proxy.stop('p2-l');
  const r = await get(q2, '/', { headers: { cookie } });
  assert.equal(r.status, 503);
  assert.match(r.text, /This preview is not running\./);
  proxy.remove('p2-l');
  const refused = await new Promise((resolve) => {
    const s = net.connect({ host: '127.0.0.1', port: q2 });
    s.once('connect', () => (s.destroy(), resolve(false)));
    s.once('error', () => resolve(true));
  });
  assert.equal(refused, true, 'its port is free again');
});

test('a dev server that listens on ::1 only (a typed command that binds "localhost") is still reached', async (t) => {
  // The proxy asks 127.0.0.1 first and ::1 only when 127.0.0.1 refuses, so nothing may listen on 127.0.0.1 with the
  // ::1 server's number. A ::1 port asked of the system (port 0) is one of the ephemeral range, where in the whole suite
  // another test's server held 127.0.0.1 on the same number and answered (503) in its place: the port is one of this
  // process's own block (ownports.mjs), free on 127.0.0.1, never handed out by the system nor taken by other test files,
  // and never one of the proxy's own (those come from port 0).
  const q = await proxy.local('p6-l');
  const v6 = http.createServer((req, res) => res.end(`v6 ${req.headers.host}`));
  let e = null;
  for (let i = 0; i < 5; i += 1) {
    const p = await ownPort();
    e = await new Promise((r) => { v6.once('error', r); v6.listen(p, '::1', () => (v6.off('error', r), r(null))); });
    if (!e || e.code !== 'EADDRINUSE') break;
  }
  if (e) {
    proxy.remove('p6-l');
    assert.notEqual(e.code, 'EADDRINUSE', 'five ports of the own block are held on ::1');
    return t.skip('no IPv6 loopback here');
  }
  const port = v6.address().port;
  try {
    proxy.add({ id: 'p6-l', of: 'p6', local: true, port });
    const { cookie } = await signIn('p6-l', '127.0.0.1', q);
    const r = await get(q, '/', { headers: { cookie } });
    assert.equal(r.status, 200);
    assert.equal(r.text, `v6 localhost:${port}`);
    assert.equal((await get(q, '/', { headers: { cookie } })).text, `v6 localhost:${port}`, 'remembered');
  } finally {
    proxy.remove('p6-l');
    v6.close();
  }
});

test('the browser asks for the app manifest without cookies: a fixed stand-in, nothing of the project, the dev server not asked', async () => {
  const before = seen.length;
  const r = await get(q1, '/manifest.json', { headers: { 'sec-fetch-dest': 'manifest', 'sec-fetch-mode': 'cors' } });
  assert.equal(r.status, 200, 'not a failed request on a signed-in page');
  assert.match(r.headers['content-type'], /^application\/manifest\+json/);
  assert.deepEqual(JSON.parse(r.text), { name: 'Preview', display: 'browser' });
  assert.equal(r.headers['cache-control'], 'no-store');
  assert.equal(seen.length, before, 'the dev server is never asked without the sign-in');
  // Signed in (a page that says use-credentials): its own manifest, from the dev server.
  const { cookie } = await signIn('p1-l', '127.0.0.1', q1);
  const own = await get(q1, '/manifest.json', { headers: { cookie, 'sec-fetch-dest': 'manifest' } });
  assert.equal(own.text, '<h1>the app</h1>');
  // Anything else without the sign-in stays private.
  assert.equal((await get(q1, '/manifest.json', { headers: { 'sec-fetch-dest': 'script' } })).status, 401);
  assert.equal((await get(q1, '/manifest.json', { method: 'POST', headers: { 'sec-fetch-dest': 'manifest' } })).status, 401);
});
