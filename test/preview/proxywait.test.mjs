// The private proxy while a preview STARTS (src/preview/proxy.mjs, pages.mjs waitingPage): a signed-in page load gets
// Hoprig's own waiting page (the project's name, the sheet's building words, a state route asked every 2 s, one reload at
// Ready), everything else 503 with Retry-After; nothing reaches the dev server before Ready (a Flutter app's half-built
// answers left a tab white for ever); the sign-in rule is the same as for the preview itself.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import test from 'node:test';
import { WebSocket } from 'ws';
import { PreviewProxy } from '../../src/preview/proxy.mjs';
import { STATE_PATH, WAIT_ASK_MS, waitingPage } from '../../src/preview/pages.mjs';
import { proxyStatus } from '../../src/preview/adapter.mjs';
import { buildingWords } from '../../web/chat/previewwords.js';

const HOST = 'counter-box-preview.example.com';
const ORIGIN = `https://${HOST}`;
const seen = [];
const dev = http.createServer((req, res) => {
  seen.push(req.url);
  res.writeHead(200, { 'content-type': 'text/html' }).end('<h1>the app</h1>');
});
await new Promise((r) => dev.listen(0, '127.0.0.1', r));

let now = { state: 'starting', name: 'counter <b>', kind: 'flutter', seconds: 7, about: 35 };
const asked = [];
const proxy = new PreviewProxy({ status: (id) => (asked.push(id), now) });
const { port: proxyPort } = await proxy.listen(0);
proxy.add({ id: 'p1', origin: ORIGIN, port: dev.address().port, ancestors: ['https://dash.example.com'] });
proxy.add({ id: 'p1-r', of: 'p1', origin: 'https://quick-words.trycloudflare.com', port: dev.address().port });
test.after(async () => {
  await proxy.close();
  dev.closeAllConnections();
  await new Promise((r) => dev.close(r));
});

const get = (path, { method = 'GET', headers = {}, host = HOST } = {}) =>
  new Promise((resolve, reject) => {
    const r = http.request({ host: '127.0.0.1', port: proxyPort, path, method, headers: { host, ...headers }, agent: false }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text: Buffer.concat(chunks).toString() }));
    });
    r.on('error', reject);
    r.end();
  });
async function signIn(id = 'p1', host = HOST) {
  const t = new URL(proxy.ticket(id));
  const r = await get(`${t.pathname}${t.search}`, { host });
  assert.equal(r.status, 302);
  return r.headers['set-cookie'][0].split(';')[0];
}
const cookie = await signIn();
const NAV = { accept: 'text/html,application/xhtml+xml', 'sec-fetch-dest': 'document', 'sec-fetch-mode': 'navigate' };

test('starting: a page load of the signed-in owner gets the waiting page; nothing reaches the dev server', async () => {
  now = { state: 'starting', name: 'counter <b>', kind: 'flutter', seconds: 7, about: 35 };
  const before = seen.length;
  const r = await get('/', { headers: { ...NAV, cookie } });
  assert.equal(r.status, 503);
  assert.equal(r.headers['retry-after'], '2');
  assert.match(r.headers['cache-control'], /no-store/);
  assert.equal(r.headers['set-cookie'], undefined, 'it sets no cookie');
  assert.match(r.text, /<p class="n">counter &lt;b&gt;<\/p>/, 'the project\'s name, escaped');
  const w = buildingWords(7, 35);
  assert.ok(r.text.includes(`<p class="h">${w.head}</p><p class="l">${w.line}</p>`), 'the sheet\'s own words');
  assert.match(r.text, /<p class="s">7 s so far<\/p>/);
  assert.equal(seen.length, before, 'the dev server was not asked');
  // Its one script is allowed by its hash and by nothing else; it may ask only its own origin.
  const csp = r.headers['content-security-policy'];
  const script = /<script>([\s\S]*)<\/script>/.exec(r.text)[1];
  assert.ok(csp.includes(`script-src 'sha256-${crypto.createHash('sha256').update(script).digest('base64')}'`), csp);
  assert.match(csp, /default-src 'none'/);
  assert.match(csp, /connect-src 'self'/);
  assert.match(csp, /frame-ancestors https:\/\/dash\.example\.com/, 'the pane beside the chat may show it');
  assert.ok(script.includes(STATE_PATH) && script.includes(String(WAIT_ASK_MS)) && script.includes('location.reload()'));
  // A frame (the pane) is a page load too; a tab without Sec-Fetch headers is known by its Accept.
  assert.equal((await get('/', { headers: { 'sec-fetch-dest': 'iframe', accept: '*/*', cookie } })).status, 503);
  assert.match((await get('/x', { headers: { accept: 'text/html', cookie } })).text, /class="h"/);
});

test('starting: what is not a page load gets 503 with Retry-After, so no empty script is kept', async () => {
  now = { state: 'starting', name: 'counter', kind: 'flutter', seconds: 3, about: null };
  const before = seen.length;
  for (const [path, headers] of [['/main_module.bootstrap.js', { 'sec-fetch-dest': 'script', accept: '*/*' }], ['/main.dart.js', {}], ['/', { 'sec-fetch-dest': 'empty', accept: 'text/html' }]]) {
    const r = await get(path, { headers: { ...headers, cookie } });
    assert.equal(r.status, 503, path);
    assert.equal(r.headers['retry-after'], '2');
    assert.match(r.headers['cache-control'], /no-store/);
    assert.equal(r.text, 'starting');
  }
  assert.equal((await get('/', { method: 'POST', headers: { cookie } })).status, 503);
  assert.equal(seen.length, before);
  const ws = new WebSocket(`ws://127.0.0.1:${proxyPort}/ws`, { headers: { host: HOST, cookie }, origin: ORIGIN });
  const code = await new Promise((res) => { ws.on('unexpected-response', (_q, r) => res(r.statusCode)); ws.on('open', () => res('open')); ws.on('error', () => {}); });
  assert.equal(code, 503, 'no hot-reload socket before Ready');
});

test('the sign-in rule is not weaker: without the cookie a starting preview is private, its state route too', async () => {
  now = { state: 'starting', name: 'counter', kind: 'flutter', seconds: 3, about: null };
  for (const headers of [NAV, { ...NAV, cookie: 'hoprig_pv=guess' }]) {
    const r = await get('/', { headers });
    assert.equal(r.status, 401);
    assert.match(r.text, /This preview is private/);
    assert.doesNotMatch(r.text, /counter/);
    assert.equal((await get(STATE_PATH, { headers })).status, 401);
  }
  // A cookie of this name's preview does not open another name.
  assert.equal((await get('/', { host: 'quick-words.trycloudflare.com', headers: { ...NAV, cookie } })).status, 401);
});

test('the state route says starting, ready or stopped; at Ready the page is the app; stopped is the not-running page', async () => {
  const ask = async (c = cookie) => JSON.parse((await get(STATE_PATH, { headers: { cookie: c } })).text);
  now = { state: 'starting', name: 'counter', kind: 'flutter', seconds: 3, about: null };
  assert.deepEqual(await ask(), { state: 'starting' });
  now = { state: 'ready', name: 'counter', kind: 'flutter' };
  assert.deepEqual(await ask(), { state: 'ready' });
  const r = await get('/', { headers: { ...NAV, cookie } });
  assert.equal(r.status, 200);
  assert.equal(r.text, '<h1>the app</h1>');
  now = { state: 'stopped' };
  assert.deepEqual(await ask(), { state: 'stopped' });
  const s = await get('/', { headers: { ...NAV, cookie } });
  assert.equal(s.status, 503);
  assert.match(s.text, /This preview is not running\./);
  now = null; // the runner does not know it: as before
  assert.equal((await get('/', { headers: { ...NAV, cookie } })).status, 200);
  assert.equal((await get('/__hoprig/other', { headers: { cookie } })).status, 404, 'the rest of the reserved path stays closed');
});

test('a temporary address asks the state of its own preview', async () => {
  now = { state: 'starting', name: 'counter', kind: 'flutter', seconds: 1, about: null };
  const c = await signIn('p1-r', 'quick-words.trycloudflare.com');
  asked.length = 0;
  const r = await get('/', { host: 'quick-words.trycloudflare.com', headers: { ...NAV, cookie: c } });
  assert.equal(r.status, 503);
  assert.deepEqual([...new Set(asked)], ['p1']);
});

test('the waiting page of a website that starts, and the runner\'s state as the proxy reads it', () => {
  const html = waitingPage({ name: 'shop', kind: 'next', seconds: 65, about: null });
  assert.match(html, /<p class="h">Starting…<\/p><p class="l">1 min 5 s so far\. First start can take a minute\.<\/p><p class="s"><\/p>/, 'the seconds once');
  const late = waitingPage({ name: 'app', kind: 'flutter', seconds: 120, about: 30 });
  assert.match(late, /<p class="h">Still building…<\/p><p class="l">Building the app: 2 min so far\.<\/p><p class="s"><\/p>/, 'the seconds once');
  const views = { a: { state: 'starting', name: 'app', kind: 'flutter', startedAt: Date.now() - 4000 }, b: { state: 'running', name: 'app', kind: 'flutter' }, c: { state: 'failed' } };
  const st = proxyStatus({ get: (id) => views[id] || null });
  assert.equal(st('a').state, 'starting');
  assert.equal(st('a').seconds, 4);
  assert.equal(st('a').name, 'app');
  assert.equal(st('b').state, 'ready');
  assert.equal(st('c').state, 'stopped');
  assert.equal(st('zz'), null);
  assert.equal(proxyStatus(() => null)('a'), null, 'no runner yet');
});
