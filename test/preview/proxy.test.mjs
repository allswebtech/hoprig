// The private proxy over real sockets, against a small stand-in for a dev server (src/preview/proxy.mjs).
import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import { WebSocket, WebSocketServer } from 'ws';
import vm from 'node:vm';
import { PreviewProxy } from '../../src/preview/proxy.mjs';
import { debugLinkHere } from '../../src/preview/rewrite.mjs';

const HOST = 'shop-box-preview.example.com';
const ORIGIN = `https://${HOST}`;
const DASH = 'https://dash.example.com';

// ---- the stand-in dev server: echoes what it was sent, redirects, sets cookies, streams, and speaks websocket ----
const seen = [];
const dev = http.createServer((req, res) => {
  seen.push(req.url);
  let u;
  try {
    u = new URL(req.url, 'http://x');
  } catch {
    u = { pathname: req.url }; // a path that is no address (//): the default page
  }
  if (u.pathname === '/echo') {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ method: req.method, url: req.url, headers: req.headers, body: Buffer.concat(chunks).toString() })));
    return;
  }
  if (u.pathname === '/redir') return res.writeHead(302, { location: `http://localhost:${dev.address().port}/next?a=1` }).end();
  if (u.pathname === '/cookies') return res.writeHead(200, { 'set-cookie': ['a=1; Domain=localhost; Path=/', 'hoprig_pv=evil; Path=/'] }).end('ok');
  // As a Flutter debug web server (DWDS) writes it: the debug client's address made from the Host it was asked under.
  if (u.pathname === '/main_module.bootstrap.js' || u.pathname === '/plain.js') {
    return res.writeHead(200, { 'content-type': 'application/javascript', etag: 'abc' }).end(`window.$dartAppId = "x";\nwindow.$dwdsDevHandlerPath = "ws://${req.headers.host}/$dwdsSseHandler";\nwindow.other = "ws://localhost:1/$dwdsSseHandler";\n`);
  }
  if (u.pathname === '/frame') return res.writeHead(200, { 'x-frame-options': 'DENY' }).end('framed');
  if (u.pathname === '/sse') {
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    let n = 0;
    const t = setInterval(() => {
      res.write(`data: ${++n}\n\n`);
      if (n === 3) {
        clearInterval(t);
        res.end();
      }
    }, 150);
    res.on('close', () => clearInterval(t));
    return;
  }
  res.writeHead(200, { 'content-type': 'text/html' }).end('<h1>shop</h1>');
});
const wss = new WebSocketServer({ server: dev });
const debugClients = [];
wss.on('connection', (ws, req) => {
  if (req.url === '/$dwdsSseHandler') debugClients.push({ host: req.headers.host, origin: req.headers.origin });
  ws.send(JSON.stringify({ origin: req.headers.origin, host: req.headers.host, cookie: req.headers.cookie || null }));
  ws.on('message', (m) => ws.send(`echo:${m}`));
});
await new Promise((r) => dev.listen(0, '127.0.0.1', r));
const devPort = dev.address().port;

const proxy = new PreviewProxy();
const { port: proxyPort } = await proxy.listen(0);
proxy.add({ id: 'p1', origin: ORIGIN, port: devPort, ancestors: [DASH] });

test.after(async () => {
  await proxy.close();
  wss.close();
  dev.closeAllConnections();
  await new Promise((r) => dev.close(r));
});

/** One request to the proxy under the preview host. */
const get = (path, { method = 'GET', headers = {}, host = HOST, body } = {}) =>
  new Promise((resolve, reject) => {
    const r = http.request({ host: '127.0.0.1', port: proxyPort, path, method, headers: { host, ...headers }, agent: false }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text: Buffer.concat(chunks).toString() }));
    });
    r.on('error', reject);
    r.end(body);
  });
/** Signed in as the owner: a ticket from the dashboard side, swapped at the proxy. Returns the cookie header value. */
async function signIn(id = 'p1', host = HOST) {
  const url = proxy.ticket(id);
  assert.ok(url, 'a ticket for a running preview');
  const t = new URL(url);
  assert.equal(t.host, host);
  const r = await get(`${t.pathname}${t.search}`, { host });
  assert.equal(r.status, 302);
  return r.headers['set-cookie'][0].split(';')[0];
}
const cookieOf = await signIn();

test('a request without the cookie gets the private page and reaches nobody', async () => {
  const before = seen.length;
  for (const headers of [{}, { cookie: 'sid=dash-cookie' }, { cookie: 'hoprig_pv=guess' }]) {
    const r = await get('/echo', { headers });
    assert.equal(r.status, 401);
    assert.match(r.text, /This preview is private\. Open it from your Hoprig\./);
    assert.equal(/shop|5173|dash\.example/.test(r.text.replace(/shop-box/g, '')), false, 'no project name or dashboard address');
    assert.match(r.headers['cache-control'], /no-store/);
  }
  assert.equal(seen.length, before, 'the dev server was never asked');
});

test('an unknown host gets 404 and a stopped preview says it is not running', async () => {
  const none = await get('/', { host: 'nobody-box-preview.example.com' });
  assert.equal(none.status, 404);
  proxy.add({ id: 'p9', origin: 'https://gone-box-preview.example.com', port: devPort });
  proxy.stop('p9');
  const r = await get('/', { host: 'gone-box-preview.example.com', headers: { cookie: cookieOf } });
  assert.equal(r.status, 503);
  assert.match(r.text, /This preview is not running\./);
  assert.equal(proxy.ticket('p9'), null, 'no ticket for a stopped preview');
  proxy.remove('p9');
  assert.equal((await get('/', { host: 'gone-box-preview.example.com' })).status, 404);
});

test('the ticket makes a host-only cookie and sends the person to the front page', async () => {
  const t = new URL(proxy.ticket('p1'));
  const r = await get(`${t.pathname}${t.search}`);
  assert.equal(r.status, 302);
  assert.equal(r.headers.location, '/');
  const sc = r.headers['set-cookie'][0];
  assert.match(sc, /^hoprig_pv=[A-Za-z0-9_-]{43}; Path=\/; HttpOnly; SameSite=Lax; Max-Age=43200; Secure$/);
  assert.equal(/Domain/i.test(sc), false, 'host-only');
  assert.match(r.headers['cache-control'], /no-store/);
  const again = await get(`${t.pathname}${t.search}`);
  assert.equal(again.status, 401, 'a ticket opens once');
});

test('a ticket of another preview or host does not work here', async () => {
  proxy.add({ id: 'p2', origin: 'https://blog-box-preview.example.com', port: devPort });
  const t = new URL(proxy.ticket('p2'));
  const r = await get(`${t.pathname}${t.search}`, { host: HOST });
  assert.equal(r.status, 401);
  proxy.remove('p2');
});

test('what the dev server receives: local host, no Hoprig cookie, no forwarding, no Cloudflare', async () => {
  const r = await get('/echo?x=1', {
    headers: {
      cookie: `${cookieOf}; sid=dash; theme=dark`,
      origin: ORIGIN,
      referer: `${ORIGIN}/page`,
      'x-forwarded-for': '203.0.113.9',
      'cf-connecting-ip': '203.0.113.9',
      'cf-ray': 'r',
      forwarded: 'for=1',
      authorization: 'Bearer app-own',
    },
  });
  assert.equal(r.status, 200);
  const got = JSON.parse(r.text);
  assert.equal(got.url, '/echo?x=1');
  assert.equal(got.headers.host, `localhost:${devPort}`);
  assert.equal(got.headers.origin, `http://localhost:${devPort}`);
  assert.equal(got.headers.referer, `http://localhost:${devPort}/page`);
  assert.equal(got.headers.cookie, 'theme=dark');
  for (const k of ['x-forwarded-for', 'cf-connecting-ip', 'cf-ray', 'forwarded']) assert.equal(k in got.headers, false, k);
  assert.equal(got.headers.authorization, 'Bearer app-own');
});

test('a body goes through whole, in both directions', async () => {
  const big = 'x'.repeat(1_500_000);
  const r = await get('/echo', { method: 'POST', headers: { cookie: cookieOf, origin: ORIGIN, 'content-type': 'text/plain', 'content-length': String(big.length) }, body: big });
  assert.equal(r.status, 200);
  assert.equal(JSON.parse(r.text).body.length, big.length);
});

test('redirects, cookies of the app and framing are rewritten', async () => {
  const r = await get('/redir', { headers: { cookie: cookieOf } });
  assert.equal(r.status, 302);
  assert.equal(r.headers.location, `${ORIGIN}/next?a=1`);
  const c = await get('/cookies', { headers: { cookie: cookieOf } });
  assert.deepEqual(c.headers['set-cookie'], ['a=1; Path=/'], 'no Domain, and the app cannot set our cookie');
  const f = await get('/frame', { headers: { cookie: cookieOf } });
  assert.equal('x-frame-options' in f.headers, false);
  assert.equal(f.headers['content-security-policy'], `frame-ancestors ${DASH}`);
});

test('a stream arrives chunk by chunk, not at the end', async () => {
  const t0 = Date.now();
  const stamps = await new Promise((resolve, reject) => {
    const out = [];
    const r = http.request({ host: '127.0.0.1', port: proxyPort, path: '/sse', headers: { host: HOST, cookie: cookieOf }, agent: false }, (res) => {
      res.on('data', (c) => out.push([Date.now() - t0, c.toString()]));
      res.on('end', () => resolve(out));
    });
    r.on('error', reject);
    r.end();
  });
  const data = stamps.filter(([, s]) => s.startsWith('data:'));
  assert.equal(data.length, 3);
  assert.ok(data[2][0] - data[0][0] >= 200, `the chunks were spread out: ${JSON.stringify(stamps)}`);
});

test('a websocket with the cookie passes both ways and the program sees a local origin and no Hoprig cookie', async () => {
  const ws = new WebSocket(`ws://127.0.0.1:${proxyPort}/hmr`, { headers: { host: HOST, cookie: `${cookieOf}; theme=dark`, origin: ORIGIN } });
  const msgs = [];
  await new Promise((resolve, reject) => {
    ws.on('message', (m) => {
      msgs.push(m.toString());
      if (msgs.length === 1) ws.send('ping');
      else resolve();
    });
    ws.on('error', reject);
  });
  ws.close();
  const first = JSON.parse(msgs[0]);
  assert.equal(first.origin, `http://localhost:${devPort}`);
  assert.equal(first.host, `localhost:${devPort}`);
  assert.equal(first.cookie, 'theme=dark');
  assert.equal(msgs[1], 'echo:ping');
});

test('a Flutter debug script: its debug client connects through the page\'s own address, so every page is one app to the tool', async () => {
  const r = await get('/main_module.bootstrap.js', { headers: { cookie: cookieOf } });
  assert.equal(r.status, 200);
  assert.equal(r.headers.etag, undefined, 'the program\'s tag named another script');
  assert.equal(Number(r.headers['content-length']), Buffer.byteLength(r.text));
  assert.doesNotMatch(r.text, new RegExp(`localhost:${devPort}`), 'no dev server address a phone cannot reach');
  assert.match(r.text, /window\.other = "ws:\/\/localhost:1\/\$dwdsSseHandler"/, 'nothing else is changed');
  // Two pages, on the domain (https) and on the computer's own name: each one's client asks its own address.
  const run = (location) => {
    const window = {};
    vm.runInNewContext(r.text, { window, location });
    return window.$dwdsDevHandlerPath;
  };
  assert.equal(run({ protocol: 'https:', host: HOST }), `wss://${HOST}/$dwdsSseHandler`);
  assert.equal(run({ protocol: 'http:', host: 'localhost:35349' }), 'ws://localhost:35349/$dwdsSseHandler');
  assert.equal(debugLinkHere('window.$dwdsDevHandlerPath = "http://localhost:9/a/$dwdsSseHandler";', { port: 9 }), 'window.$dwdsDevHandlerPath = (location.protocol === "https:" ? "https:" : "http:") + "//" + location.host + "/a/$dwdsSseHandler";', 'the stream way (SSE) as well');
  assert.equal((await get('/plain.js', { headers: { cookie: cookieOf } })).text.includes(`localhost:${devPort}`), true, 'only the bootstrap script is read');
  // Two connected pages through the proxy: both reach the program under the one local name.
  debugClients.length = 0;
  for (let i = 0; i < 2; i += 1) {
    const ws = new WebSocket(`ws://127.0.0.1:${proxyPort}/$dwdsSseHandler`, { headers: { host: HOST, cookie: cookieOf, origin: ORIGIN } });
    await new Promise((resolve, reject) => { ws.once('message', resolve); ws.once('error', reject); });
    ws.close();
  }
  assert.deepEqual(debugClients.map((c) => c.host), [`localhost:${devPort}`, `localhost:${devPort}`]);
});

test('a websocket without the cookie is refused with 401, and one from another site with 403', async () => {
  const status = (headers) =>
    new Promise((resolve) => {
      const ws = new WebSocket(`ws://127.0.0.1:${proxyPort}/hmr`, { headers: { host: HOST, ...headers } });
      ws.on('unexpected-response', (_req, res) => resolve(res.statusCode));
      ws.on('open', () => {
        ws.close();
        resolve('open');
      });
      ws.on('error', () => {});
    });
  assert.equal(await status({ origin: ORIGIN }), 401);
  assert.equal(await status({ cookie: 'sid=dash', origin: ORIGIN }), 401);
  assert.equal(await status({ cookie: cookieOf, origin: 'https://other-box-preview.example.com' }), 403);
  assert.equal(await status({ cookie: cookieOf, origin: DASH }), 403, 'not even the dashboard opens its socket');
});

test('a write from another origin is refused, even with the cookie; the program never sees it', async () => {
  const before = seen.length;
  for (const origin of ['https://other-box-preview.example.com', DASH, 'null']) {
    const r = await get('/echo', { method: 'POST', headers: { cookie: cookieOf, origin }, body: 'x' });
    assert.equal(r.status, 403, origin);
  }
  assert.equal(seen.length, before);
  const read = await get('/echo', { headers: { cookie: cookieOf, origin: 'https://other-box-preview.example.com' } });
  assert.equal(read.status, 200, 'a read is the browser\'s own cross-origin rules (CORS)');
});

test('the only path the proxy keeps for itself is /__hoprig/enter', async () => {
  const before = seen.length;
  for (const p of ['/__hoprig/', '/__hoprig/share/abc', '/__hoprig/other']) assert.equal((await get(p, { headers: { cookie: cookieOf } })).status, 404, p);
  assert.equal(seen.length, before, 'none of them reached the dev server');
});

test('/__hoprig/ping answers 204 with the marker header, for any host, with no sign-in and no body', async () => {
  const before = seen.length;
  for (const host of [HOST, 'nobody.example.com']) {
    const r = await get('/__hoprig/ping', { host });
    assert.equal(r.status, 204, host);
    assert.equal(r.headers['x-hoprig-preview'], '1');
    assert.equal(r.text, '');
  }
  const h = await get('/__hoprig/ping', { method: 'HEAD' });
  assert.equal(h.status, 204);
  assert.equal((await get('/__hoprig/ping', { method: 'POST' })).status, 404, 'only a read');
  assert.equal(seen.length, before, 'it never reached the dev server');
});

test('a dev server that does not answer gives a plain 502 page', async () => {
  proxy.add({ id: 'p3', origin: 'https://down-box-preview.example.com', port: 1 });
  const c = await signIn('p3', 'down-box-preview.example.com');
  const r = await get('/', { host: 'down-box-preview.example.com', headers: { cookie: c } });
  assert.equal(r.status, 502);
  assert.match(r.text, /The preview did not answer\./);
  proxy.remove('p3');
});

test('five wrong tickets lock the swap for a while', async () => {
  const own = new PreviewProxy();
  const { port } = await own.listen(0);
  own.add({ id: 'p4', origin: 'https://slow-box-preview.example.com', port: devPort });
  const swap = (path) =>
    new Promise((resolve, reject) => {
      http.get({ host: '127.0.0.1', port, path, headers: { host: 'slow-box-preview.example.com' }, agent: false }, (res) => {
        res.resume();
        res.on('end', () => resolve(res.statusCode));
      }).on('error', reject);
    });
  const codes = [];
  for (let i = 0; i < 6; i++) codes.push(await swap('/__hoprig/enter?t=wrong'));
  assert.deepEqual(codes, [401, 401, 401, 401, 401, 429]);
  const t = new URL(own.ticket('p4'));
  assert.equal(await swap(`${t.pathname}${t.search}`), 429, 'even a good one waits');
  await own.close();
});

test('Stop ends the cookies: the same cookie opens nothing afterwards', async () => {
  proxy.add({ id: 'p5', origin: 'https://end-box-preview.example.com', port: devPort });
  const c = await signIn('p5', 'end-box-preview.example.com');
  assert.equal((await get('/', { host: 'end-box-preview.example.com', headers: { cookie: c } })).status, 200);
  proxy.stop('p5');
  assert.equal((await get('/', { host: 'end-box-preview.example.com', headers: { cookie: c } })).status, 503);
  proxy.add({ id: 'p5', origin: 'https://end-box-preview.example.com', port: devPort });
  assert.equal((await get('/', { host: 'end-box-preview.example.com', headers: { cookie: c } })).status, 401, 'started again: the old cookie is dead');
  proxy.remove('p5');
});

test('what may be added: its own port and a host that another preview holds are refused', () => {
  assert.throws(() => proxy.add({ id: 'x', origin: 'https://a-box-preview.example.com', port: proxyPort }), /own port/);
  assert.throws(() => proxy.add({ id: 'y', origin: ORIGIN, port: devPort }), /already/);
  assert.throws(() => proxy.add({ id: 'z', origin: 'ftp://a.example.com', port: devPort }), /origin/);
  assert.throws(() => proxy.add({ id: 'w', origin: 'https://b-box-preview.example.com', port: 0 }), /port/);
  assert.throws(() => proxy.add({ id: 'v', origin: 'https://b-box-preview.example.com', port: devPort, target: 'example.org' }), /target/);
});

test('the proxy listens on this computer only', () => {
  assert.equal(proxy.server.address().address, '127.0.0.1');
});

test('a path that is no parseable address (//) is read as a path: the private page, then passed on, never a 500', async () => {
  for (const p of ['//', '//:x']) {
    const out = await get(p);
    assert.equal(out.status, 401, p);
    const before = seen.length;
    const r = await get(p, { headers: { cookie: cookieOf } });
    assert.equal(r.status, 200, p);
    assert.match(r.text, /<h1>shop<\/h1>/, p);
    assert.equal(seen[before], p, 'the dev server got the path as it was sent');
  }
});
