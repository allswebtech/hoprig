// A preview that runs on another computer, opened from the main computer's page (src/preview/hubopen.mjs): the relayed
// state carries THIS dashboard's address and Open link, Open signs the owner in through this dashboard's own private proxy,
// and the proxy reaches the program through an SSH forward (the stand-in ssh: a real TCP forward). For each way the page
// is opened: this computer itself, his own domain, a temporary address. A stranger gets the private page.
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import test from 'node:test';
import { sandbox } from '../server/helpers.mjs';
import { fakeRemote } from '../machines/harness.mjs';
import { traps } from '../machines/traps.mjs';
import { sealedPath } from '../seal.mjs';

const skip = process.platform === 'win32' && 'POSIX scripts';
const box = sandbox('preview-hubopen');
const { saveConfig } = await import('../../src/config.mjs');
const { hashPassword } = await import('../../src/server/auth.mjs');
const { createServer } = await import('../../src/server/server.mjs');
const { createToken } = await import('../../src/machines/tokens.mjs');
const { putMachine } = await import('../../src/machines/store.mjs');

const APP = 'APP-PAGE-made-up';
const seen = [];
const dev = http.createServer((req, res) => {
  seen.push({ host: req.headers.host, cookie: req.headers.cookie || '' });
  res.end(APP);
});
await new Promise((r) => dev.listen(0, '127.0.0.1', r));
const devPort = dev.address().port;

// The other computer's dashboard as the hub's relay reaches it: its preview routes answer that computer's own view.
const ID = 'abcdef012345';
let running = true;
const theirs = () => (running
  ? { id: ID, project: 'shop', state: 'running', port: devPort, kind: 'computer', address: 'http://localhost:46003/', open: `/preview/go/${ID}-l`, need: null }
  : { id: null, at: ID, project: 'shop', state: 'none', port: null, kind: 'computer', address: null, open: null, need: null }); // as the real view after Stop: no id, its folder's `at`
const other = http.createServer((req, res) => {
  const p = new URL(req.url, 'http://x').pathname;
  req.resume();
  if (p === '/api/preview/stop') running = false;
  res.writeHead(200, { 'Content-Type': 'application/json' });
  // The All previews list of that computer: a private row has no address there (its own page makes it per chat).
  if (p === '/api/previews') return res.end(JSON.stringify({ list: [{ id: ID, at: ID, name: 'shop', project: 'shop', state: running ? 'running' : 'none', port: running ? devPort : null, address: null, public: false, chat: 'c1' }] }));
  res.end(JSON.stringify(p.startsWith('/api/preview') ? theirs() : { ok: true }));
});
await new Promise((r) => other.listen(0, '127.0.0.1', r));

const remote = fakeRemote(path.join(box.root, 'ssh'));
const trap = traps(box.root);
const env = { ...remote.sshEnv, PATH: sealedPath(trap.path(remote.bin)) };
const tunnelStops = [];
const fixed = {
  hostname: () => 'hop.example.com',
  mode: () => 'local',
  on: () => true,
  hostFor: (project, computer) => `${project}-${computer}-preview.example.com`,
  name: async ({ project, computer }) => ({ ok: true, hostname: `${project}-${computer}-preview.example.com` }),
  setup: async () => ({ ok: true }),
  check: async () => ({ ok: true }),
  restart: () => {},
};
const tunnels = { available: () => true, install: async () => ({ ok: true }), start: async () => ({ ok: true, url: 'https://made-up-words.trycloudflare.com', stop: async () => tunnelStops.push(1) }) };

saveConfig({ server: { passwordHash: await hashPassword('right-password') } });
const app = createServer({ backend: { list: async () => [], capture: async () => '' }, watch: false, addons: { addons: [] }, previewProxy: { port: 0 }, previewAddress: { fixed, tunnels, computer: 'hub' }, machines: { claudeVersion: async () => null, hub: { probeTimeoutMs: 4000, tunnelWaitMs: 8000, ssh: { env } } } });
const { port } = await app.listen(0, '127.0.0.1');
const { token } = createToken('hub');
putMachine({ name: 'box2', label: 'Box 2', via: 'ssh', target: 'alex@box2', remoteHost: '127.0.0.1', remotePort: other.address().port, token, tokenId: null, added: 1 });
const proxyFeature = app.features.find((f) => f.name === 'preview-proxy');
test.after(async () => {
  await app.close();
  await new Promise((r) => other.close(r));
  await new Promise((r) => dev.close(r));
  box.cleanup();
});

/** One request to `p` on 127.0.0.1:`at` as a browser sends it, with the Host it names. → { status, location, text, json, cookies } */
const ask = (at, p, { host, cookie, body, origin } = {}) => new Promise((resolve, reject) => {
  const data = body === undefined ? null : JSON.stringify(body);
  const headers = { Host: host, Accept: 'text/html', 'Sec-Fetch-Site': 'none', 'Sec-Fetch-Mode': 'navigate', ...(cookie ? { Cookie: cookie } : {}), ...(origin ? { Origin: origin } : {}), ...(data ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) } : {}) };
  const req = http.request({ host: '127.0.0.1', port: at, path: p, method: data ? 'POST' : 'GET', headers }, (res) => {
    let text = '';
    res.on('data', (c) => (text += c));
    res.on('end', () => {
      let json = null;
      try {
        json = JSON.parse(text);
      } catch { /* a page */ }
      resolve({ status: res.statusCode, location: res.headers.location, text, json, cookies: [res.headers['set-cookie'] || []].flat().map((c) => c.split(';')[0]) });
    });
  });
  req.on('error', reject);
  req.end(data);
});
const login = async (host) => {
  const r = await ask(port, '/api/login', { host, origin: `http://${host}`, body: { password: 'right-password' } });
  assert.equal(r.status, 200, r.text);
  return r.cookies.find((c) => c.startsWith('sid='));
};
/** The relayed state until it carries an Open link (the proxy entry is made right after the first read). */
const stateUntilOpen = async (host, sid) => {
  for (let i = 0; i < 100; i++) {
    const r = await ask(port, '/m/box2/api/preview?chat=c1', { host, cookie: sid });
    assert.equal(r.status, 200, r.text);
    if (r.json.open) return r.json;
    await new Promise((res) => setTimeout(res, 100));
  }
  throw new Error('no Open link came');
};
/** Open as he presses it: the dashboard's link, its ticket, the proxy's cookie, then the front page. */
const openIt = async (link, host, sid, at) => {
  const go = await ask(port, link, { host, cookie: sid });
  assert.equal(go.status, 302, `Open signs in on this dashboard (${go.status} ${go.text.slice(0, 80)})`);
  const u = new URL(go.location);
  const enter = await ask(at(u), `${u.pathname}${u.search}`, { host: u.host });
  assert.equal(enter.status, 302);
  const cookie = enter.cookies.join('; ');
  const front = await ask(at(u), '/', { host: u.host, cookie });
  return { u, front, cookie };
};

test('the page on this computer itself: Open of another computer\'s preview shows its app, signed in; a stranger gets the private page', { skip }, async () => {
  running = true;
  const host = `127.0.0.1:${port}`;
  const sid = await login(host);
  const st = await stateUntilOpen(host, sid);
  assert.equal(st.kind, 'computer');
  assert.match(st.open, /^\/preview\/go\/box2-abcdef012345-l$/, 'Open is this dashboard\'s own link, not the other computer\'s');
  assert.match(st.address, /^http:\/\/localhost:\d+\/$/, 'the other loopback name than the page is on, at this proxy\'s port');
  assert.notEqual(new URL(st.address).port, String(devPort), 'the program\'s own port is given to nobody');
  const { u, front } = await openIt(st.open, host, sid, (x) => Number(x.port));
  assert.equal(u.hostname, 'localhost');
  assert.equal(front.status, 200);
  assert.equal(front.text, APP, 'the app\'s page arrives');
  assert.equal(seen.at(-1).host, `localhost:${devPort}`, 'the program sees its own port, not the forward\'s');
  assert.doesNotMatch(seen.at(-1).cookie, /sid=|hoprig_/, 'no cookie of Hoprig goes to the program');
  const stranger = await ask(Number(u.port), '/', { host: u.host });
  assert.equal(stranger.status, 401);
  assert.match(stranger.text, /This preview is private/);
  const noSignIn = await ask(port, st.open, { host });
  assert.equal(noSignIn.status, 302);
  assert.match(noSignIn.location, /^\/login\?back=/, 'Open without the sign-in goes to the sign-in page');
});

test('All previews of another computer: its row gets this dashboard\'s address and Open, which shows the app', { skip }, async () => {
  running = true;
  const host = `127.0.0.1:${port}`;
  const sid = await login(host);
  await stateUntilOpen(host, sid);
  const r = await ask(port, '/m/box2/api/previews', { host, cookie: sid });
  assert.equal(r.status, 200, r.text);
  const row = r.json.list[0];
  assert.equal(row.open, '/preview/go/box2-abcdef012345-l');
  assert.match(row.address, /^http:\/\/localhost:\d+\/$/);
  const { front } = await openIt(row.open, host, sid, (x) => Number(x.port));
  assert.equal(front.text, APP);
});

test('his own domain: the name of that computer\'s project on his domain, through this dashboard\'s proxy', { skip }, async () => {
  running = true;
  const host = 'hop.example.com';
  const sid = await login(host);
  const st = await stateUntilOpen(host, sid);
  assert.equal(st.kind, 'domain');
  assert.equal(st.address, 'https://shop-box2-preview.example.com/');
  const { front } = await openIt(st.open, host, sid, () => proxyFeature.port());
  assert.equal(front.text, APP);
  const stranger = await ask(proxyFeature.port(), '/', { host: 'shop-box2-preview.example.com' });
  assert.equal(stranger.status, 401);
});

test('a temporary link: one press gets a temporary address on this dashboard; Stop there ends this dashboard\'s address too', { skip }, async () => {
  running = true;
  const host = 'pc-words.trycloudflare.com';
  const sid = await login(host);
  const before = await ask(port, '/m/box2/api/preview?chat=c1', { host, cookie: sid });
  assert.equal(before.json.kind, 'random');
  assert.equal(before.json.open, null);
  assert.equal(before.json.need.press, 'Get a temporary address');
  const pressed = await ask(port, '/m/box2/api/preview/address', { host, cookie: sid, origin: `https://${host}`, body: { chat: 'c1', action: 'random' } });
  assert.equal(pressed.status, 200, pressed.text);
  assert.equal(pressed.json.done, true);
  assert.equal(pressed.json.address, 'https://made-up-words.trycloudflare.com/');
  const { front } = await openIt(pressed.json.open, host, sid, () => proxyFeature.port());
  assert.equal(front.text, APP);
  const stopped = await ask(port, '/m/box2/api/preview/stop', { host, cookie: sid, origin: `https://${host}`, body: { chat: 'c1' } });
  assert.equal(stopped.status, 200, stopped.text);
  assert.equal(stopped.json.state, 'none');
  assert.ok(tunnelStops.length >= 1, 'the temporary address ended with the preview');
  const after = await ask(port, pressed.json.open, { host, cookie: sid });
  assert.equal(after.status, 404, 'its Open link says it is not running');
});

test('a computer not reached by SSH: no dead link, one plain line and no press', async () => {
  const { hubOpen, NOT_SSH } = await import('../../src/preview/hubopen.mjs');
  const h = hubOpen({ proxy: {}, fixed, tunnels });
  const v = await h.view({ computer: 'far', ssh: false, host: 'localhost:1', st: theirsRunning() });
  assert.equal(v.open, null);
  assert.equal(v.address, null);
  assert.equal(v.need.words, NOT_SSH);
  assert.equal(v.need.press, null);
});
test('a preview back on another port (a restart): the main computer keeps the program its new own port', async () => {
  const { hubOpen } = await import('../../src/preview/hubopen.mjs');
  const opened = [];
  const stub = { open: async (e) => { opened.push(e); return { listen: 40000 + opened.length }; }, ready: async () => 7999, proxy: { stop() {}, remove() {}, ticket: () => 't', has: () => true } };
  let h;
  const fwd = new Map();
  let next = 41000;
  // As the real forwards: a new port closes the old forward first (its close tells the hub), then listens (real I/O).
  const forward = async (sid, port) => {
    const was = fwd.get(sid);
    if (was && was.port !== port) {
      fwd.delete(sid);
      h.dropped(sid);
      await new Promise((r) => setTimeout(r, 0));
    }
    if (!fwd.has(sid)) fwd.set(sid, { port, at: next++ });
    return fwd.get(sid).at;
  };
  h = hubOpen({ proxy: stub, fixed, tunnels });
  const o = { computer: 'box', ssh: true, host: 'localhost:7433', forward, unforward: (sid) => fwd.delete(sid) };
  const st = (port) => ({ id: ID, project: 'shop', state: 'running', port });
  const entryFor = async (port) => {
    for (let i = 0; i < 100; i++) {
      const e = opened.findLast((x) => x.of === `box-${ID}` && x.port === fwd.get(`box-${ID}`)?.at);
      if (e && fwd.get(`box-${ID}`)?.port === port) return e;
      await new Promise((r) => setTimeout(r, 20));
    }
    return null;
  };
  await h.view({ ...o, st: st(5001) });
  assert.equal((await entryFor(5001))?.appPort, 5001);
  await h.view({ ...o, st: st(5002) });
  const e = await entryFor(5002);
  assert.ok(e, 'an entry for the new forward');
  assert.equal(e.appPort, 5002, 'the program sees its own new port, not the forward\'s');
  await h.close();
});
test('the first read that sees the preview running already carries Open (its entry is waited for, bounded)', async () => {
  const { hubOpen } = await import('../../src/preview/hubopen.mjs');
  // The proxy's local listener takes a moment to come up, as a real one does.
  const stub = { open: (e) => new Promise((r) => setTimeout(() => r({ listen: 40100 }), 50)), ready: async () => 7999, proxy: { stop() {}, remove() {}, ticket: () => 't', has: () => true } };
  const h = hubOpen({ proxy: stub, fixed, tunnels });
  const o = { computer: 'box', ssh: true, host: 'localhost:7433', forward: async () => 41500, unforward: () => {} };
  const v = await h.view({ ...o, st: { id: ID, project: 'shop', state: 'running', port: 5001 } });
  assert.equal(v.open, `/preview/go/box-${ID}-l`, 'Open in the first running answer, not only in the next read');
  assert.equal(v.making, false);
  await h.close();
});
test('an entry that does not come in time: the read still answers within the bound, Open on a later read', async () => {
  const { hubOpen, ENTRY_WAIT_MS } = await import('../../src/preview/hubopen.mjs');
  let release;
  const stub = { open: () => new Promise((r) => { release = () => r({ listen: 40200 }); }), ready: async () => 7999, proxy: { stop() {}, remove() {}, ticket: () => 't', has: () => true } };
  const h = hubOpen({ proxy: stub, fixed, tunnels });
  const o = { computer: 'box', ssh: true, host: 'localhost:7433', forward: async () => 41600, unforward: () => {} };
  const st = { id: ID, project: 'shop', state: 'running', port: 5002 };
  const t0 = Date.now();
  const v = await h.view({ ...o, st });
  assert.ok(Date.now() - t0 < ENTRY_WAIT_MS + 1000, 'bounded');
  assert.equal(v.open, null);
  assert.equal(v.making, true, 'the page keeps reading quickly');
  release();
  await h.idle();
  assert.equal((await h.view({ ...o, st })).open, `/preview/go/box-${ID}-l`);
  await h.close();
});
function theirsRunning() {
  return { id: ID, project: 'shop', state: 'running', port: devPort, open: `/preview/go/${ID}-l`, address: 'http://localhost:46003/' };
}
