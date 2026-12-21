// The iPhone parts of the Preview sheet on a Mac (web/chat/preview.js), without a browser: the iPhone simulator row
// opens the app on the simulator (POST /api/preview/iphone/open), its block says each step, offers its screen, Reload,
// Restart and Stop and a picture of it; the screen's name is the iPhone's; the iPhone block names the Mac of his that
// runs the test, with no cost line, and its runs in their own words.
import assert from 'node:assert/strict';
import test from 'node:test';
import { FakeElement, byClass, texts } from './fakedom.mjs';
import { IOS_MAC_READY, iosMacHead, iosMacRun, iosRunWords, screenName, simWords } from '../../web/chat/previewwords.js';

FakeElement.prototype.showModal = function showModal() { this.open = true; };
FakeElement.prototype.close = function close() { this.open = false; if (this.listeners.close) this.listeners.close(); };
globalThis.location ||= { hash: '', search: '', pathname: '/' };
const { createPreview } = await import('../../web/chat/preview.js');

const NONE = { project: 'shop', state: 'none', port: null, command: null, guess: 'flutter run -d web-server', needCommand: false, reason: null, tail: [], kinds: [], checking: 0, check: null };
const MAC_ROWS = {
  mobile: true, recommended: 'iphone', pick: null, nothing: null, ask: null, noWeb: [],
  rows: [
    { id: 'iphone', name: 'iPhone simulator', state: 'offered', line: 'Recommended · not measured here yet · the iPhone simulator of this Mac', press: 'Open', recommended: true },
    { id: 'web', name: 'Web look', state: 'offered', line: 'the web version, in a phone frame', press: 'Open', recommended: false },
  ],
  away: [],
};
const SCREEN = { id: 'a1b2c3d4e5f6-ios', state: 'ready', width: 402, height: 874, since: 1, error: null };
const app = (state, o = {}) => ({ state, emulator: { state: state === 'starting' ? 'starting' : 'ready' }, line: '', why: null, tail: [], shell: 'iphone-a1b2c3', command: 'flutter run -d 0A1B2C3D', seconds: 12, reload: null, ...o });
const MAC_BLOCK = (run = null) => ({ show: true, kind: 'flutter', mac: { route: 'linked', line: 'MacBook (linked) answers: it runs there.', name: 'MacBook' }, cloud: { state: 'missing', line: 'the workflow is not in the app yet (.github/workflows/hoprig-ios.yml)', next: null }, press: run && run.state === 'running' ? null : 'run', cost: 'Cost: free.', run });

function serve({ sim = { app: app('none'), screen: null }, ios = { show: false } } = {}) {
  const calls = [];
  const w = { sim, ios };
  globalThis.fetch = async (url, init = {}) => {
    const body = init.body ? JSON.parse(init.body) : undefined;
    calls.push([init.method || 'GET', String(url), body]);
    const u = String(url);
    let data;
    if (u.startsWith('/api/preview/devices')) data = MAC_ROWS;
    else if (u === '/api/preview/iphone/open') data = w.sim = { app: app('starting'), screen: { ...SCREEN, state: 'starting' } };
    else if (u === '/api/preview/iphone/stop') data = w.sim = { app: app('none'), screen: null };
    else if (u.startsWith('/api/preview/iphone?')) data = w.sim;
    else if (u.startsWith('/api/preview/ios?')) data = w.ios;
    else if (u === '/api/preview/ios/run') data = w.ios = MAC_BLOCK({ id: 7, job: 'test', state: 'running', conclusion: null, step: 'Building for the simulator', url: null, pictures: [], video: null, where: 'MacBook' });
    else if (u.startsWith('/api/preview?')) data = NONE;
    else data = {};
    return { ok: true, status: 200, json: async () => data };
  };
  return { calls, w };
}
const settle = async () => { for (let i = 0; i < 6; i++) await new Promise((r) => setImmediate(r)); };
const sheet = () => byClass(document.body, 'pv').at(-1);
const words = () => texts(sheet()).join(' | ');
const closeAll = () => { for (const d of byClass(document.body, 'sheet')) d.close(); };
const button = (label) => byClass(sheet(), 'btn').find((b) => texts(b).join('') === label);
const opened = async (o) => {
  const s = serve(o);
  const pv = createPreview({ id: 'c1', put() {} });
  await settle();
  await pv.open();
  await settle();
  return s;
};

test('the iPhone simulator row opens the app on it: one press, the block says it starts', async () => {
  const { calls } = await opened();
  assert.match(words(), /iPhone simulator \| Recommended · not measured here yet · the iPhone simulator of this Mac/);
  const open = byClass(sheet(), 'btn').find((b) => texts(b).join('') === 'Open');
  open.listeners.click();
  await settle();
  assert.ok(calls.some(([m, u, b]) => m === 'POST' && u === '/api/preview/iphone/open' && b.chat === 'c1'));
  assert.match(words(), /Starting the iPhone simulator… \| 12 s so far\. The first start makes Hoprig's own iPhone/);
  assert.match(words(), /No Simulator window opens: its screen shows here\./);
  closeAll();
});

test('while the app runs: its screen, Reload, Restart, Stop and a picture of the simulator', async () => {
  const { calls } = await opened({ sim: { app: app('running'), screen: SCREEN } });
  assert.match(words(), /Running on the iPhone simulator/);
  for (const b of ['Open', 'Reload', 'Restart', 'Stop']) assert.ok(button(b), b);
  const img = byClass(sheet(), 'pv-emushot')[0];
  assert.match(img.attrs.src || img.src, /^\/api\/preview\/iphone\/shot\?/);
  button('Stop').listeners.click();
  await settle();
  assert.ok(calls.some(([m, u]) => m === 'POST' && u === '/api/preview/iphone/stop'));
  closeAll();
});

test('the screen\'s name and words are the iPhone\'s', () => {
  assert.equal(screenName({ screen: SCREEN }), 'iPhone simulator · 402 × 874');
  assert.equal(screenName({ screen: { id: 'a1b2c3d4e5f6', width: 1080, height: 2400 } }), 'Android emulator · 1080 × 2400');
  assert.equal(simWords(app('building', { line: 'Running pod install' })).head, 'Building the app for the iPhone simulator…');
  assert.equal(simWords(app('none')), null);
});

test('the iPhone block on a Mac of his: the Mac named, its own press, no cost line; its run in its own words', async () => {
  const { calls } = await opened({ sim: { app: app('none'), screen: null }, ios: MAC_BLOCK() });
  const b = texts(byClass(sheet(), 'pv-ios')[0]).join(' | ');
  assert.ok(b.startsWith(`${iosMacHead('MacBook')} | ${IOS_MAC_READY} | MacBook (linked) answers: it runs there.`), b);
  assert.doesNotMatch(b, /Cost:|workflow is not in the app/);
  button(iosMacRun('MacBook')).listeners.click();
  await settle();
  assert.ok(calls.some(([m, u]) => m === 'POST' && u === '/api/preview/ios/run'));
  assert.match(texts(byClass(sheet(), 'pv-ios')[0]).join(' | '), /Running on MacBook \| Now: Building for the simulator/);
  assert.deepEqual(iosRunWords({ where: 'this Mac', state: 'done', conclusion: 'success' }), { tone: 'ok', head: 'Tested on this Mac', line: 'The pictures are from the iPhone simulator.' });
  assert.equal(iosRunWords({ where: 'MacBook', state: 'done', conclusion: 'failure', why: 'The archive failed: x.' }).head, 'It failed on MacBook');
  closeAll();
});
