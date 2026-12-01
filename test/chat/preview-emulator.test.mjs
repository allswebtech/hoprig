// The Android emulator on the Preview sheet (web/chat/preview.js), without a browser: its row's Set up shows what it
// installs, the commands and the licences before anything runs, and his yes sends their hash; Open starts it; the app
// on it has Reload, Restart, Stop and a picture of its screen; the words say the tool's own line, never a done that
// was not.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { FakeElement, byClass, texts } from './fakedom.mjs';
import { DEVICE_TITLE, EMU_RELOAD, EMU_RESTART, EMU_SETUP_YES, EMU_STOP, emuSetupWords, emuWords, reloadWords } from '../../web/chat/previewwords.js';

FakeElement.prototype.showModal = function showModal() { this.open = true; };
FakeElement.prototype.close = function close() { this.open = false; if (this.listeners.close) this.listeners.close(); };
globalThis.location ||= { hash: '', search: '', pathname: '/' };
const { createPreview } = await import('../../web/chat/preview.js');

const NONE = { project: 'app', state: 'none', port: null, command: null, guess: null, needCommand: false, reason: null, tail: [], kinds: [], checking: 0, check: null };
const rowsWith = (android) => ({
  mobile: true,
  recommended: 'web',
  pick: null,
  rows: [
    { id: 'web', name: 'Web look', state: 'offered', line: 'Recommended · not measured here yet · the web version, in a phone frame', press: 'Open', recommended: true },
    android,
  ],
  away: [],
  nothing: null,
  ask: null,
});
const SETUP_ROW = { id: 'android', name: 'Android emulator', state: 'setup', line: 'Not set up: about 2 GB to download, 7 GB on disk, about 10 min.', press: 'Set up', recommended: false };
const OPEN_ROW = { id: 'android', name: 'Android emulator', state: 'offered', line: 'not measured here yet · about 3 GB and 2 of 8 processors while it runs', press: 'Open', recommended: false };
const ASKING = { state: 'asking', parts: ['emulator', 'platform-tools'], size: 'about 2 GB to download, 7 GB on disk, about 10 min', place: '~/Workspace/development/sdk/android-sdk', commands: ['~/…/sdkmanager --licenses', '~/…/sdkmanager --install emulator platform-tools'], licences: [{ name: 'android-sdk-license', text: 'Terms and Conditions' }], seen: 'h1', own: { parts: [], avd: null } };
const RUN = { state: 'running', emulator: { state: 'ready', serial: 'emulator-5554' }, line: 'The app runs on the emulator.', command: 'flutter run -d emulator-5554', seconds: 40, reload: null };

function serve(devices, emu) {
  const calls = [];
  globalThis.fetch = async (url, init = {}) => {
    const body = init.body ? JSON.parse(init.body) : undefined;
    calls.push([init.method || 'GET', String(url), body]);
    const u = String(url);
    let data;
    if (u.startsWith('/api/preview/devices')) data = devices;
    else if (u.startsWith('/api/preview/emulator')) data = typeof emu === 'function' ? emu(u, body) : emu;
    else if (u.startsWith('/api/preview?')) data = NONE;
    else data = {};
    return { ok: true, status: 200, json: async () => data };
  };
  return calls;
}
const settle = async () => { for (let i = 0; i < 6; i++) await new Promise((r) => setImmediate(r)); };
const sheet = () => byClass(document.body, 'pv').at(-1);
const words = () => texts(sheet()).join(' | ');
const press = (label) => byClass(sheet(), 'btn').find((b) => texts(b).join('') === label);
const closeAll = () => { for (const d of byClass(document.body, 'sheet')) d.close(); };

test('Set up: the parts, the place, the commands and the licences first; his yes sends their hash; nothing before', async () => {
  let setup = { state: 'none', own: { parts: [], avd: null } };
  const calls = serve(rowsWith(SETUP_ROW), (u, b) => {
    if (u === '/api/preview/emulator/setup') setup = b.seen ? { ...ASKING, state: 'running', seconds: 3, line: '20% Downloading emulator...' } : ASKING;
    return { app: { state: 'none' }, setup };
  });
  const pv = createPreview({ id: 'c1', put() {} });
  await settle();
  await pv.open();
  await settle();
  assert.match(words(), /Android emulator \| Not set up: about 2 GB to download, 7 GB on disk, about 10 min\./);
  press('Set up').listeners.click();
  await settle();
  assert.deepEqual(calls.filter(([m]) => m === 'POST').map(([, u, b]) => [u, b]), [['/api/preview/emulator/setup', { chat: 'c1' }]]);
  const w = words();
  assert.match(w, /Set up the Android emulator/);
  assert.match(w, /About 2 GB to download, 7 GB on disk, about 10 min, into ~\/Workspace\/development\/sdk\/android-sdk\. Nothing is installed until you press Accept the licences and set up\./);
  assert.match(w, /sdkmanager --install emulator platform-tools/);
  assert.match(w, /Licence: android-sdk-license/);
  assert.match(w, /Terms and Conditions/);
  press(EMU_SETUP_YES).listeners.click();
  await settle();
  assert.deepEqual(calls.filter(([m]) => m === 'POST').at(-1), ['POST', '/api/preview/emulator/setup', { chat: 'c1', seen: 'h1' }]);
  assert.match(words(), /Setting up the Android emulator… \| 3 s so far · 20% Downloading emulator\.\.\./);
  assert.ok(press('Stop the set-up'));
  closeAll();
});

test('Open: the emulator starts; the app on it has Reload, Restart, Stop and a picture of its screen', async () => {
  let app = { state: 'none' };
  const calls = serve(rowsWith(OPEN_ROW), (u, b) => {
    if (u === '/api/preview/emulator/open') app = { state: 'starting', seconds: 2, emulator: { state: 'starting' } };
    if (u === '/api/preview/emulator/reload') return { app: { ...RUN, reload: { how: b.how, state: 'done', at: Date.UTC(2026, 11, 1, 9, 30, 5), line: b.how === 'reload' ? 'Reloaded 1 of 812 libraries in 431ms' : 'Restarted application in 1,204ms.' } }, setup: { state: 'none' }, reloaded: 'done' };
    return { app, setup: { state: 'none', own: { parts: [], avd: null } } };
  });
  const pv = createPreview({ id: 'c1', put() {} });
  await settle();
  await pv.open();
  await settle();
  byClass(sheet(), 'btn').filter((b) => texts(b).join('') === 'Open')[1].listeners.click();
  await settle();
  assert.deepEqual(calls.filter(([m]) => m === 'POST').map(([, u]) => u), ['/api/preview/emulator/open']);
  assert.match(words(), /Starting the Android emulator… \| 2 s so far\./);
  app = RUN;
  closeAll();
  const pv2 = createPreview({ id: 'c1', put() {} });
  await settle();
  await pv2.open();
  await settle();
  assert.match(words(), /Running on the Android emulator/);
  const img = byClass(sheet(), 'pv-emushot')[0];
  assert.ok(img && /^\/api\/preview\/emulator\/shot\?chat=c1&n=\d+$/.test(img.attrs.src || img.src), 'a picture of its screen');
  for (const l of [EMU_RELOAD, EMU_RESTART, EMU_STOP]) assert.ok(press(l), l);
  press(EMU_RESTART).listeners.click();
  await settle();
  assert.deepEqual(calls.filter(([m]) => m === 'POST').at(-1), ['POST', '/api/preview/emulator/reload', { chat: 'c1', how: 'restart' }]);
  assert.match(words(), /Restarted application in 1,204ms, at \d\d:\d\d:05\./);
  closeAll();
});

test('the words: busy, done at the tool\'s line, not in; the set-up\'s states', () => {
  assert.equal(reloadWords(null), '');
  assert.equal(reloadWords({ how: 'reload', state: 'busy' }), 'Reloading…');
  assert.equal(reloadWords({ how: 'restart', state: 'busy' }), 'Restarting…');
  assert.match(reloadWords({ how: 'restart', state: 'done', at: 0, line: 'Restarted application in 812ms.' }), /^Restarted application in 812ms, at \d\d:\d\d:\d\d\.$/);
  // F8: the tool's own line says Reloaded already: the word is not said twice
  assert.match(reloadWords({ how: 'reload', state: 'done', at: 0, line: 'Reloaded 1 of 754 libraries in 509ms' }), /^Reloaded 1 of 754 libraries in 509ms, at \d\d:\d\d:\d\d\.$/);
  assert.match(reloadWords({ how: 'reload', state: 'done', at: 0, line: 'something else' }), /^Reloaded at \d\d:\d\d:\d\d: something else$/);
  assert.equal(reloadWords({ how: 'reload', state: 'failed', line: null }), 'The change is not in the app: the tool did not answer within 20 s.');
  assert.equal(reloadWords({ how: 'reload', state: 'failed', line: 'Try performing a hot restart instead.' }), 'The change is not in the app: Try performing a hot restart instead.');
  assert.equal(emuWords({ state: 'failed', why: 'This computer cannot run it (no hardware virtualisation).' }).line, 'This computer cannot run it (no hardware virtualisation).');
  assert.equal(emuWords({ state: 'none' }), null);
  assert.equal(emuSetupWords({ state: 'none' }), null);
  assert.equal(emuSetupWords({ state: 'none', line: 'Removed what Hoprig had set up for the Android emulator.' }).head, 'Removed');
  assert.equal(emuSetupWords({ state: 'done', seconds: 600 }).line, 'It took 10 min.');
  assert.equal(emuSetupWords({ state: 'failed', why: 'The download failed.' }).line, 'The download failed.');
});

test('an app that failed or ended while the emulator runs: Stop is there and ends it; none when the emulator is off', async () => {
  for (const app of [
    { state: 'failed', why: 'The app did not start on the emulator: exit code 1.', tail: ['FAILURE: Build failed'], emulator: { state: 'ready', serial: 'emulator-5554' } },
    { state: 'stopped', why: 'The app ended: exit code 0.', tail: [], emulator: { state: 'ready', serial: 'emulator-5554' } },
    { state: 'failed', why: 'The app did not start on the emulator: exit code 1.', tail: [], emulator: { state: 'starting', serial: null } },
  ]) {
    const calls = serve(rowsWith(OPEN_ROW), () => ({ app, setup: { state: 'none', own: { parts: [], avd: null } } }));
    const pv = createPreview({ id: 'c1', put() {} });
    await settle();
    await pv.open();
    await settle();
    assert.ok(press(EMU_STOP), `${app.state}: Stop is there`);
    press(EMU_STOP).listeners.click();
    await settle();
    assert.deepEqual(calls.filter(([m]) => m === 'POST').at(-1), ['POST', '/api/preview/emulator/stop', { chat: 'c1' }]);
    closeAll();
  }
  serve(rowsWith(OPEN_ROW), () => ({ app: { state: 'failed', why: 'x', tail: [], emulator: { state: 'off' } }, setup: { state: 'none' } }));
  const pv = createPreview({ id: 'c1', put() {} });
  await settle();
  await pv.open();
  await settle();
  assert.equal(press(EMU_STOP), undefined, 'nothing to stop');
  closeAll();
});

test('the emulator row away (its own memory use): the sheet still asks for the emulator and shows its Stop', async () => {
  const devices = { ...rowsWith(OPEN_ROW), rows: [rowsWith(OPEN_ROW).rows[0]], away: [{ id: 'android', name: 'Android emulator', line: 'Needs 4 GB free, this computer has 2.6.' }] };
  const calls = serve(devices, () => ({ app: { state: 'failed', why: 'The app did not start on the emulator: exit code 1.', tail: [], emulator: { state: 'ready' } }, setup: { state: 'none' } }));
  const pv = createPreview({ id: 'c1', put() {} });
  await settle();
  await pv.open();
  await settle();
  assert.ok(calls.some(([m, u]) => m === 'GET' && u.startsWith('/api/preview/emulator?')), 'asked');
  assert.ok(press(EMU_STOP));
  closeAll();
});

test('the set-up of the phone alone says no size and no download', () => {
  const w = emuSetupWords({ state: 'asking', parts: [], size: null, place: '~/Android/sdk', commands: ['avdmanager create avd -n hoprig-phone'], licences: [], seen: 's' });
  assert.match(w.line, /^Only the phone is made: no download\. Nothing is made until you press /);
  assert.doesNotMatch(w.line, /GB|min/);
});

test('E4: the sheet stays through the whole way, never closed by itself: starting, building, running, or failed', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const had = globalThis.matchMedia;
  globalThis.matchMedia = (q) => ({ matches: /min-width/.test(q) }); // a wide screen with room for the pane
  t.after(() => { globalThis.matchMedia = had; });
  const shown = [];
  const pane = { show: (s) => { shown.push(s); return true; }, sync() {}, listen() {}, close() {} };
  const SCREEN = { id: 'a1', state: 'ready', width: 1080, height: 2400 };
  const steps = {
    starting: { app: { state: 'starting', seconds: 2, emulator: { state: 'starting' } }, screen: null },
    building: { app: { state: 'building', seconds: 40, line: "Running Gradle task 'assembleDebug'...", command: 'flutter run -d emulator-5554', emulator: { state: 'ready', serial: 'emulator-5554' } }, screen: SCREEN },
    running: { app: RUN, screen: SCREEN },
    failed: { app: { state: 'failed', why: 'The app did not start on the emulator: exit code 1.', tail: ['FAILURE: Build failed with an exception.'], emulator: { state: 'ready', serial: 'emulator-5554' } }, screen: SCREEN },
  };
  for (const end of ['running', 'failed']) {
    let at = 'none';
    serve(rowsWith(OPEN_ROW), (u) => {
      if (u === '/api/preview/emulator/open') at = 'starting';
      const s = steps[at];
      return s ? { app: s.app, screen: s.screen, setup: { state: 'none', own: { parts: [], avd: null } } } : { app: { state: 'none' }, setup: { state: 'none', own: { parts: [], avd: null } } };
    });
    const pv = createPreview({ id: 'c1', put() {}, pane });
    await settle();
    await pv.open();
    await settle();
    byClass(sheet(), 'btn').filter((b) => texts(b).join('') === 'Open')[1].listeners.click();
    await settle();
    const open = () => byClass(document.body, 'sheet').some((d) => d.open);
    const look = async (step, re) => {
      at = step;
      t.mock.timers.tick(2100);
      await settle();
      assert.ok(open(), `${end}: the sheet is still open at ${step}`);
      assert.match(words(), re, `${end}: ${step}`);
    };
    await look('starting', /Starting the Android emulator…/);
    await look('building', /Building the app for the emulator… \| 40 s so far · Running Gradle task 'assembleDebug'\.\.\./);
    if (end === 'running') {
      await look('running', /Running on the Android emulator/);
      assert.ok(press('Open'), 'the screen opens on his press');
    } else await look('failed', /It did not start \| The app did not start on the emulator: exit code 1\. \| FAILURE: Build failed/);
    assert.deepEqual(shown, [], 'nothing was put over the sheet by itself');
    closeAll();
  }
});

test('E10: after Stop the sheet shows the device list again, not only Start', async () => {
  let app = RUN;
  const calls = serve(rowsWith(OPEN_ROW), (u) => {
    if (u === '/api/preview/emulator/stop') app = { state: 'none', emulator: { state: 'off' } };
    return { app, setup: { state: 'none', own: { parts: [], avd: null } } };
  });
  const pv = createPreview({ id: 'c1', put() {} });
  await settle();
  await pv.open();
  await settle();
  assert.match(words(), /Running on the Android emulator/);
  press(EMU_STOP).listeners.click();
  await settle();
  assert.deepEqual(calls.filter(([m]) => m === 'POST').at(-1), ['POST', '/api/preview/emulator/stop', { chat: 'c1' }]);
  assert.match(words(), new RegExp(DEVICE_TITLE));
  assert.match(words(), /Android emulator \| not measured here yet/);
  assert.equal(byClass(sheet(), 'btn').filter((b) => texts(b).join('') === 'Open').length, 2, 'both rows can be opened again at once');
  assert.equal(press('Start'), undefined);
  closeAll();
});

test('the phone keeps its state: no sentence says a start puts it back; Open during the last run\'s save says so in one line', () => {
  const s = emuWords({ state: 'starting', seconds: 3 });
  assert.equal(s.line, '3 s so far. A full start takes half a minute or more; later starts are quicker.');
  const still = emuWords({ state: 'starting', seconds: 1, emulator: { state: 'stopping' } });
  assert.equal(still.line, 'The phone is still saving its state from the last run. It starts when that is done.');
  for (const st of ['running', 'building']) assert.doesNotMatch(JSON.stringify(emuWords({ state: st, seconds: 4, emulator: { state: 'ready' } })), /snapshot|not kept|puts the phone back/);
  const docs = fs.readFileSync(new URL('../../docs/PREVIEW.md', import.meta.url), 'utf8').replace(/\s+/g, ' ');
  assert.doesNotMatch(docs, /puts the phone back|what you do on it later is not kept|saves that snapshot once/);
  assert.ok(docs.includes('The phone keeps what you do on it'), 'the docs say it keeps its state');
});
