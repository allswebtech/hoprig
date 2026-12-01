// The Device list of the Preview sheet (web/chat/preview.js), without a browser: a mobile app's first press shows where
// to open it, one row marked Recommended with a filled button, the rest folded with why; a press remembers the device
// and starts the Web look; a website's sheet is as it was (it starts at once, no list).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { FakeElement, byClass, texts } from './fakedom.mjs';
import { ADD_WEB_PRESS, DEVICE_ITEM, DEVICE_TITLE, NOTHING_PRESS, RECOMMENDED, asksDevice, awayWords, pressWords } from '../../web/chat/previewwords.js';

FakeElement.prototype.showModal = function showModal() { this.open = true; };
FakeElement.prototype.close = function close() { this.open = false; if (this.listeners.close) this.listeners.close(); }; // the browser reports the close: the sheet ends its timer
globalThis.location ||= { hash: '', search: '', pathname: '/' };
const { createPreview } = await import('../../web/chat/preview.js');

const NONE = { project: 'app', state: 'none', port: null, command: null, guess: 'flutter run -d web-server', needCommand: false, reason: null, tail: [], kinds: [], checking: 0, check: null };
const RUNNING = { ...NONE, state: 'running', port: 5100, address: 'http://127.0.0.1:5100/', open: 'http://127.0.0.1:5100/' };
const MOBILE = {
  mobile: true,
  recommended: 'web',
  pick: null,
  rows: [
    { id: 'web', name: 'Web look', state: 'offered', line: 'Recommended · not measured here yet · the web version, in a phone frame', press: 'Open', recommended: true },
    { id: 'phone', name: 'My own phone', state: 'offered', line: 'APK for Android · not measured here yet · Hoprig cannot open it from here yet.', press: null, recommended: false },
  ],
  away: [
    { id: 'android', name: 'Android emulator', line: 'This computer cannot run it (no hardware virtualisation).' },
    { id: 'iphone', name: 'iPhone simulator', line: 'Needs a Mac (your Mac can, when it is on).' },
  ],
  nothing: null,
  ask: null,
};

// The server, played: what each route answers, and every call it got.
function serve(devices) {
  const calls = [];
  let state = NONE;
  globalThis.fetch = async (url, init = {}) => {
    const body = init.body ? JSON.parse(init.body) : undefined;
    calls.push([init.method || 'GET', String(url), body]);
    const u = String(url);
    let data;
    if (u.startsWith('/api/preview/devices')) data = devices;
    else if (u === '/api/preview/device') data = { ...devices, pick: body.device };
    else if (u === '/api/preview/start') data = state = RUNNING;
    else if (u.startsWith('/api/preview?')) data = state;
    else data = {};
    if (data === 404) return { ok: false, status: 404, json: async () => ({ error: 'not found' }) };
    return { ok: true, status: 200, json: async () => data };
  };
  return calls;
}
const settle = async () => { for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r)); };
const sheet = () => byClass(document.body, 'pv').at(-1);
const words = () => texts(sheet()).join(' | ');
const closeAll = () => { for (const d of byClass(document.body, 'sheet')) d.close(); };

test('a mobile app\'s first press shows the Device list: one Recommended row first with a filled button, the rest folded', async () => {
  const calls = serve(MOBILE);
  const pv = createPreview({ id: 'c1', put() {} });
  await settle();
  await pv.open();
  await settle();
  const w = words();
  assert.match(w, new RegExp(`^${DEVICE_TITLE}`));
  assert.ok(!calls.some(([, u]) => u === '/api/preview/start'), 'nothing starts by itself');
  const rows = byClass(sheet(), 'pv-dev');
  assert.equal(rows.length, 2);
  assert.equal(rows[0].dataset.recommended, 'yes');
  assert.equal(byClass(sheet(), 'pv-devmark').length, 1, 'one Recommended mark');
  const buttons = byClass(sheet(), 'btn').filter((b) => b.tag === 'button');
  assert.deepEqual(buttons.map((b) => [texts(b).join(''), b.className.includes('primary')]), [['Open', true]], 'a row with no press has no button: no dead button');
  assert.match(w, /Not on this computer \(2\) ›/);
  assert.match(w, /This computer cannot run it \(no hardware virtualisation\)\./);
  // His press: the device is remembered, then the Web look starts.
  buttons[0].listeners.click();
  await settle();
  assert.deepEqual(calls.filter(([m]) => m === 'POST').map(([, u, b]) => [u, b]), [['/api/preview/device', { chat: 'c1', device: 'web' }], ['/api/preview/start', { chat: 'c1' }]]);
  assert.match(words(), /Ready/);
  const items = byClass(sheet(), 'btn').map((b) => texts(b).join(''));
  assert.ok(items.includes(DEVICE_ITEM), 'the running sheet has the Device item');
  closeAll();
});

test('his last pick, the Web look, Recommended again: one press starts it, no list', async () => {
  const calls = serve({ ...MOBILE, pick: 'web' });
  const pv = createPreview({ id: 'c1', put() {} });
  await settle();
  await pv.open();
  await settle();
  assert.ok(calls.some(([, u]) => u === '/api/preview/start'));
  assert.doesNotMatch(words(), new RegExp(DEVICE_TITLE));
  closeAll();
});

test('a website sees what it saw: it starts at once, and an older computer without the route is a website', async () => {
  for (const devices of [{ mobile: false }, 404]) {
    const calls = serve(devices);
    const pv = createPreview({ id: 'c1', put() {} });
    await settle();
    await pv.open();
    await settle();
    assert.ok(calls.some(([, u]) => u === '/api/preview/start'), 'started on the first press, as before');
    const w = words();
    assert.doesNotMatch(w, new RegExp(DEVICE_TITLE));
    assert.ok(!byClass(sheet(), 'btn').map((b) => texts(b).join('')).includes(DEVICE_ITEM), 'no Device item');
    closeAll();
  }
});

test('nothing can open it here: one plain line and Ask the chat, which only puts words into the box', async () => {
  const put = [];
  serve({ ...MOBILE, recommended: null, rows: [], nothing: 'Nothing can open this app on this computer.', ask: 'Hoprig cannot open this app on this computer.', away: [{ id: 'web', name: 'Web look', line: 'This app has no web version yet.', ask: 'Please add a web version.' }] });
  const pv = createPreview({ id: 'c1', put: (t) => put.push(t) });
  await settle();
  await pv.open();
  await settle();
  assert.match(words(), /Nothing can open this app on this computer\./);
  const press = (label) => byClass(sheet(), 'btn').find((b) => texts(b).join('') === label);
  assert.ok(press(ADD_WEB_PRESS));
  press(NOTHING_PRESS).listeners.click();
  assert.deepEqual(put, ['Hoprig cannot open this app on this computer.']);
  closeAll();
});

test('the sheet\'s own words, and the rules a finger needs', () => {
  assert.equal(DEVICE_TITLE, 'Open the app on');
  assert.equal(RECOMMENDED, 'Recommended');
  assert.equal(awayWords(1), 'Not on this computer (1) ›');
  assert.equal(pressWords({ id: 'phone', press: 'Get' }, true), 'Install on this phone');
  assert.equal(pressWords({ id: 'phone', press: 'Get' }, false), 'Get');
  assert.equal(pressWords({ id: 'android', press: null }, true), null);
  assert.equal(asksDevice({ mobile: false }), false);
  assert.equal(asksDevice(null), false);
  assert.equal(asksDevice({ mobile: true, recommended: 'web', pick: null }), true);
  assert.equal(asksDevice({ mobile: true, recommended: 'web', pick: 'web' }), false);
  assert.equal(asksDevice({ mobile: true, recommended: 'android', pick: 'web' }), true);
  const css = fs.readFileSync(new URL('../../web/chat/preview.css', import.meta.url), 'utf8');
  assert.match(css, /\.pv-dev \.btn \{[^}]*min-height: 44px/);
  assert.match(css, /\.pv-away summary \{[^}]*min-height: 44px/);
  assert.match(css, /\.pv-awaylist \.btn \{[^}]*min-height: 44px/);
  assert.match(css, /\.pv-devtext \{[^}]*overflow-wrap: anywhere/, 'a long line wraps, never widens the sheet');
});

test('a Ready sheet learns of a stop made elsewhere within a few seconds, and does not ask often while Ready', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  let state = { ...RUNNING, appKind: 'flutter' };
  const asked = [];
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.startsWith('/api/preview?')) asked.push(u);
    const data = u.startsWith('/api/preview/devices') ? { mobile: false } : u.startsWith('/api/preview?') ? state : {};
    return { ok: true, status: 200, json: async () => data };
  };
  const pv = createPreview({ id: 'c1', put() {} });
  await settle();
  await pv.open();
  await settle();
  assert.match(words(), /Ready/);
  const before = asked.length;
  t.mock.timers.tick(4000);
  await settle();
  assert.equal(asked.length, before, 'while Ready it does not ask at the starting pace');
  state = { ...NONE, state: 'none' }; // stopped from another tab: the record is gone
  t.mock.timers.tick(1200);
  await settle();
  assert.ok(asked.length > before, 'it asked again within 5 s');
  assert.match(words(), /Not running/);
  assert.doesNotMatch(words(), /Ready/);
  closeAll();
});
