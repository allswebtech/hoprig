// The Android emulator's routes of the Preview sheet (src/check/feature.mjs): Open only where the device list offers
// it, with the phone the probe found; Set up first reads (nothing installed), then runs on his yes; Remove; Reload,
// Restart and Stop reach the app's job; the screen's picture; the owner's page only; no stray field, no path.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { sandbox } from '../server/helpers.mjs';

const box = sandbox('check-emulator');
test.after(() => box.cleanup());
const { checkFeature } = await import('../../src/check/feature.mjs');
const { store } = await import('../../src/preview/store.mjs');

const app = path.join(box.root, 'app');
fs.mkdirSync(app);
const chat = { recordOf: (id) => (id === 'a' ? { cwd: app } : null) };
const ctxOf = (caller = 'page') => ({ caller: () => caller, authed: () => true, readJson: async (req) => req.body });
// A Linux desktop with virtualisation, memory and processors (the design's offered case).
const DESK = (have = {}) => ({
  project: { kind: 'flutter', platforms: { android: true, ios: true, web: true }, noWeb: [] },
  computer: { os: 'linux', arch: 'x64', virt: true, kvm: 'ok', memFreeGB: 20, cpus: 8, load: 1, diskFreeGB: 100, hub: false },
  have: { flutter: true, node: true, sdk: true, emulator: true, image: true, adb: true, sdkmanager: true, avd: 'Medium_Phone', gradle: true, xcode: false, iosRuntime: false, ...have },
  phones: [],
});
const call = async (f, method, url, body) => {
  const r = f.routes.find(([m, re]) => m === method && re.test(url.split('?')[0]));
  assert.ok(r, `a route for ${method} ${url}`);
  return r[2]({ url, headers: { host: 'localhost:7433' }, body }, []);
};
const fakeEmu = () => {
  const log = [];
  const setup = { state: 'none' };
  return {
    log,
    emu: {
      emulator: { shot: async () => Buffer.from('png') },
      app: {
        open: async (dir, o) => { log.push(['open', dir, o]); },
        view: (dir) => ({ state: 'none', dir }),
        reload: async (dir, how) => { log.push(['reload', how]); return { reloaded: 'done' }; },
        stop: async (dir) => { log.push(['stop', dir]); },
      },
      setup: {
        view: () => ({ ...setup }),
        prepare: async () => { log.push(['prepare']); setup.state = 'asking'; },
        run: async (seen) => { log.push(['run', seen]); setup.state = 'running'; },
        cancel: async () => { log.push(['cancel']); },
        remove: async () => { log.push(['remove']); setup.state = 'none'; },
      },
    },
  };
};
const mk = (probe, { caller = 'page', emu } = {}) => checkFeature(ctxOf(caller), { chat, probe, emu, dir: () => path.join(box.state, 'checks') });

test('Open: only where the emulator row is offered; the phone the probe found; the pick kept', { skip: process.platform === 'win32' && 'the emulator is not opened on Windows' }, async () => {
  const x = fakeEmu();
  const f = mk(async () => DESK(), { emu: x.emu });
  const r = await call(f, 'POST', '/api/preview/emulator/open', { chat: 'a' });
  assert.deepEqual(r.app.state, 'none');
  assert.deepEqual(x.log, [['open', fs.realpathSync(app), { chat: 'a', avd: 'Medium_Phone' }]]);
  assert.equal(store.pick(fs.realpathSync(app)), 'android');
  // not set up: no Open
  const g = mk(async () => DESK({ emulator: false }), { emu: x.emu });
  await assert.rejects(() => call(g, 'POST', '/api/preview/emulator/open', { chat: 'a' }), (e) => e.status === 409 && e.details.code === 'not-offered');
  // no virtualisation: no Open
  const h = mk(async () => ({ ...DESK(), computer: { ...DESK().computer, virt: false, kvm: 'none' } }), { emu: x.emu });
  await assert.rejects(() => call(h, 'POST', '/api/preview/emulator/open', { chat: 'a' }), (e) => e.status === 409);
  await assert.rejects(() => call(f, 'POST', '/api/preview/emulator/open', { chat: 'a', dir: '/' }), (e) => e.status === 400, 'no path from the browser');
  await assert.rejects(() => call(f, 'POST', '/api/preview/emulator/open', { chat: 'zz' }), (e) => e.status === 404);
});

test('Set up: first a read (only where the row offers Set up), then his yes with the hash; Remove', { skip: process.platform === 'win32' && 'the emulator is not opened on Windows' }, async () => {
  const x = fakeEmu();
  const f = mk(async () => DESK({ emulator: false, image: false, avd: null }), { emu: x.emu });
  const r = await call(f, 'POST', '/api/preview/emulator/setup', { chat: 'a' });
  assert.equal(r.setup.state, 'asking');
  assert.deepEqual(x.log, [['prepare']]);
  await call(f, 'POST', '/api/preview/emulator/setup', { chat: 'a', seen: 'abc' });
  assert.deepEqual(x.log.at(-1), ['run', 'abc']);
  await call(f, 'POST', '/api/preview/emulator/setup/stop', { chat: 'a' });
  assert.deepEqual(x.log.at(-1), ['cancel']);
  await call(f, 'POST', '/api/preview/emulator/remove', { chat: 'a' });
  assert.deepEqual(x.log.at(-1), ['remove']);
  // set up already: nothing to set up
  const g = mk(async () => DESK(), { emu: x.emu });
  await assert.rejects(() => call(g, 'POST', '/api/preview/emulator/setup', { chat: 'a' }), (e) => e.status === 409);
  await assert.rejects(() => call(f, 'POST', '/api/preview/emulator/setup', { chat: 'a', seen: 'x', yes: true }), (e) => e.status === 400);
});

test('Reload, Restart and Stop reach the app; the state is read', async () => {
  const x = fakeEmu();
  const f = mk(async () => DESK(), { emu: x.emu });
  const r = await call(f, 'POST', '/api/preview/emulator/reload', { chat: 'a', how: 'restart' });
  assert.equal(r.reloaded, 'done');
  await call(f, 'POST', '/api/preview/emulator/stop', { chat: 'a' });
  assert.deepEqual(x.log, [['reload', 'restart'], ['stop', fs.realpathSync(app)]]);
  const v = await call(f, 'GET', '/api/preview/emulator?chat=a');
  assert.deepEqual(Object.keys(v), ['app', 'setup', 'screen']); // screen: the device's screen for the viewer, or null
});

test('the screen\'s picture is a PNG of the owner\'s page; anyone else gets 403', async () => {
  const x = fakeEmu();
  const answer = async (caller) => {
    const f = mk(async () => DESK(), { caller, emu: x.emu });
    const out = { status: null, headers: null, body: null };
    const res = { writeHead: (s, h) => { out.status = s; out.headers = h || {}; return res; }, end: (b) => { out.body = b; } };
    await f.handle({ method: 'GET', url: '/api/preview/emulator/shot?chat=a', headers: {} }, res);
    return out;
  };
  const ok = await answer('page');
  assert.equal(ok.status, 200);
  assert.equal(ok.headers['content-type'], 'image/png');
  assert.equal(String(ok.body), 'png');
  assert.equal((await answer('self')).status, 403);
});

test('the emulator routes are the owner\'s page only', async () => {
  const x = fakeEmu();
  for (const who of ['self', 'computer']) {
    const f = mk(async () => DESK(), { caller: who, emu: x.emu });
    await assert.rejects(() => call(f, 'GET', '/api/preview/emulator?chat=a'), (e) => e.status === 403);
    for (const u of ['open', 'reload', 'stop', 'setup', 'setup/stop', 'remove']) await assert.rejects(() => call(f, 'POST', `/api/preview/emulator/${u}`, { chat: 'a' }), (e) => e.status === 403, u);
  }
  assert.equal(x.log.length, 0);
});

test('a build without the emulator says so', async () => {
  const f = mk(async () => DESK());
  await assert.rejects(() => call(f, 'GET', '/api/preview/emulator?chat=a'), (e) => e.status === 501);
});

test('Open joins the project own emulator that runs or starts, also when its row is away for the memory it uses itself', { skip: process.platform === 'win32' && 'the emulator is not opened on Windows' }, async () => {
  const x = fakeEmu();
  let state = 'ready';
  x.emu.emulator.status = () => ({ state });
  const low = async () => ({ ...DESK(), computer: { ...DESK().computer, memFreeGB: 2 } }); // the row: away, "Needs 4 GB free"
  const f = mk(low, { emu: x.emu });
  await call(f, 'POST', '/api/preview/emulator/open', { chat: 'a' });
  assert.deepEqual(x.log.at(-1), ['open', fs.realpathSync(app), { chat: 'a', avd: 'Medium_Phone' }]);
  state = 'starting';
  await call(f, 'POST', '/api/preview/emulator/open', { chat: 'a' });
  assert.equal(x.log.length, 2);
  // none of its own runs: the row decides, as before
  for (state of ['off', 'failed']) await assert.rejects(() => call(f, 'POST', '/api/preview/emulator/open', { chat: 'a' }), (e) => e.status === 409 && e.details.code === 'not-offered', state);
  assert.equal(x.log.length, 2);
});
