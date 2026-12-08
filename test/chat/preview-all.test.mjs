// Amendment 1 of the preview lane, part 2 (docs/PREVIEW.md "All previews"): one sheet lists every preview of this
// computer, whatever chat started it (also one whose chat is gone, and one that failed), with Open, Copy link, QR,
// Restart and Stop per row and Stop all while two or more run. It opens from the last entry of every Preview sheet,
// "All previews (N)". Painted from P0's fixtures (ALL).
import assert from 'node:assert/strict';
import test from 'node:test';
import { FakeElement, byClass, texts } from './fakedom.mjs';
import { ALL, IDS, VIEWS } from '../preview/fixtures/views.mjs';

FakeElement.prototype.showModal = function showModal() { this.open = true; };
FakeElement.prototype.close = function close() { this.open = false; if (this.listeners.close) this.listeners.close(); };
globalThis.location ||= { hash: '', search: '', pathname: '/' };
const { allPreviews } = await import('../../web/chat/previewlist.js');
const { createPreview } = await import('../../web/chat/preview.js');
const { allEntry, stopAllAsk } = await import('../../web/chat/previewwords.js');

let all = ALL;
const calls = [];
globalThis.fetch = async (url, init = {}) => {
  const body = init.body ? JSON.parse(init.body) : undefined;
  const u = String(url);
  calls.push([init.method || 'GET', u, body]);
  const data = u === '/api/previews' ? all : u === '/api/previews/stop' || u === '/api/previews/stop-all' ? { stopped: 2, list: [] }
    : u.startsWith('/api/preview/candidates') ? { show: true, list: [] } : u.startsWith('/api/preview/devices') ? { mobile: false }
      : u.startsWith('/api/preview?') ? VIEWS.live : u === '/api/preview/restart' ? VIEWS.app : {};
  return { ok: true, status: 200, json: async () => data };
};
const settle = async () => { for (let i = 0; i < 8; i++) await new Promise((r) => setImmediate(r)); };
const sheet = () => byClass(document.body, 'sheet').at(-1);
const words = () => texts(sheet()).join(' | ');
const btns = (el, label) => byClass(el, 'btn').filter((b) => texts(b).join('') === label);
const closeAll = () => { for (const d of byClass(document.body, 'sheet')) d.close(); };
const posts = () => calls.filter(([m]) => m === 'POST').map(([, u, b]) => [u, b]);
const rowOf = (name) => byClass(sheet(), 'pv-allrow').find((r) => texts(r).join(' ').includes(name));

test('Previews: the words of the entry and of Stop all', () => {
  assert.equal(allEntry(3), 'All previews (3)');
  assert.equal(stopAllAsk(2), 'Stop all 2 previews?');
});

test('Previews: every preview with its project and folder, state, link, chat; a failed one with its last lines', async () => {
  allPreviews();
  await settle();
  const w = words();
  assert.match(w, /shop-web · Next\.js \| shop · code\/shop-web \| Live/);
  assert.match(w, /https:\/\/quiet-fox-example\.trycloudflare\.com\/ \| Anyone who has this link can open it\. \| It stops by itself after 2 hours without a visit\./);
  assert.match(w, /Orders page/);
  assert.match(w, /shop-admin · Vite \| shop · code\/shop-admin \| Starting…/);
  assert.match(w, /No chat/, 'one whose chat is gone');
  assert.match(w, /shop-app · Flutter app \| shop · code\/shop-app \| Did not start \| Nothing answered on port 7442 within 3 minutes\. \| Launching lib\/main\.dart/);
  assert.equal(byClass(sheet(), 'pv-all').length, 0, 'the class of All (n) colours a link: not the list\'s');
  const web = rowOf('shop-web');
  for (const b of ['Open', 'Copy link', 'QR', 'Restart', 'Stop']) assert.equal(btns(web, b).length, 1, b);
  const chat = byClass(web, 'pv-allchat')[0];
  assert.equal(chat.attrs.href, '#/chat/c_made_up_1');
  assert.equal(btns(rowOf('shop-admin'), 'Open').length, 0, 'no link before it answers');
  closeAll();
});

test('Previews: Stop of one row, by its id', async () => {
  allPreviews();
  await settle();
  btns(rowOf('shop-web'), 'Stop')[0].listeners.click();
  await settle();
  assert.deepEqual(posts().at(-1), ['/api/previews/stop', { at: IDS.web }]);
  closeAll();
});

test('Previews: Stop all while two or more run asks once, then stops them all', async () => {
  allPreviews();
  await settle();
  btns(sheet(), 'Stop all')[0].listeners.click();
  await settle();
  assert.match(words(), /Stop all 2 previews\?/);
  btns(sheet(), 'Stop all')[0].listeners.click();
  await settle();
  assert.deepEqual(posts().at(-1), ['/api/previews/stop-all', {}]);
  closeAll();
  all = { list: [ALL.list[0], ALL.list[2]] };
  allPreviews();
  await settle();
  assert.equal(btns(sheet(), 'Stop all').length, 0, 'one runs: no Stop all');
  closeAll();
  all = ALL;
});

test('Previews: the last entry of a Preview sheet is All previews (N), which opens the list', async () => {
  await createPreview({ id: 'a1', put() {} }).open();
  await settle();
  const entry = btns(byClass(document.body, 'pv').at(-1), 'All previews (3)')[0];
  assert.ok(entry, texts(byClass(document.body, 'pv').at(-1)).join(' | '));
  entry.listeners.click();
  await settle();
  assert.match(words(), /^Previews/);
  closeAll();
});

test('a private row of another computer: Open is its sign-in link; with none, its one line and no Open', async () => {
  const was = all;
  all = { list: [
    { id: 'aaaaaaaaaaaa', at: 'aaaaaaaaaaaa', name: 'far-site', project: 'far', state: 'running', address: 'http://localhost:40001/', open: '/preview/go/box-aaaaaaaaaaaa-l', public: false, chat: 'c1' },
    { id: 'bbbbbbbbbbbb', at: 'bbbbbbbbbbbb', name: 'away-site', project: 'away', state: 'running', address: null, open: null, need: { kind: 'away', words: 'This computer is not linked by SSH, so its preview opens only on its own dashboard. You can still Check it.', press: null }, public: false, chat: 'c2' },
  ] };
  try {
    allPreviews();
    await settle();
    const open = btns(rowOf('far-site'), 'Open');
    assert.equal(open.length, 1);
    assert.equal(open[0].attrs.href, '/preview/go/box-aaaaaaaaaaaa-l', 'the sign-in link, not the bare address');
    const away = rowOf('away-site');
    assert.equal(btns(away, 'Open').length, 0, 'no dead link');
    assert.match(texts(away).join(' | '), /not linked by SSH, so its preview opens only on its own dashboard/);
    closeAll();
  } finally {
    all = was;
  }
});

test('a failed row has Remove, which clears it (its program and tunnel ended already)', async () => {
  all = { list: [{ ...ALL.list[2] }] };
  void allPreviews(); // the sheet stays open
  await settle();
  const row = rowOf('shop-app');
  assert.ok(row, 'the failed row is listed');
  assert.equal(btns(row, 'Stop').length, 0);
  btns(row, 'Remove')[0].listeners.click();
  await settle();
  assert.deepEqual(posts().at(-1), ['/api/previews/stop', { at: IDS.app }]);
  closeAll();
  all = ALL;
});
