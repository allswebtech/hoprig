// The whole chain of a device preview in a real dashboard, with the made-up Android SDK (fakeandroid.mjs) and the REAL
// emulator module (src/preview/emulator.mjs) behind the screen socket, as the server wires it (no fake of the seam):
// Open on the emulator's row (nothing to set up) -> starting -> ready -> the viewer's socket gets the device's size and
// its video -> a tap reaches the made-up emulator's console -> the device's Check takes its picture ->
// Stop -> the viewer is told and closed, and no process of the emulator or its screen recorder is left.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import WebSocket from 'ws';
import { sandbox } from '../server/helpers.mjs';
import { ACTIVITIES, DRAWN, HOME, WINDOW, alive, endLeft, fakeSdk } from './fakeandroid.mjs';

const box = sandbox('preview-emulator-chain');
test.after(() => endLeft(box));

const { saveConfig } = await import('../../src/config.mjs');
const { hashPassword } = await import('../../src/server/auth.mjs');
const { createServer } = await import('../../src/server/server.mjs');
const { makeEmulator } = await import('../../src/preview/emulator.mjs');
const { makeEmuApp } = await import('../../src/preview/emuapp.mjs');
const { CLOSE } = await import('../../src/preview/screenfeature.mjs');
const { KIND } = await import('../../src/preview/screenwire.mjs');
const { idOf } = await import('../../src/preview/runner.mjs');
const { readFront } = await import('../../src/preview/devicefront.mjs');

// The made-up SDK's programs are Node scripts started by their own first line; the emulator is not opened on Windows.
const SKIP = process.platform === 'win32' && 'not on Windows in this version';
const wait = async (what, fn, ms = 8000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await fn()) return;
    await new Promise((r) => setTimeout(r, 25));
  }
  assert.fail(`waited for ${what}`);
};

// A Linux desktop with virtualisation, memory and processors, everything set up: the row is offered with Open.
const DESK = {
  project: { kind: 'flutter', platforms: { android: true, ios: true, web: true }, noWeb: [] },
  computer: { os: 'linux', arch: 'x64', virt: true, kvm: 'ok', memFreeGB: 20, cpus: 8, load: 1, diskFreeGB: 100, hub: false },
  have: { flutter: true, node: true, sdk: true, emulator: true, image: true, adb: true, sdkmanager: true, avd: 'hoprig-phone', gradle: true, xcode: false, iosRuntime: false },
  phones: [],
};

test('Open on the emulator row -> ready -> frames in the viewer -> a tap at adb -> Check -> Stop leaves nothing', { skip: SKIP }, async () => {
  const app = path.join(box.root, 'app');
  fs.mkdirSync(app, { recursive: true });
  fs.writeFileSync(path.join(app, 'pubspec.yaml'), 'name: app\n');
  fs.mkdirSync(path.join(app, 'android', 'app'), { recursive: true });
  fs.writeFileSync(path.join(app, 'android', 'app', 'build.gradle.kts'), 'android {\n    defaultConfig {\n        applicationId = "com.example.app"\n    }\n}\n');
  const dir = fs.realpathSync(app);
  const sdk = fakeSdk(path.join(box.root, 'android'), { phone: 'hoprig-phone' });
  sdk.set('booted');
  sdk.set('screen.png', DRAWN);
  // The app is in front on the device (the device's Check asks).
  sdk.set('window.txt', WINDOW('Window{8c3a1e2 u0 com.example.app/com.example.app.MainActivity}'));
  sdk.set('activities.txt', ACTIVITIES('com.example.app/.MainActivity'));
  sdk.set('home.txt', HOME);
  const emulator = makeEmulator({ sdk: () => sdk.sdk, env: () => sdk.env, avds: () => sdk.avd, every: 20, bootSeconds: 30, stopMs: 3000, free: async () => true, measure: () => {}, group: () => path.join(sdk.ctl, 'emu.pgid') });
  // The terminal of `flutter run`: a made-up one whose screen says the tool's own "running" line.
  const tabs = [];
  const backend = {
    list: async () => tabs.map((n) => ({ session: n, name: n })),
    create: async ({ name, argv }) => { tabs.push(name); return { name, id: name, argv }; },
    capture: async () => 'Launching lib/main.dart on sdk gphone64 x86 64 in debug mode...\nFlutter run key commands.\n',
    kill: async (n) => { tabs.splice(tabs.indexOf(n), 1); },
    sendText: async () => {},
  };
  const emu = {
    emulator,
    app: makeEmuApp({ backend, emulator, every: 20, java: async () => null }),
    setup: { view: () => ({ state: 'none' }) }, // set up already: nothing to do
  };
  saveConfig({ server: { passwordHash: await hashPassword('right-password') } });
  const dash = createServer({
    backend,
    watch: false,
    preview: { emulator, emu },
    previewScreen: { stateMs: 40 }, // the socket's emulator is the server's own wiring: the preview feature's
    check: { chat: { recordOf: (id) => (id === 'a' ? { cwd: dir } : null) }, probe: async () => DESK, front: (serial) => readFront(serial, { sdk: sdk.sdk, env: sdk.env }) },
  });
  const { port } = await dash.listen(0, '127.0.0.1');
  const origin = `http://127.0.0.1:${port}`;
  const login = await fetch(`${origin}/api/login`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin }, body: JSON.stringify({ password: 'right-password' }) });
  assert.equal(login.status, 200);
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const call = async (p, body) => {
    const r = await fetch(`${origin}${p}`, { method: body ? 'POST' : 'GET', headers: { Cookie: cookie, Origin: origin, ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const j = await r.json().catch(() => null);
    assert.equal(r.status, 200, `${p}: ${JSON.stringify(j)}`);
    return j;
  };
  try {
    // The row: offered with Open, nothing to set up.
    const devices = await call('/api/preview/devices?chat=a');
    const row = devices.rows.find((r) => r.id === 'android');
    assert.equal(row && row.state, 'offered', JSON.stringify(devices.rows));
    assert.ok(row.press);
    // Open: starting, then ready; the screen of the project's preview id is in both answers the page reads.
    const opened = await call('/api/preview/emulator/open', { chat: 'a' });
    assert.equal(opened.app.state, 'starting');
    assert.equal(sdk.calls().filter((c) => c.prog === 'sdkmanager').length, 0, 'nothing set up');
    let v;
    await wait('the emulator ready', async () => (v = await call('/api/preview/emulator?chat=a')).screen && v.screen.state === 'ready');
    assert.equal(v.screen.id, idOf(dir));
    assert.deepEqual([v.screen.width, v.screen.height], [1080, 2400]);
    const st = await call('/api/preview?chat=a');
    assert.equal(st.screen.id, idOf(dir), 'GET /api/preview carries the device screen with no website running');
    await wait('the app running on it', async () => (await call('/api/preview/emulator?chat=a')).app.state === 'running');

    // The viewer: the real socket, the real emulator's stream (the made-up screen recorder).
    const ws = new WebSocket(`ws://127.0.0.1:${port}/api/preview/${v.screen.id}/screen`, { headers: { Cookie: cookie, Origin: origin } });
    const got = [];
    let closedCode = null;
    ws.on('message', (d, binary) => got.push(binary ? Buffer.from(d) : JSON.parse(d.toString())));
    ws.on('close', (code) => (closedCode = code));
    await new Promise((resolve, reject) => { ws.on('open', resolve); ws.on('error', reject); });
    await wait('the start message and video', () => got.some((m) => m.t === 'start') && got.some((m) => Buffer.isBuffer(m) && m[0] === KIND.video));
    const start = got.find((m) => m.t === 'start');
    assert.deepEqual([start.width, start.height], [1080, 2400], 'the device\'s own pixels');
    assert.ok(sdk.calls().some((c) => c.prog === 'adb' && c.args.includes('screenrecord')), 'the system\'s own screen recorder');

    // A tap reaches the made-up emulator's console as its touch screen's down and up, a key of the bar adb's own input
    // command, exactly.
    ws.send(JSON.stringify({ t: 'tap', x: 540, y: 1200 }));
    ws.send(JSON.stringify({ t: 'key', key: 'back' }));
    await wait('the input at adb', () => sdk.has('input.log') && sdk.read('input.log').trim().split('\n').length >= 3);
    assert.deepEqual(sdk.read('input.log').trim().split('\n').map((l) => JSON.parse(l)), [['mouse', '540', '1200', '1'], ['mouse', '540', '1200', '0'], ['keyevent', 'KEYCODE_BACK']]);

    // The device's Check: one picture and the blank test, with what it does not look at said.
    const chk = await call('/api/preview/check', { chat: 'a' });
    assert.equal(chk.headline, 'No problems found on the Android emulator.');
    assert.match(chk.tested, /Not looked at yet: crashes, Flutter errors, cut-off widgets, other screens, dark theme\. Not pressed: buttons and forms\./);
    assert.deepEqual(chk.notes, ['Tested on: Android emulator, 1080 × 2400.'], 'the device said the app is in front');
    assert.equal(chk.pictures.length, 1);
    const pic = await fetch(`${origin}${chk.pictures[0].url}`, { headers: { Cookie: cookie } });
    assert.equal(pic.status, 200);
    assert.equal(pic.headers.get('content-type'), 'image/png');
    assert.deepEqual(Buffer.from(await pic.arrayBuffer()), DRAWN);

    // Stop: the app's tab, the emulator and its screen recorder go; the viewer is told and closed.
    const emuPid = Number(sdk.read('emu.pid'));
    const childPid = Number(sdk.read('emu-child.pid'));
    assert.ok(alive(emuPid));
    const stopped = await call('/api/preview/emulator/stop', { chat: 'a' });
    assert.equal(stopped.app.state, 'none');
    assert.equal(stopped.screen, null);
    assert.equal(tabs.length, 0, 'the terminal of flutter run is gone');
    await wait('the viewer closed', () => closedCode !== null);
    assert.equal(closedCode, CLOSE.off);
    assert.ok(got.some((m) => m.t === 'state' && m.state === 'off'));
    await wait('no emulator process left', () => !alive(emuPid) && !alive(childPid), 10_000);
    const st2 = await call('/api/preview?chat=a');
    assert.equal(st2.screen, undefined, 'no device screen any more');
  } finally {
    await dash.close();
  }
});
