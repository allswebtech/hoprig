// The iPhone part of the Preview sheet (web/chat/preview.js), without a browser: the iPhone look is a row that starts
// the web version as its own look (and says so while it runs); one block under the rows for GitHub's Mac with its one
// press (write the workflow, then run), the run as it goes, its pictures and its video; a sheet without the block's
// route is as it was.
import assert from 'node:assert/strict';
import test from 'node:test';
import { FakeElement, byClass, texts } from './fakedom.mjs';
import { IOS_HEAD, IOS_READY, IOS_RUN, IOS_WRITE, IOS_WRITE_LINE, LOOK_RUNNING, iosRunWords } from '../../web/chat/previewwords.js';

FakeElement.prototype.showModal = function showModal() { this.open = true; };
FakeElement.prototype.close = function close() { this.open = false; if (this.listeners.close) this.listeners.close(); };
globalThis.location ||= { hash: '', search: '', pathname: '/' };
const { createPreview } = await import('../../web/chat/preview.js');

const NONE = { project: 'shop', state: 'none', port: null, command: null, guess: 'flutter run -d web-server', needCommand: false, reason: null, tail: [], kinds: [], checking: 0, check: null };
const RUNNING = (look = null) => ({ ...NONE, state: 'running', port: 5100, address: 'http://127.0.0.1:5100/', open: 'http://127.0.0.1:5100/', appKind: 'flutter', kind: 'flutter', look });
const MOBILE = {
  mobile: true, recommended: 'web', pick: null, nothing: null, ask: null, noWeb: [],
  rows: [
    { id: 'web', name: 'Web look', state: 'offered', line: 'Recommended · the web version, in a phone frame', press: 'Open', recommended: true },
    { id: 'look', name: 'iPhone look', state: 'offered', line: 'not measured here yet · the web version with iPhone widgets and scrolling, not a real iPhone · Open writes .dart_tool/hoprig/iphone_look.dart into the app', press: 'Open', recommended: false },
  ],
  away: [{ id: 'iphone', name: 'iPhone simulator', line: 'Needs a Mac (your Mac can, when it is on).' }],
};
const COST = 'Cost: free. GitHub\'s standard Mac runner costs nothing in a public repository.';
const block = (press, run = null, state = 'ready') => ({ show: true, kind: 'flutter', cloud: { state, line: state === 'ready' ? 'shop-owner/shop-app, runner xcode-27' : 'the workflow is not in the app yet (.github/workflows/hoprig-ios.yml)', next: null }, press, cost: COST, run });
const DONE = { id: 9100001, job: 'test', state: 'done', conclusion: 'success', step: null, url: 'https://github.com/shop-owner/shop-app/actions/runs/9100001', pictures: ['/api/preview/ios/file/9100001/screen-1.png', '/api/preview/ios/file/9100001/screen-2.png'], video: '/api/preview/ios/file/9100001/video.mp4' };

function serve({ ios = block('run'), state = NONE } = {}) {
  const calls = [];
  const w = { ios, state };
  globalThis.fetch = async (url, init = {}) => {
    const body = init.body ? JSON.parse(init.body) : undefined;
    calls.push([init.method || 'GET', String(url), body]);
    const u = String(url);
    let data;
    if (u.startsWith('/api/preview/devices')) data = MOBILE;
    else if (u === '/api/preview/device') data = { ...MOBILE, pick: body.device };
    else if (u === '/api/preview/start') data = w.state = RUNNING(body && w.pickLook ? 'iphone' : null);
    else if (u === '/api/preview/restart') data = w.state = RUNNING(w.pickLook ? 'iphone' : null);
    else if (u === '/api/preview/ios/workflow') data = w.ios = block(null, null, 'missing');
    else if (u === '/api/preview/ios/run') data = w.ios = block(null, { ...DONE, state: 'running', conclusion: null, step: 'Tests', pictures: [], video: null });
    else if (u.startsWith('/api/preview/ios?')) data = w.ios;
    else if (u.startsWith('/api/preview?')) data = w.state;
    else data = {};
    if (data === 404) return { ok: false, status: 404, json: async () => ({ error: 'not found' }) };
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

test('the device list has the iPhone look row and, under the rows, the block for GitHub\'s Mac with its cost', async () => {
  const { calls } = await opened();
  const w = words();
  assert.match(w, /iPhone look \| not measured here yet · the web version with iPhone widgets and scrolling, not a real iPhone · Open writes \.dart_tool/);
  const b = byClass(sheet(), 'pv-ios');
  assert.equal(b.length, 1);
  const bw = texts(b[0]).join(' | ');
  assert.ok(bw.startsWith(`${IOS_HEAD} | ${IOS_READY}`), bw);
  assert.match(bw, /Cost: free\./);
  assert.ok(button(IOS_RUN), 'its one press');
  assert.ok(!calls.some(([m, u]) => m === 'POST' && u.startsWith('/api/preview/ios')), 'nothing starts by itself');
  closeAll();
});

test('the workflow first: its line says what Write writes; the press writes it and nothing else', async () => {
  const { calls } = await opened({ ios: block('write', null, 'missing') });
  assert.ok(words().includes(IOS_WRITE_LINE), words());
  assert.equal(button(IOS_RUN), undefined);
  button(IOS_WRITE).listeners.click();
  await settle();
  assert.deepEqual(calls.filter(([m]) => m === 'POST').map(([, u, b]) => [u, b]), [['/api/preview/ios/workflow', { chat: 'c1' }]]);
  assert.equal(button(IOS_WRITE), undefined, 'the push is his own step: no press now');
  closeAll();
});

test('Run: the run as it goes, then the pictures and the video by their routes for this chat', async () => {
  const { calls, w } = await opened();
  button(IOS_RUN).listeners.click();
  await settle();
  assert.deepEqual(calls.filter(([m]) => m === 'POST').map(([, u]) => u), ['/api/preview/ios/run']);
  assert.match(words(), /Running on GitHub's Mac \| Now: Tests/);
  assert.ok(byClass(sheet(), 'btn').some((b) => b.attrs && b.attrs.href === DONE.url) || words().includes('Open on GitHub'));
  closeAll();
  w.ios = block('run', DONE);
  await opened({ ios: block('run', DONE) });
  const imgs = byClass(sheet(), 'pv-iosshot');
  assert.equal(imgs.length, 2);
  assert.equal(imgs[0].attrs ? imgs[0].attrs.src : imgs[0].src, '/api/preview/ios/file/9100001/screen-1.png?chat=c1');
  const video = byClass(sheet(), 'pv-iosvideo')[0];
  assert.equal(video.attrs ? video.attrs.src : video.src, '/api/preview/ios/file/9100001/video.mp4?chat=c1');
  assert.match(words(), /Tested on GitHub's Mac \| The tests went through\./);
  closeAll();
});

test('the iPhone look: its press keeps the pick and starts the web version; the Web look running is started again', async () => {
  const { calls, w } = await opened();
  w.pickLook = true;
  byClass(sheet(), 'pv-dev')[1].children.find((c) => c.tag === 'button').listeners.click();
  await settle();
  assert.deepEqual(calls.filter(([m]) => m === 'POST').map(([, u, b]) => [u, b]), [['/api/preview/device', { chat: 'c1', device: 'look' }], ['/api/preview/start', { chat: 'c1' }]]);
  assert.ok(words().includes(LOOK_RUNNING), words());
  closeAll();
  // The Web look runs; he picks the iPhone look: the same preview starts again as the look.
  const again = await opened({ state: RUNNING(null) });
  again.w.pickLook = true;
  byClass(sheet(), 'btn').find((b) => texts(b).join('') === 'Device').listeners.click();
  await settle();
  byClass(sheet(), 'pv-dev')[1].children.find((c) => c.tag === 'button').listeners.click();
  await settle();
  assert.deepEqual(again.calls.filter(([m]) => m === 'POST').map(([, u]) => u), ['/api/preview/device', '/api/preview/restart']);
  closeAll();
});

test('not ready for another reason: what it does, then what is missing and the next step, and no press', async () => {
  await opened({ ios: { ...block(null, null, 'missing'), cloud: { state: 'missing', line: 'gh is not signed in to GitHub', next: 'Sign gh in once, in a terminal: gh auth login' } } });
  assert.match(words(), /Not ready: gh is not signed in to GitHub\. Sign gh in once, in a terminal: gh auth login/);
  assert.equal(button(IOS_RUN), undefined);
  assert.equal(button(IOS_WRITE), undefined);
  closeAll();
});

test('no block from a computer without the route, or for an app not built for iPhone', async () => {
  for (const ios of [404, { show: false }]) {
    await opened({ ios });
    assert.equal(byClass(sheet(), 'pv-ios').length, 0);
    closeAll();
  }
});

test('a run in words: going, fetching, each ending, and a run Hoprig lost', () => {
  assert.deepEqual(iosRunWords({ state: 'running', step: null }), { tone: 'busy', head: 'Running on GitHub\'s Mac', line: 'Waiting for a Mac of GitHub\'s.' });
  assert.equal(iosRunWords({ state: 'fetching' }).head, 'Fetching the pictures and the video');
  assert.equal(iosRunWords({ state: 'done', conclusion: 'failure' }).tone, 'bad');
  assert.equal(iosRunWords({ state: 'done', conclusion: 'cancelled' }).head, 'Cancelled on GitHub');
  assert.deepEqual(iosRunWords({ state: 'failed', why: 'gh cannot see the repository any more.' }), { tone: 'bad', head: 'Hoprig could not follow the run', line: 'gh cannot see the repository any more.' });
  assert.equal(iosRunWords(null), null);
});
