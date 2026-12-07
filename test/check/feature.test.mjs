// The Preview and Check routes (src/check/feature.mjs) on a stand-in for the runner's adapter (src/preview/adapter.mjs, whose
// own test runs the real thing): who may use them, the state a page reads, typed words and the project's own words that
// wait for his yes, the Check kept and served, one at a time.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { sandbox } from '../server/helpers.mjs';

const box = sandbox('check-feature');
test.after(() => box.cleanup());
const { checkFeature, defaultKind, kindsFor } = await import('../../src/check/feature.mjs');

const project = path.join(box.root, 'shop');
fs.mkdirSync(project);
const ctxOf = (caller = 'page') => ({ caller: () => caller, authed: () => true, readJson: async (req) => req.body });
const chat = { recordOf: (id) => (id === 'c1' ? { cwd: project } : null) };
const req = (url, body, host = 'localhost:7433') => ({ url, headers: { host }, body });
const route = (f, method, url) => f.routes.find(([m, re]) => m === method && re.test(url.split('?')[0]));
const call = async (f, method, url, body, host) => {
  const r = route(f, method, url);
  assert.ok(r, `a route for ${method} ${url}`);
  return r[2](req(url, body, host), r[1].exec(url.split('?')[0]));
};
/** A stand-in for the runner's adapter: the typed words are kept per folder, a start is at once running (or failed, for `crash`). */
const fakePreviews = ({ ask = null } = {}) => {
  const runs = new Map();
  const kept = new Map();
  return {
    kept,
    state: (dir) => {
      const r = runs.get(dir);
      return { state: r ? r.state : 'none', port: r ? r.port : null, command: r ? r.command : null, guess: null, needCommand: !r && !kept.has(dir) && !ask, reason: r ? r.reason : null, tail: r ? r.tail : [], ...(ask && !r ? { ask: { ...ask, dir } } : {}) };
    },
    async start(dir, o = {}) {
      if (o.command !== undefined) {
        if (!Array.isArray(o.command)) throw Object.assign(new Error('the start command is a list of words'), { status: 400 });
        kept.set(dir, o.command);
      }
      const command = kept.get(dir);
      if (!command) throw Object.assign(new Error('type the command'), { status: 409, details: { code: 'command' } });
      runs.set(dir, command[1] === 'crash.mjs'
        ? { state: 'failed', port: null, command, reason: 'It stopped: exit code 3.', tail: ['about to fail', 'made-up trouble'] }
        : { state: 'running', port: 5100, command, reason: null, tail: [] });
    },
    async stop(dir) { runs.delete(dir); },
    portOf: (dir) => (runs.get(dir) && runs.get(dir).state === 'running' ? runs.get(dir).port : null),
  };
};
const mk = (extra = {}, caller) => checkFeature(ctxOf(caller), { chat, previews: fakePreviews(), dir: () => path.join(box.state, 'checks'), ...extra });
const until = async (fn, ms = 15000) => { for (const t = Date.now() + ms; Date.now() < t;) { const v = await fn(); if (v) return v; await new Promise((r) => setTimeout(r, 100)); } throw new Error('waited too long'); };

test('every route is the owner\'s page only: the assistant\'s door and a computer link are refused', async () => {
  for (const who of ['self', 'computer']) {
    const f = mk({}, who);
    for (const [method, re] of f.routes) {
      const url = method === 'GET' ? '/api/preview?chat=c1' : '/api/preview/start';
      const literal = re.source.replace(/\\\//g, '/').replace(/^\^|\$$/g, ''); // a route with no variable part: its own path
      const sample = /^[\w/-]+$/.test(literal) ? `${literal}${method === 'GET' ? '?chat=c1' : ''}` : `/api/preview/${re.source.split('\\/').pop().replace(/\$.*/, '')}`;
      await assert.rejects(() => route(f, method, sample)[2](req(sample, { chat: 'c1' }), []), (e) => e.status === 403, `${method} ${url} from ${who}`);
    }
  }
});

test('the page of a main computer of the owner, relayed with its page mark, may list and start; a token alone is refused', async () => {
  const { OWNER_PAGE_HEADER, SELF_HEADER } = await import('../../src/machines/relay.mjs');
  const { createToken } = await import('../../src/machines/tokens.mjs');
  const hub = createToken('made-up-hub', { hub: true });
  const script = createToken('made-up-script');
  const via = (tokenId, headers) => {
    const f = checkFeature(ctxOf('computer'), { chat, previews: fakePreviews(), dir: () => path.join(box.state, 'checks'), tokenId: () => tokenId });
    return (method, url, body) => {
      const r = route(f, method, url);
      return r[2]({ url, headers: { host: 'localhost:7433', ...headers }, body }, r[1].exec(url.split('?')[0]));
    };
  };
  for (const [id, h, why] of [[hub.id, {}, 'the hub token without its page mark'], [hub.id, { [OWNER_PAGE_HEADER]: '1', [SELF_HEADER]: '1' }, 'Tia through the hub'], [script.id, { [OWNER_PAGE_HEADER]: '1' }, 'a token that is no hub'], [null, { [OWNER_PAGE_HEADER]: '1' }, 'no token']]) {
    const c = via(id, h);
    await assert.rejects(() => c('GET', '/api/preview?chat=c1'), (e) => e.status === 403, `list: ${why}`);
    await assert.rejects(() => c('POST', '/api/preview/start', { chat: 'c1' }), (e) => e.status === 403, `start: ${why}`);
  }
  const c = via(hub.id, { [OWNER_PAGE_HEADER]: '1' });
  assert.ok(await c('GET', '/api/preview?chat=c1'), 'the list answers');
  // Past the owner gate: the start then asks for the project's command (the feature's own step), never a 403.
  await c('POST', '/api/preview/start', { chat: 'c1' }).then((r) => assert.ok(r), (e) => assert.notEqual(e.status, 403, e.message));
});

test('a terminal session (no chat record) is previewed from its own folder, also through a hub; a token alone is refused', async () => {
  const { OWNER_PAGE_HEADER } = await import('../../src/machines/relay.mjs');
  const { createToken } = await import('../../src/machines/tokens.mjs');
  const hub = createToken('made-up-hub3', { hub: true });
  const asked = [];
  const sessionCwd = async (name) => { asked.push(name); return name === 'shop-1' ? project : null; };
  const via = (headers) => {
    const f = checkFeature(ctxOf('computer'), { chat, sessionCwd, previews: fakePreviews(), dir: () => path.join(box.state, 'checks'), tokenId: () => hub.id });
    return (method, url, body) => { const r = route(f, method, url); return r[2]({ url, headers: { host: 'localhost:7433', ...headers }, body }, r[1].exec(url.split('?')[0])); };
  };
  await assert.rejects(() => via({})('GET', '/api/preview/candidates?chat=shop-1'), (e) => e.status === 403, 'the hub token without its page mark');
  assert.deepEqual(asked, [], 'refused before the session is looked at');
  const c = via({ [OWNER_PAGE_HEADER]: '1' });
  assert.ok(await c('GET', '/api/preview/candidates?chat=shop-1'), 'its candidates');
  await c('POST', '/api/preview/start', { chat: 'shop-1' }).then((r) => assert.ok(r), (e) => assert.notEqual(e.status, 403, e.message));
  assert.ok(asked.includes('shop-1'));
  await assert.rejects(() => c('GET', '/api/preview/candidates?chat=nobody'), (e) => e.status === 404, 'no such session');
});

test('the default address kind follows how the dashboard page was opened', () => {
  assert.equal(defaultKind('localhost:7433'), 'computer');
  assert.equal(defaultKind('127.0.0.1:7433'), 'computer');
  assert.equal(defaultKind('[::1]:7433'), 'computer');
  assert.equal(defaultKind('pc.example.com', { customHost: 'pc.example.com' }), 'domain');
  assert.equal(defaultKind('quiet-fox.trycloudflare.com'), 'random');
  assert.equal(defaultKind('192.168.1.5:7433'), null);
  assert.equal(defaultKind('192.168.1.5:7433', { randomOn: true }), 'random');
  assert.equal(kindsFor('localhost')[0].offered, true);
  assert.equal(kindsFor('pc.example.com')[0].offered, false);
});

test('a project it cannot start says what to do; typed words are kept for the folder and start it; Stop ends it', async () => {
  const previews = fakePreviews();
  const f = mk({ previews });
  const s0 = await call(f, 'GET', '/api/preview?chat=c1');
  assert.equal(s0.state, 'none');
  assert.equal(s0.needCommand, true);
  assert.equal(s0.project, 'shop');
  await assert.rejects(() => call(f, 'POST', '/api/preview/start', { chat: 'c1' }), (e) => e.status === 409 && e.details.code === 'command');
  await assert.rejects(() => call(f, 'POST', '/api/preview/start', { chat: 'c1', command: 'node site.mjs' }), (e) => e.status === 400);
  const s1 = await call(f, 'POST', '/api/preview/start', { chat: 'c1', command: ['node', 'site.mjs'] });
  assert.equal(s1.state, 'running');
  assert.match(s1.address, /^http:\/\/127\.0\.0\.1:5100\/$/, 'the page is on localhost, so the link is the other loopback name');
  assert.deepEqual(previews.kept.get(fs.realpathSync(project)), ['node', 'site.mjs'], 'his typed words go to the runner for the folder, by the chat\'s own folder');
  const gone = await call(f, 'POST', '/api/preview/stop', { chat: 'c1' });
  assert.equal(gone.state, 'none');
  assert.equal(gone.address, null);
  await f.close();
});

test('the project\'s own words that wait for his yes come through the state as ask, with the folder to answer for', async () => {
  const f = mk({ previews: fakePreviews({ ask: { kind: 'confirm', text: 'node site.mjs', seen: 'a'.repeat(64) } }) });
  const s = await call(f, 'GET', '/api/preview?chat=c1');
  assert.equal(s.needCommand, false);
  assert.deepEqual(s.ask, { kind: 'confirm', text: 'node site.mjs', seen: 'a'.repeat(64), dir: fs.realpathSync(project) });
});

test('without a runner the state says nothing runs and a start says so', async () => {
  const f = mk({ previews: null });
  assert.equal((await call(f, 'GET', '/api/preview?chat=c1')).state, 'none');
  await assert.rejects(() => call(f, 'POST', '/api/preview/start', { chat: 'c1' }), (e) => e.status === 501);
});

test('the same page on his own domain gets no address to open yet, and still a state', async () => {
  const f = mk();
  await call(f, 'POST', '/api/preview/start', { chat: 'c1', command: ['node', 'site.mjs'] });
  const up = await until(async () => { const s = await call(f, 'GET', '/api/preview?chat=c1', null, 'pc.example.com'); return s.state === 'running' && s; });
  assert.equal(up.address, null);
  assert.equal(up.kinds[0].offered, false);
  await f.close();
});

test('a start that ends at once passes its one-line reason and the last lines of its output on', async () => {
  const f = mk();
  await call(f, 'POST', '/api/preview/start', { chat: 'c1', command: ['node', 'crash.mjs'] });
  const s = await call(f, 'GET', '/api/preview?chat=c1');
  assert.equal(s.state, 'failed');
  assert.equal(s.reason, 'It stopped: exit code 3.');
  assert.deepEqual(s.tail, ['about to fail', 'made-up trouble']);
  await f.close();
});

test('a chat it does not know is a 404, and a path is never taken from the page', async () => {
  const f = mk();
  await assert.rejects(() => call(f, 'GET', '/api/preview?chat=nope'), (e) => e.status === 404);
  await assert.rejects(() => call(f, 'GET', '/api/preview?chat=../x'), (e) => e.status === 400);
});

test('the Check: not running says so and keeps nothing; running is looked at, kept, summed up in words and served', async () => {
  const seen = [];
  const look = async (address, o) => {
    seen.push(address);
    fs.mkdirSync(o.dir, { recursive: true });
    fs.writeFileSync(path.join(o.dir, 'phone-light.webp'), 'RIFFxxxxWEBPmade-up');
    return { reached: true, status: 200, problems: [{ kind: 'error', text: 'Page error: boom (a.js:1).' }], sizes: ['phone'], pictures: [{ size: 'phone', theme: 'light', file: 'phone-light.webp', width: 390, height: 844 }], darkFound: false, browser: true, partial: false, seconds: 1 };
  };
  const f = mk({ look });
  const none = await call(f, 'POST', '/api/preview/check', { chat: 'c1' });
  assert.equal(none.headline, 'Could not check: the preview is not running.');
  assert.deepEqual(seen, []);
  assert.equal(await call(f, 'GET', '/api/preview/check?chat=c1'), null);
  await call(f, 'POST', '/api/preview/start', { chat: 'c1', command: ['node', 'site.mjs'] });
  await until(async () => (await call(f, 'GET', '/api/preview?chat=c1')).state === 'running');
  const r = await call(f, 'POST', '/api/preview/check', { chat: 'c1' });
  assert.match(seen[0], /^http:\/\/127\.0\.0\.1:\d+\/$/, 'it looks at 127.0.0.1 directly');
  assert.equal(r.headline, '1 problem found.');
  assert.deepEqual(r.lines, ['Page error: boom (a.js:1).']);
  assert.match(r.fix, /Page error: boom/);
  assert.match(r.tested, /Only looked at: the pictures/);
  assert.equal(r.pictures[0].url, `/api/preview/check/${r.id}/phone-light.webp`);
  assert.equal((await call(f, 'GET', '/api/preview/check?chat=c1')).id, r.id);
  const st = await call(f, 'GET', '/api/preview?chat=c1');
  assert.match(st.check.last, /^Last check: 1 problem · /);
  // The picture is served to the owner's page as WebP, and nothing else is.
  const out = []; const res = { writeHead(c, h) { out.push(c, h); return this; }, end() {}, on() {}, once() {}, emit() {}, write() {} };
  const sink = new (await import('node:stream')).Writable({ write(c, e, cb) { out.push(String(c)); cb(); } });
  Object.assign(sink, { writeHead: res.writeHead });
  assert.equal(await f.handle({ method: 'GET', url: r.pictures[0].url, headers: {} }, sink), true);
  await new Promise((rs) => setTimeout(rs, 100));
  assert.equal(out[0], 200);
  assert.equal(out[1]['content-type'], 'image/webp');
  const bad = [];
  await f.handle({ method: 'GET', url: `/api/preview/check/${r.id}/..%2Fresult.json`, headers: {} }, { writeHead: (c) => { bad.push(c); return { end() {} }; } });
  assert.deepEqual(bad, []);
  await f.close();
});

test('only the last ten Checks of a project are kept', async () => {
  const look = async (a, o) => ({ reached: true, status: 200, problems: [], sizes: [], pictures: [], darkFound: false, browser: true, partial: false, seconds: 0 });
  let t = 1000;
  const f = mk({ look, now: () => (t += 1000) });
  await call(f, 'POST', '/api/preview/start', { chat: 'c1', command: ['node', 'site.mjs'] });
  await until(async () => (await call(f, 'GET', '/api/preview?chat=c1')).state === 'running');
  for (let i = 0; i < 12; i++) await call(f, 'POST', '/api/preview/check', { chat: 'c1' });
  const key = (await call(f, 'GET', '/api/preview/check?chat=c1')).key;
  assert.equal(fs.readdirSync(path.join(box.state, 'checks', key)).length, 10);
  await f.close();
});

test('two Checks at once run one after the other', async () => {
  let active = 0; let worst = 0;
  const look = async () => { active++; worst = Math.max(worst, active); await new Promise((r) => setTimeout(r, 150)); active--; return { reached: true, problems: [], sizes: [], pictures: [], browser: true }; };
  const f = mk({ look });
  await call(f, 'POST', '/api/preview/start', { chat: 'c1', command: ['node', 'site.mjs'] });
  await until(async () => (await call(f, 'GET', '/api/preview?chat=c1')).state === 'running');
  const a = call(f, 'POST', '/api/preview/check', { chat: 'c1' });
  const b = call(f, 'POST', '/api/preview/check', { chat: 'c1' });
  await new Promise((r) => setTimeout(r, 30));
  assert.equal((await call(f, 'GET', '/api/preview?chat=c1')).checking, 2);
  await Promise.all([a, b]);
  assert.equal(worst, 1);
  await f.close();
});

// ---- the address follows how he opened Hoprig (src/preview/address.mjs) ----
const fakeAddresses = () => {
  const calls = { kick: [], act: [] };
  return {
    calls,
    kick: (w) => calls.kick.push(w),
    view: (w) => (/^localhost/.test(w.host) ? { kind: 'computer', address: 'http://127.0.0.1:8830/', open: '/preview/go/p1-l', need: null, note: null, making: false } : { kind: 'domain', address: null, open: null, need: { kind: 'setup-domain', words: 'Previews on example.com are not set up yet.', press: 'Set up previews on example.com' }, note: null, making: false }),
    act: async (w) => { calls.act.push(w); return w.action === 'random' ? { ok: false, error: 'No tunnel.' } : { ok: true }; },
  };
};

test('with addresses, the state carries the address, how to open it and what is missing', async () => {
  const ad = fakeAddresses();
  const f = mk({ addresses: ad });
  await call(f, 'POST', '/api/preview/start', { chat: 'c1', command: ['node', 'site.mjs'] });
  const here = await call(f, 'GET', '/api/preview?chat=c1', null, 'localhost:7433');
  assert.equal(here.kind, 'computer');
  assert.equal(here.address, 'http://127.0.0.1:8830/');
  assert.equal(here.open, '/preview/go/p1-l');
  const far = await call(f, 'GET', '/api/preview?chat=c1', null, 'hop.example.com');
  assert.equal(far.kind, 'domain');
  assert.equal(far.address, null);
  assert.equal(far.need.press, 'Set up previews on example.com');
  assert.equal(ad.calls.kick.at(-1).host, 'hop.example.com');
  assert.equal(ad.calls.kick.at(-1).project, 'shop');
});

test('the address route runs one press for the chat\'s project, from the host the page is on', async () => {
  const ad = fakeAddresses();
  const f = mk({ addresses: ad });
  await call(f, 'POST', '/api/preview/start', { chat: 'c1', command: ['node', 'site.mjs'] });
  const r = await call(f, 'POST', '/api/preview/address', { chat: 'c1', action: 'setup-domain' }, 'hop.example.com');
  assert.equal(r.done, true);
  assert.equal(ad.calls.act[0].action, 'setup-domain');
  assert.equal(ad.calls.act[0].host, 'hop.example.com');
  assert.equal(ad.calls.act[0].dir, fs.realpathSync(project));
  const bad = await call(f, 'POST', '/api/preview/address', { chat: 'c1', action: 'random' }, 'x.trycloudflare.com');
  assert.equal(bad.done, false);
  assert.equal(bad.why, 'No tunnel.');
  await assert.rejects(() => call(f, 'POST', '/api/preview/address', { chat: 'c1', action: 'rm -rf' }), (e) => e.status === 400);
  await assert.rejects(() => call(mk({ addresses: ad }, 'self'), 'POST', '/api/preview/address', { chat: 'c1', action: 'random' }), (e) => e.status === 403);
});

test('the address route refuses when the preview is not running', async () => {
  const f = mk({ addresses: fakeAddresses() });
  await assert.rejects(() => call(f, 'POST', '/api/preview/address', { chat: 'c1', action: 'random' }), (e) => e.status === 409);
});

test('the state says whether the pane beside the chat can show the running site, read once from its first page', async () => {
  const asked = [];
  let headers = { 'content-security-policy': "frame-ancestors 'none'" };
  const f = mk({ addresses: fakeAddresses(), pageOrigin: (r) => `http://${r.headers.host}`, frameHeaders: async (port) => (asked.push(port), headers) });
  const before = await call(f, 'GET', '/api/preview?chat=c1', null, 'localhost:7433');
  assert.equal(before.frame, null, 'nothing runs: nothing is asked');
  assert.deepEqual(asked, []);
  await call(f, 'POST', '/api/preview/start', { chat: 'c1', command: ['node', 'site.mjs'] });
  const here = await call(f, 'GET', '/api/preview?chat=c1', null, 'localhost:7433');
  assert.equal(here.frame, 'refused', 'the app\'s own frame-ancestors counts, also on the local way through the proxy');
  assert.deepEqual(asked, [5100]);
  headers = {};
  assert.equal((await call(f, 'GET', '/api/preview?chat=c1', null, 'localhost:7433')).frame, 'refused', 'kept a while: the pane asks every few seconds');
  assert.deepEqual(asked, [5100]);
  const far = await call(f, 'GET', '/api/preview?chat=c1', null, 'hop.example.com');
  assert.equal(far.frame, null, 'no address to open yet: nothing to frame');
  // Nothing answering is unknown, not refused: the pane tries the frame.
  const g = mk({ addresses: fakeAddresses(), frameHeaders: async () => null });
  await call(g, 'POST', '/api/preview/start', { chat: 'c1', command: ['node', 'site.mjs'] });
  assert.equal((await call(g, 'GET', '/api/preview?chat=c1', null, 'localhost:7433')).frame, null);
  const h = mk({ addresses: fakeAddresses(), frameHeaders: async () => ({}) });
  await call(h, 'POST', '/api/preview/start', { chat: 'c1', command: ['node', 'site.mjs'] });
  assert.equal((await call(h, 'GET', '/api/preview?chat=c1', null, 'localhost:7433')).frame, 'allowed');
});

test('the proxy knows a preview from the PRESS: the address part is told the port while it still starts', async () => {
  const ad = fakeAddresses();
  const starting = { state: () => ({ id: 'p1', state: 'starting', port: 5100, command: ['flutter', 'run'], guess: null, needCommand: false, reason: null, tail: [] }), portOf: () => null, async start() {}, async stop() {} };
  const f = mk({ addresses: ad, previews: starting });
  await call(f, 'GET', '/api/preview?chat=c1', null, 'localhost:7433');
  assert.equal(ad.calls.kick.at(-1).s.state, 'starting');
  assert.equal(ad.calls.kick.at(-1).s.port, 5100, 'not the running-only port: the entry (and its waiting page) is made at once');
});

test('the Check goes in through the proxy\'s local address with a ticket of its own; the dev server\'s port only for the first knock', async () => {
  const ad = { ...fakeAddresses(), checkAddress: async (w) => ({ address: `http://${/^localhost/.test(w.host) ? '127.0.0.1' : 'localhost'}:8830/`, enter: 'http://127.0.0.1:8830/__hoprig/enter?t=one', asked: w }) };
  const seen = [];
  const look = async (address, o) => (seen.push({ address, o }), { reached: true, problems: [], sizes: ['phone'], pictures: [] });
  const f = mk({ addresses: ad, look });
  await call(f, 'POST', '/api/preview/start', { chat: 'c1', command: ['node', 'site.mjs'] });
  await call(f, 'POST', '/api/preview/check', { chat: 'c1' }, 'localhost:7433');
  assert.equal(seen[0].address, 'http://127.0.0.1:8830/');
  assert.equal(seen[0].o.enter, 'http://127.0.0.1:8830/__hoprig/enter?t=one');
  assert.equal(seen[0].o.probe, 'http://localhost:5100/', 'its first knock asks the dev server under the Host the proxy gives it');
  await f.close();
});

test('the Check also says the project rows of hoprig check: site faults over the preview are problems, a tool waiting for his yes a note', async () => {
  const http = await import('node:http');
  const page = '<html><head><title>Plants</title></head><body><h1>a</h1></body></html>';
  const server = http.createServer((q, s) => (q.url === '/' ? s.writeHead(200, { 'content-type': 'text/html' }).end(page) : s.writeHead(404).end()));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  const site = path.join(box.root, 'site-shop');
  fs.mkdirSync(site, { recursive: true });
  fs.writeFileSync(path.join(site, 'package.json'), JSON.stringify({ scripts: { lint: 'eslint .' } }));
  try {
    const f = checkFeature(ctxOf(), {
      chat: { recordOf: () => ({ cwd: site }) },
      previews: { state: () => ({ state: 'running', port, tail: [] }), start: async () => {}, stop: async () => {}, portOf: () => port },
      dir: () => path.join(box.state, 'checks-rows'),
      look: async () => ({ reached: true, status: 200, problems: [], sizes: ['phone'], pictures: [], darkFound: false, browser: true, partial: false, seconds: 0 }),
      box: () => ({ check: () => ({ ok: true }), run: () => assert.fail('nothing runs before his yes') }),
      rows: { site: { choice: () => 'yes' }, tools: { allowed: () => false } },
    });
    const r = await call(f, 'POST', '/api/preview/check', { chat: 'c1' });
    assert.ok(r.lines.includes('site: /: no description'), r.lines.join('\n'));
    assert.ok(r.lines.includes('site: robots.txt not found'));
    assert.equal(r.count, r.lines.length);
    // PREVIEW-1: the project's own rows are apart from the site's notes (the card folds them after the pictures)
    assert.ok(r.more.includes('lint and types: not checked: found npm run lint (package.json script "lint"); it runs in the box after your yes: hoprig check --confirm'), r.more.join('\n'));
    assert.ok(r.notes.every((n) => !/not checked/.test(n)), r.notes.join('\n'));
    assert.match(r.fix, /site: \/: no canonical address/);
    const kept = await call(f, 'GET', '/api/preview/check?chat=c1');
    assert.deepEqual(kept.notes, r.notes, 'the kept Check says the same');
    assert.deepEqual(kept.more, r.more);
  } finally {
    server.close();
  }
});
