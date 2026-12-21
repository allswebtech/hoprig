// The iPhone simulator's routes of the Preview sheet (src/check/feature.mjs): on a Mac only; Open only where the device
// list offers it (Xcode and an iOS runtime there), or where this project's simulator runs already (it joins); the pick
// kept; Reload, Restart and Stop reach the app's job; the screen's id is the preview's with -ios; its picture; no path
// from the browser. The simulator and the app's job are the test's own.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { sandbox } from '../server/helpers.mjs';

const box = sandbox('check-iphone');
test.after(() => box.cleanup());
const { checkFeature } = await import('../../src/check/feature.mjs');
const { store } = await import('../../src/preview/store.mjs');
const { idOf } = await import('../../src/preview/runner.mjs');

const app = path.join(box.root, 'app');
fs.mkdirSync(app);
const chat = { recordOf: (id) => (id === 'a' ? { cwd: app } : null) };
const ctxOf = () => ({ caller: () => 'page', authed: () => true, readJson: async (req) => req.body });
const MAC = (have = {}) => ({
  project: { kind: 'flutter', platforms: { android: true, ios: true, web: true }, noWeb: [] },
  computer: { os: 'darwin', arch: 'arm64', virt: true, kvm: null, memFreeGB: 12, cpus: 10, load: 1, diskFreeGB: 100, hub: false },
  have: { flutter: true, node: true, sdk: false, emulator: false, image: false, adb: false, sdkmanager: false, avd: null, gradle: false, xcode: true, iosRuntime: true, ...have },
  phones: [],
});
const call = async (f, method, url, body) => {
  const r = f.routes.find(([m, re]) => m === method && re.test(url.split('?')[0]));
  assert.ok(r, `a route for ${method} ${url}`);
  return r[2]({ url, headers: { host: 'localhost:7433' }, body }, []);
};
const fakeSim = (state = 'off') => {
  const log = [];
  return {
    log,
    sim: {
      simulator: { status: () => ({ state }), shot: async (id) => { log.push(['shot', id]); return Buffer.from('png'); } },
      app: {
        open: async (dir, o) => { log.push(['open', dir, o]); },
        view: (dir) => ({ state: 'none', dir }),
        reload: async (dir, how) => { log.push(['reload', how]); return { reloaded: 'done' }; },
        stop: async (dir) => { log.push(['stop', dir]); },
      },
    },
  };
};
const screens = [];
const mk = (probe, sim) => checkFeature(ctxOf(), { chat, probe, sim, screen: (id) => { screens.push(id); return id.endsWith('-ios') ? { state: 'ready', width: 402, height: 874, since: 1, error: null } : null; }, dir: () => path.join(box.state, 'checks') });

test('Open on a Mac: offered with Xcode and a runtime; the pick kept; the screen\'s id ends in -ios', async () => {
  const x = fakeSim();
  const f = mk(async () => MAC(), x.sim);
  const r = await call(f, 'POST', '/api/preview/iphone/open', { chat: 'a' });
  const dir = fs.realpathSync(app);
  assert.deepEqual(x.log, [['open', dir, { chat: 'a' }]]);
  assert.equal(store.pick(dir), 'iphone');
  assert.deepEqual(r.screen, { state: 'ready', width: 402, height: 874, since: 1, error: null, id: `${idOf(dir)}-ios` });
  // Not offered: no runtime yet, or no Xcode, or not a Mac.
  for (const facts of [MAC({ iosRuntime: false }), MAC({ xcode: false }), { ...MAC(), computer: { ...MAC().computer, os: 'linux' } }]) {
    await assert.rejects(() => call(mk(async () => facts, fakeSim().sim), 'POST', '/api/preview/iphone/open', { chat: 'a' }), (e) => e.status === 409 && e.details.code === 'not-offered');
  }
  // Its own simulator runs already: Open joins it, whatever the list says now.
  const busy = fakeSim('ready');
  await call(mk(async () => MAC({ iosRuntime: false }), busy.sim), 'POST', '/api/preview/iphone/open', { chat: 'a' });
  assert.equal(busy.log[0][0], 'open');
  await assert.rejects(() => call(f, 'POST', '/api/preview/iphone/open', { chat: 'a', dir: '/' }), (e) => e.status === 400, 'no path from the browser');
});

test('Reload, Restart, Stop and the picture reach the simulator\'s app; without a Mac the routes say so', async () => {
  const x = fakeSim('ready');
  const f = mk(async () => MAC(), x.sim);
  assert.equal((await call(f, 'POST', '/api/preview/iphone/reload', { chat: 'a', how: 'restart' })).reloaded, 'done');
  await call(f, 'POST', '/api/preview/iphone/stop', { chat: 'a' });
  assert.deepEqual(x.log.map((l) => l[0]), ['reload', 'stop']);
  const v = await call(f, 'GET', '/api/preview/iphone?chat=a');
  assert.equal(v.app.state, 'none');
  // The picture: answered by handle() as PNG bytes.
  let head = null;
  let sent = null;
  const res = { writeHead: (code, h) => { head = { code, h }; return res; }, end: (b) => { sent = b; } };
  assert.equal(await f.handle({ method: 'GET', url: '/api/preview/iphone/shot?chat=a', headers: { host: 'localhost:7433' } }, res), true);
  assert.equal(head.code, 200);
  assert.equal(head.h['content-type'], 'image/png');
  assert.equal(String(sent), 'png');
  assert.deepEqual(x.log.at(-1), ['shot', idOf(fs.realpathSync(app))]);
  const none = mk(async () => MAC(), null);
  await assert.rejects(() => call(none, 'GET', '/api/preview/iphone?chat=a'), (e) => e.status === 501 && e.details.code === 'not-a-mac');
});
