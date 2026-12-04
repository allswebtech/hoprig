// B1 of the preview lane (docs/PREVIEW.md "What can be previewed"): with several candidates and no pick, the Preview
// sheet is the list; a press picks one for this chat, opens its sheet and starts it; with a pick its sheet opens at once
// with "<name> · <label>" and All (<n>) back to the list; one candidate is today's sheet. Painted from P0's fixtures.
import assert from 'node:assert/strict';
import test from 'node:test';
import { FakeElement, byClass, texts } from './fakedom.mjs';
import { CANDIDATES, IDS, VIEWS } from '../preview/fixtures/views.mjs';

FakeElement.prototype.showModal = function showModal() { this.open = true; };
FakeElement.prototype.close = function close() { this.open = false; if (this.listeners.close) this.listeners.close(); };
globalThis.location ||= { hash: '', search: '', pathname: '/' };
const { createPreview } = await import('../../web/chat/preview.js');
const { LIST_HEAD, rowState } = await import('../../web/chat/previewwords.js');

function serve(cands, view = VIEWS.none) {
  const calls = [];
  globalThis.fetch = async (url, init = {}) => {
    const body = init.body ? JSON.parse(init.body) : undefined;
    const u = String(url);
    calls.push([init.method || 'GET', u, body]);
    const data = u.startsWith('/api/preview/candidates') ? cands
      : u === '/api/preview/pick' ? { ...cands, picked: body.at }
        : u.startsWith('/api/preview/devices') ? { mobile: false }
          : u === '/api/preview/start' ? VIEWS.app
            : u.startsWith('/api/preview?') ? view : {};
    return { ok: true, status: 200, json: async () => data };
  };
  return calls;
}
const settle = async () => { for (let i = 0; i < 8; i++) await new Promise((r) => setImmediate(r)); };
const sheet = () => byClass(document.body, 'pv').at(-1);
const words = () => texts(sheet()).join(' | ');
const btn = (label) => byClass(sheet(), 'btn').find((b) => texts(b).join('') === label);
const closeAll = () => { for (const d of byClass(document.body, 'sheet')) d.close(); };
const posts = (calls) => calls.filter(([m]) => m === 'POST');

test('B1: a row says what it is, how it stands and its branch, in plain words', () => {
  assert.equal(LIST_HEAD, 'What do you want to preview?');
  assert.equal(rowState({ state: 'none' }), 'Not started');
  assert.equal(rowState({ state: 'starting', seconds: 12 }), 'Starting… 12 s');
  assert.equal(rowState({ state: 'starting' }), 'Starting…');
  assert.equal(rowState({ state: 'running' }), 'Live');
  assert.equal(rowState({ state: 'stopped' }), 'Stopped');
  assert.equal(rowState({ state: 'failed' }), 'Did not start');
});

test('B1: several and no pick: the sheet is the list, and opening it starts nothing', async () => {
  const calls = serve(CANDIDATES);
  await createPreview({ id: 'c1', put() {} }).open();
  await settle();
  const w = words();
  assert.match(w, /What do you want to preview\?/);
  assert.match(w, /shop-web · Next\.js \| Not started · main \| Start/);
  assert.match(w, /shop-admin · Vite \| Live · feature-orders \| Open/);
  assert.match(w, /shop-app · Flutter app \| Stopped · main \| Start/);
  assert.deepEqual(posts(calls), [], 'the list starts nothing by itself');
  closeAll();
});

test('B1: a press on a row picks it for this chat, opens its sheet and starts it; All (3) goes back to the list', async () => {
  const calls = serve(CANDIDATES);
  await createPreview({ id: 'c1', put() {} }).open();
  await settle();
  const row = byClass(sheet(), 'pv-row').find((r) => texts(r).join(' ').includes('shop-web'));
  byClass(row, 'btn')[0].listeners.click();
  await settle();
  assert.deepEqual(posts(calls).map(([, u, b]) => [u, b]), [
    ['/api/preview/pick', { chat: 'c1', at: IDS.web }],
    ['/api/preview/start', { chat: 'c1', at: IDS.web }],
  ]);
  assert.ok(calls.some(([m, u]) => m === 'GET' && u === `/api/preview?chat=c1&at=${IDS.web}`), 'its state is read with at');
  assert.match(words(), /^shop-web · Next\.js \| All \(3\) \| Starting…/);
  btn('All (3)').listeners.click();
  await settle();
  assert.match(words(), /What do you want to preview\?/);
  closeAll();
});

test('B1: with a pick, Preview opens that sheet at once with its first line, and starts it', async () => {
  const calls = serve({ ...CANDIDATES, picked: IDS.web });
  const pv = createPreview({ id: 'c1', put() {} });
  await settle(); // the button read its state first, as in a browser
  await pv.open();
  await settle();
  assert.doesNotMatch(words(), /What do you want to preview/);
  assert.match(words(), /^shop-web · Next\.js \| All \(3\)/);
  assert.deepEqual(posts(calls).map(([, u, b]) => [u, b]), [['/api/preview/start', { chat: 'c1', at: IDS.web }]]);
  const sub = byClass(byClass(document.body, 'sheet').at(-1), 'sheet-sub');
  assert.equal(sub.length, 0, 'the first line names it: no subtitle that says it again');
  closeAll();
});

test('B1: one candidate: the press opens its sheet and starts, as today (no list, no first line, no at)', async () => {
  const one = { ...CANDIDATES, list: [CANDIDATES.list[0]] };
  const calls = serve(one);
  await createPreview({ id: 'c1', put() {} }).open();
  await settle();
  assert.doesNotMatch(words(), /What do you want to preview|All \(/);
  assert.deepEqual(posts(calls).map(([, u, b]) => [u, b]), [['/api/preview/start', { chat: 'c1' }]]);
  assert.ok(calls.some(([m, u]) => m === 'GET' && u === '/api/preview?chat=c1'));
  closeAll();
});
