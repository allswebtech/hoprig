// The device routes of the Preview sheet (src/check/feature.mjs): a mobile app's rows from a made-up probe, a website
// gets none, the probe is read at most once a minute, his pick is kept per project and only for a row he can open, the
// measured start of the Web look is shown, and who may ask.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { sandbox } from '../server/helpers.mjs';

const box = sandbox('check-devices');
test.after(() => box.cleanup());
const { checkFeature, opensFor } = await import('../../src/check/feature.mjs');
const { store, previewsFile } = await import('../../src/preview/store.mjs');

const app = path.join(box.root, 'app');
const site = path.join(box.root, 'site');
fs.mkdirSync(app);
fs.mkdirSync(site);
const chat = { recordOf: (id) => (id === 'a' ? { cwd: app } : id === 's' ? { cwd: site } : null) };
const ctxOf = (caller = 'page') => ({ caller: () => caller, authed: () => true, readJson: async (req) => req.body });
// A Linux server with no virtualisation (the design's table), a Flutter app with a web version.
const SERVER = {
  project: { kind: 'flutter', platforms: { android: true, ios: true, web: true }, noWeb: [] },
  computer: { os: 'linux', arch: 'x64', virt: false, memFreeGB: 26, cpus: 16, load: 1, diskFreeGB: 27, hub: false },
  have: { flutter: true, node: true, sdk: true, emulator: false, image: false, gradle: true, xcode: false, iosRuntime: false },
  phones: [],
};
const call = async (f, method, url, body) => {
  const r = f.routes.find(([m, re]) => m === method && re.test(url.split('?')[0]));
  assert.ok(r, `a route for ${method} ${url}`);
  return r[2]({ url, headers: { host: 'localhost:7433' }, body }, []);
};
let clock = 1_000_000;
const mk = (probe, caller) => checkFeature(ctxOf(caller), { chat, now: () => clock, probe, dir: () => path.join(box.state, 'checks') });

test('this version opens a Flutter app\'s Web look, its APK and the Android emulator', () => {
  assert.deepEqual(opensFor('flutter', 'linux'), ['web', 'look', 'phone', 'android']);
  assert.deepEqual(opensFor('expo'), []);
  assert.deepEqual(opensFor('android'), []);
});

test('a website gets { mobile: false }: its sheet stays as it is', async () => {
  const f = mk(async () => ({ project: null }));
  assert.deepEqual(await call(f, 'GET', '/api/preview/devices?chat=s'), { mobile: false });
});

test('a mobile app gets its rows, one Recommended, and why the rest cannot here; the probe is kept a minute', async () => {
  let reads = 0;
  const f = mk(async (dir) => {
    reads++;
    assert.equal(dir, fs.realpathSync(app), 'the chat\'s own folder');
    return SERVER;
  });
  const r = await call(f, 'GET', '/api/preview/devices?chat=a');
  assert.equal(r.mobile, true);
  assert.equal(r.recommended, 'web');
  assert.equal(r.pick, null);
  assert.deepEqual(r.rows.map((x) => [x.id, x.press]), [['web', 'Open'], ['look', 'Open'], ['phone', 'Get']]); // the probed computer is Linux, whatever runs the test
  assert.equal(r.rows[0].line, 'Recommended · not measured here yet · the web version, in a phone frame');
  assert.deepEqual(r.away.map((x) => x.line), ['This computer cannot run it (no hardware virtualisation).', 'Needs a Mac (your Mac can, when it is on).']);
  await call(f, 'GET', '/api/preview/devices?chat=a');
  assert.equal(reads, 1, 'kept');
  clock += 61_000;
  await call(f, 'GET', '/api/preview/devices?chat=a');
  assert.equal(reads, 2, 'read again after a minute');
});

test('his pick is kept per project, only for a row he can open; a measured start is shown as measured', async () => {
  const f = mk(async () => SERVER);
  await assert.rejects(() => call(f, 'POST', '/api/preview/device', { chat: 'a', device: 'iphone' }), (e) => e.status === 409 && e.details.code === 'not-offered', 'not here: not kept');
  await assert.rejects(() => call(f, 'POST', '/api/preview/device', { chat: 'a', device: 'android' }), (e) => e.status === 409);
  await assert.rejects(() => call(f, 'POST', '/api/preview/device', { chat: 'a', device: 'toaster' }), (e) => e.status === 400);
  await assert.rejects(() => call(f, 'POST', '/api/preview/device', { chat: 'a', device: 'web', dir: '/' }), (e) => e.status === 400, 'no path from the browser');
  await assert.rejects(() => call(f, 'POST', '/api/preview/device', { chat: 'zz', device: 'web' }), (e) => e.status === 404);
  const r = await call(f, 'POST', '/api/preview/device', { chat: 'a', device: 'web' });
  assert.equal(r.pick, 'web');
  assert.equal(store.pick(fs.realpathSync(app)), 'web');
  if (process.platform !== 'win32') assert.equal(fs.statSync(previewsFile()).mode & 0o777, 0o600);
  store.measure('web', 42);
  const again = await call(f, 'GET', '/api/preview/devices?chat=a');
  assert.equal(again.rows[0].line, 'Recommended · ready in about 42 s (measured here) · the web version, in a phone frame');
  // The other parts of the file stay.
  store.setCommand('/x', { run: ['npm', 'run', 'dev'], port: 'auto' });
  store.setPick('/y', 'web');
  assert.deepEqual(store.command('/x').run, ['npm', 'run', 'dev']);
  assert.equal(store.pick(fs.realpathSync(app)), 'web');
  assert.equal(store.measured().web.readyS, 42);
});

test('the iPhone look: his press writes its one entry file into the app, then it is his pick; nothing before', async () => {
  const f = mk(async () => SERVER);
  const look = path.join(app, '.dart_tool', 'hoprig', 'iphone_look.dart');
  await call(f, 'GET', '/api/preview/devices?chat=a');
  assert.equal(fs.existsSync(look), false, 'reading the rows writes nothing');
  // No pubspec yet: it says why and keeps nothing.
  await assert.rejects(() => call(f, 'POST', '/api/preview/device', { chat: 'a', device: 'look' }), (e) => e.status === 409 && e.details.code === 'look-file');
  assert.notEqual(store.pick(fs.realpathSync(app)), 'look');
  fs.writeFileSync(path.join(app, 'pubspec.yaml'), 'name: shop_app\nflutter:\n');
  fs.mkdirSync(path.join(app, 'lib'), { recursive: true });
  fs.writeFileSync(path.join(app, 'lib', 'main.dart'), 'void main() {}\n');
  const r = await call(f, 'POST', '/api/preview/device', { chat: 'a', device: 'look' });
  assert.equal(r.pick, 'look');
  assert.match(fs.readFileSync(look, 'utf8'), /debugDefaultTargetPlatformOverride = TargetPlatform\.iOS;/);
  await call(f, 'POST', '/api/preview/device', { chat: 'a', device: 'web' });
  fs.rmSync(path.join(app, '.dart_tool'), { recursive: true });
  for (const n of ['pubspec.yaml', 'lib']) fs.rmSync(path.join(app, n), { recursive: true });
});

test('the device routes are the owner\'s page only', async () => {
  for (const who of ['self', 'computer']) {
    const f = mk(async () => SERVER, who);
    await assert.rejects(() => call(f, 'GET', '/api/preview/devices?chat=a'), (e) => e.status === 403);
    await assert.rejects(() => call(f, 'POST', '/api/preview/device', { chat: 'a', device: 'web' }), (e) => e.status === 403);
  }
});
