// The device's Check knows what is in front on the device (E7): the project's app in front goes on as before; the home
// screen, another app or a not-responding dialog in front is said plainly, never "No problems found". The made-up adb
// (test/preview/fakeandroid.mjs) answers each case in the shapes Android prints.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { sandbox } from '../server/helpers.mjs';
import { ACTIVITIES, DRAWN, HOME, WINDOW, endLeft, fakeSdk } from '../preview/fakeandroid.mjs';

const box = sandbox('check-device-front');
test.after(() => endLeft(box));
const { checkFeature } = await import('../../src/check/feature.mjs');
const { readFront } = await import('../../src/preview/devicefront.mjs');

const SKIP = process.platform === 'win32' && 'the made-up programs are Node scripts started by their first line';
const app = path.join(box.root, 'app');
fs.mkdirSync(path.join(app, 'android', 'app'), { recursive: true });
fs.writeFileSync(path.join(app, 'pubspec.yaml'), 'name: counter\n');
fs.writeFileSync(path.join(app, 'android', 'app', 'build.gradle.kts'), 'android {\n    namespace = "com.example.counter"\n    defaultConfig {\n        applicationId = "com.example.counter"\n    }\n}\n');
const sdk = fakeSdk(path.join(box.root, 'android'));
// A project whose package cannot be read from its Android files (no literal applicationId or namespace).
const noPkg = path.join(box.root, 'nopkg');
fs.mkdirSync(path.join(noPkg, 'android', 'app'), { recursive: true });
fs.writeFileSync(path.join(noPkg, 'pubspec.yaml'), 'name: nopkg\n');
fs.writeFileSync(path.join(noPkg, 'android', 'app', 'build.gradle.kts'), 'android {\n    defaultConfig {\n        applicationId = appId\n    }\n}\n');
const chat = { recordOf: (id) => (id === 'a' ? { cwd: app } : id === 'b' ? { cwd: noPkg } : null) };
const ctx = { caller: () => 'page', authed: () => true, readJson: async (req) => req.body };
const emu = {
  emulator: { status: () => ({ state: 'ready', serial: 'emulator-5554', width: 1080, height: 2400 }), shot: async () => DRAWN },
  app: { view: () => ({ state: 'running' }) },
  setup: { view: () => ({ state: 'none' }) },
};
const f = checkFeature(ctx, { chat, emu, dir: () => path.join(box.state, 'checks'), front: (serial) => readFront(serial, { sdk: sdk.sdk, env: sdk.env }) });
const check = async (id = 'a') => f.routes.find(([m, re]) => m === 'POST' && re.test('/api/preview/check'))[2]({ url: '/api/preview/check', headers: { host: 'localhost:7433' }, body: { chat: id } }, []);
const front = (focus, resumed) => {
  sdk.set('window.txt', WINDOW(focus));
  sdk.set('activities.txt', ACTIVITIES(resumed));
  sdk.set('home.txt', HOME);
};
const SEARCH = 'com.google.android.googlequicksearchbox/com.google.android.apps.search.googleapp.SearchActivity';
const LAUNCHER = 'com.google.android.apps.nexuslauncher/.NexusLauncherActivity';

test('E7 the app in front: the Check goes on as before', { skip: SKIP }, async () => {
  front('Window{8c3a1e2 u0 com.example.counter/com.example.counter.MainActivity}', 'com.example.counter/.MainActivity');
  const r = await check();
  assert.equal(r.headline, 'No problems found on the Android emulator.');
  assert.equal(r.reached, true);
  assert.equal(r.pictures.length, 1);
});

test('E7 Google search in front: another app is said with its name, never No problems found', { skip: SKIP }, async () => {
  front(`Window{9d8e7f6 u0 ${SEARCH}}`, SEARCH);
  const r = await check();
  assert.equal(r.headline, 'Could not check: another app is in front on the device (com.google.android.googlequicksearchbox), not this app.');
  assert.equal(r.reached, false, 'the sheet shows it as not checked');
  assert.equal(r.count, 0);
  assert.equal(r.pictures.length, 1, 'the picture is kept: he sees what was in front');
  assert.match(r.last, /^Last check: not checked/);
});

test('E7 the home screen in front: said plainly', { skip: SKIP }, async () => {
  front(`Window{1f2e3d4 u0 ${LAUNCHER.replace('/.', '/com.google.android.apps.nexuslauncher.')}}`, LAUNCHER);
  const r = await check();
  assert.equal(r.headline, 'Could not check: the device shows its home screen, not this app.');
});

test('E7 System UI is not responding over the app: the device shows a not-responding dialog', { skip: SKIP }, async () => {
  front('Window{4f1e2d3 u0 Application Not Responding: com.android.systemui}', 'com.example.counter/.MainActivity');
  const r = await check();
  assert.equal(r.headline, 'Could not check: the device shows a not-responding dialog (com.android.systemui).');
  assert.notEqual(r.headline, 'No problems found on the Android emulator.');
});

test('E7 the device does not say what is in front: the Check goes on and says it could not ask', { skip: SKIP }, async () => {
  for (const n of ['window.txt', 'activities.txt', 'home.txt']) fs.rmSync(path.join(sdk.ctl, n), { force: true });
  const r = await check();
  assert.equal(r.headline, 'No problems found on the Android emulator.');
  assert.ok(r.notes.includes('Could not ask the device which app is in front.'), JSON.stringify(r.notes));
});

test('M4 E7 something else in front: the card says nothing of the app was tested and leaves out Tested on', { skip: SKIP }, async () => {
  front(`Window{9d8e7f6 u0 ${SEARCH}}`, SEARCH);
  const r = await check();
  assert.match(r.headline, /^Could not check: another app is in front/);
  assert.equal(r.tested, 'Not tested: the app was not in front. Bring it to the front on the device, then press Check again. The picture shows what was in front.');
  assert.ok(!r.notes.some((n) => n.startsWith('Tested on:')), JSON.stringify(r.notes));
});

test('M4 E7 a project with no readable package and another app in front: a note says it could not tell', { skip: SKIP }, async () => {
  front(`Window{9d8e7f6 u0 ${SEARCH}}`, SEARCH);
  const r = await check('b');
  assert.ok(r.notes.includes('Could not tell whether the app in front is this project\'s.'), JSON.stringify(r.notes));
});
