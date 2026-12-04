// B3 of the preview lane (docs/PREVIEW.md "Demo data"): a start that asks first shows one block per need (set-up, demo
// data, a program already in the folder, a small computer) and starts only on his press, with `ok: [kinds]`.
// Painted from P0's fixtures (NEED_VIEWS).
import assert from 'node:assert/strict';
import test from 'node:test';
import { FakeElement, byClass, texts } from './fakedom.mjs';
import { ALL, IDS, NEED_VIEWS, NEEDS, VIEWS } from '../preview/fixtures/views.mjs';

FakeElement.prototype.showModal = function showModal() { this.open = true; };
FakeElement.prototype.close = function close() { this.open = false; if (this.listeners.close) this.listeners.close(); };
globalThis.location ||= { hash: '', search: '', pathname: '/' };
const { createPreview } = await import('../../web/chat/preview.js');
const { DATA_WORDS, needLines } = await import('../../web/chat/previewwords.js');

function serve(view) {
  const calls = [];
  globalThis.fetch = async (url, init = {}) => {
    const body = init.body ? JSON.parse(init.body) : undefined;
    const u = String(url);
    calls.push([init.method || 'GET', u, body]);
    const data = u.startsWith('/api/preview/candidates') ? { show: true, list: [] } : u.startsWith('/api/preview/devices') ? { mobile: false }
      : u === '/api/previews' ? ALL : u === '/api/previews/stop' ? ALL
        : u === '/api/preview/start' ? (body.ok ? VIEWS.app : view) : u.startsWith('/api/preview?') ? view : {};
    return { ok: true, status: 200, json: async () => data };
  };
  return calls;
}
const settle = async () => { for (let i = 0; i < 8; i++) await new Promise((r) => setImmediate(r)); };
const sheet = () => byClass(document.body, 'pv').at(-1);
const words = () => texts(sheet()).join(' | ');
const btn = (label) => byClass(sheet(), 'btn').find((b) => texts(b).join('') === label);
const closeAll = () => { for (const d of byClass(document.body, 'sheet')) d.close(); };
const posts = (calls) => calls.filter(([m]) => m === 'POST').map(([, u, b]) => [u, b]);
const opened = async (view, put = () => {}) => {
  const calls = serve(view);
  await createPreview({ id: 'n1', put }).open();
  await settle();
  return calls;
};

test('B3: the data lines, each in its own words', () => {
  assert.equal(DATA_WORDS.DATA_OWN(NEEDS.data), 'Demo data: the preview gets a database of its own (shop_preview), filled by: npm run db:seed. The app\'s own database is not touched.');
  assert.equal(DATA_WORDS.DATA_EMPTY({ name: 'shop_preview' }), 'The preview gets an empty database of its own (shop_preview). This repository has no demo-data script Hoprig knows.');
  assert.equal(DATA_WORDS.DATA_MAKE({ name: 'shop_preview' }), 'Hoprig cannot make the preview\'s database on this computer. Make a database named shop_preview, then press Start.');
  assert.equal(DATA_WORDS.DATA_REMOTE({ key: 'DATABASE_URL', file: '.env' }), 'This app\'s database is not on this computer (DATABASE_URL in .env). A preview never uses it by itself. Give the app a local database with demo data: the chat can set that up.');
  assert.equal(DATA_WORDS.DATA_NONE(), 'This app names no database, so there is nothing to set up.');
  assert.equal(DATA_WORDS.DATA_AGAIN({ name: 'shop_preview' }), 'Drop the database shop_preview yourself, then press Start: Hoprig makes and fills it again.');
  assert.deepEqual(needLines(NEEDS.stray), ['A program already runs in this folder: node, port 3000, not started by Hoprig.']);
  assert.deepEqual(needLines(NEEDS.small), ['This computer has 4 processors, and shop-admin is running.']);
});

test('B3: set-up first: what runs and where, and Set up and start answers with ok setup', async () => {
  const calls = await opened(NEED_VIEWS.setup);
  assert.match(words(), /Before the first start, Hoprig runs this in code\/shop-web: \| npm ci \| This can take some minutes\./);
  assert.equal(posts(calls).length, 1, 'the first press asked; nothing more ran');
  btn('Set up and start').listeners.click();
  await settle();
  assert.deepEqual(posts(calls).at(-1), ['/api/preview/start', { chat: 'n1', ok: ['setup'] }]);
  closeAll();
});

test('B3: demo data: the line, Start answers with ok data; with no seed, Ask the chat to add demo data fills the box only', async () => {
  const calls = await opened(NEED_VIEWS.data);
  assert.match(words(), /Demo data: the preview gets a database of its own \(shop_preview\), filled by: npm run db:seed\./);
  btn('Start').listeners.click();
  await settle();
  assert.deepEqual(posts(calls).at(-1), ['/api/preview/start', { chat: 'n1', ok: ['data'] }]);
  closeAll();
  const put = [];
  const empty = await opened({ ...VIEWS.none, needs: [{ kind: 'data', say: 'DATA_EMPTY', name: 'shop_preview', steps: [] }] }, (t) => put.push(t));
  btn('Ask the chat to add demo data').listeners.click();
  assert.deepEqual(put, ['Please add demo data for a preview of shop-web: a seed script, and a local database if it has none.']);
  assert.equal(posts(empty).length, 1, 'only the first press');
  closeAll();
  const remote = await opened({ ...VIEWS.none, needs: [{ kind: 'data', say: 'DATA_REMOTE', key: 'DATABASE_URL', file: '.env' }] });
  assert.match(words(), /not on this computer \(DATABASE_URL in \.env\)/);
  assert.equal(!!btn('Start'), false, 'a remote database: no start');
  assert.equal(posts(remote).length, 1);
  closeAll();
});

test('B3: a program already in the folder: Stop it and start answers with ok stray; Not now closes', async () => {
  const calls = await opened(NEED_VIEWS.stray);
  assert.match(words(), /A program already runs in this folder: node, port 3000, not started by Hoprig\./);
  assert.ok(btn('Not now'));
  btn('Stop it and start').listeners.click();
  await settle();
  assert.deepEqual(posts(calls).at(-1), ['/api/preview/start', { chat: 'n1', ok: ['stray'] }]);
  closeAll();
});

test('B3: a small computer: Start both answers with ok small; Stop the other and start stops it first', async () => {
  let calls = await opened(NEED_VIEWS.small);
  assert.match(words(), /This computer has 4 processors, and shop-admin is running\./);
  btn('Start both').listeners.click();
  await settle();
  assert.deepEqual(posts(calls).at(-1), ['/api/preview/start', { chat: 'n1', ok: ['small'] }]);
  closeAll();
  calls = await opened(NEED_VIEWS.small);
  btn('Stop shop-admin and start').listeners.click();
  await settle();
  assert.deepEqual(posts(calls).slice(-2), [['/api/previews/stop', { at: IDS.admin }], ['/api/preview/start', { chat: 'n1', ok: ['small'] }]]);
  closeAll();
});

test('B3: a start that asks first never starts again by itself, and today\'s start sends no ok', async () => {
  const calls = await opened(VIEWS.none);
  assert.deepEqual(posts(calls), [['/api/preview/start', { chat: 'n1' }]]);
  closeAll();
});
