// B4 of the preview lane (docs/PREVIEW.md "How it starts"): today's form "How do I start it?", grown: the command, the
// settings that carry the address, the steps before the start, the health path, a sign-in hint and the data; Save and
// start keeps it (POST /api/preview/recipe) and starts; Forget and detect again drops it. Painted from P0's fixtures.
import assert from 'node:assert/strict';
import test from 'node:test';
import { FakeElement, byClass, texts } from './fakedom.mjs';
import { VIEWS } from '../preview/fixtures/views.mjs';

FakeElement.prototype.showModal = function showModal() { this.open = true; };
FakeElement.prototype.close = function close() { this.open = false; if (this.listeners.close) this.listeners.close(); };
globalThis.location ||= { hash: '', search: '', pathname: '/' };
const { createPreview } = await import('../../web/chat/preview.js');

function serve(view) {
  const calls = [];
  globalThis.fetch = async (url, init = {}) => {
    const body = init.body ? JSON.parse(init.body) : undefined;
    const u = String(url);
    calls.push([init.method || 'GET', u, body]);
    const data = u.startsWith('/api/preview/candidates') ? { show: true, list: [] } : u.startsWith('/api/preview/devices') ? { mobile: false }
      : u === '/api/preview/recipe' ? { recipe: {} } : u === '/api/preview/start' ? VIEWS.app : u.startsWith('/api/preview?') ? view : {};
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
const field = (cls) => byClass(sheet(), cls)[0];
const type = (cls, text) => {
  const f = field(cls);
  f.value = text;
  if (f.listeners.input) f.listeners.input();
};
const ask = async (view) => {
  const calls = serve(view);
  await createPreview({ id: 'f1', put() {} }).open();
  await settle();
  return calls;
};

test('B4: the form says each field and what it does', async () => {
  await ask({ ...VIEWS.none, needCommand: true });
  const w = words();
  assert.match(w, /Type the command that starts your site\. Hoprig remembers it for this project\./);
  assert.match(w, /Command/);
  assert.match(w, /It gets a free port in PORT\. If the command takes the port as an option, write \{port\}\./);
  assert.match(w, /Tell the app its address as \| Names of its settings, such as SITE_URL\. Hoprig sets them for the program it starts; your files stay as they are\./);
  assert.match(w, /Before the start \| A command per line\. node_modules: npm install runs only while that folder is missing\./);
  assert.match(w, /Health path \| Hoprig gives you the link once this path answers\./);
  assert.match(w, /Sign-in hint \| Shown beside the link, such as a demo account\. Never a real password\./);
  assert.doesNotMatch(w, /^Data|\| Data \|/, 'an app that names no database has no Data choice');
  assert.ok(btn('Save and start'));
  assert.ok(btn('Forget and detect again'));
  closeAll();
});

test('B4: only a command: Save and start starts it as today (the command kept, no recipe)', async () => {
  const calls = await ask({ ...VIEWS.none, needCommand: true });
  type('pv-cmd', 'npm run dev');
  btn('Save and start').listeners.click();
  await settle();
  assert.deepEqual(posts(calls).at(-1), ['/api/preview/start', { chat: 'f1', command: ['npm', 'run', 'dev'] }]);
  assert.equal(posts(calls).filter(([u]) => u === '/api/preview/recipe').length, 0);
  closeAll();
});

test('B4: more than a command: Save and start keeps the recipe, then starts', async () => {
  const calls = await ask({ ...VIEWS.none, needCommand: true });
  type('pv-cmd', 'npm run dev -- -p {port}');
  type('pv-env', 'SITE_URL, NEXTAUTH_URL');
  type('pv-setup', 'npm ci\n\nnpm run db:seed\n');
  type('pv-health', '/health');
  type('pv-signin', 'demo@example.com / demo');
  btn('Save and start').listeners.click();
  await settle();
  assert.deepEqual(posts(calls).slice(-2), [
    ['/api/preview/recipe', { chat: 'f1', recipe: { run: ['npm', 'run', 'dev', '--', '-p', '{port}'], addressEnv: ['SITE_URL', 'NEXTAUTH_URL'], setup: [['npm', 'ci'], ['npm', 'run', 'db:seed']], health: '/health', signin: 'demo@example.com / demo' } }],
    ['/api/preview/start', { chat: 'f1', command: ['npm', 'run', 'dev', '--', '-p', '{port}'] }],
  ]);
  closeAll();
});

test('B4: an app that names a database: the Data choice, demo data first; the app\'s own says what it means', async () => {
  const calls = await ask({ ...VIEWS.none, needCommand: true, data: { kind: 'file', name: 'shop-web.json', say: 'DATA_OWN', steps: [] } });
  assert.match(words(), /Data \| A database of the preview's own \(demo data\) \| The database the app's files name/);
  assert.doesNotMatch(words(), /The preview then shows and changes that data/);
  const real = byClass(sheet(), 'pv-data').find((x) => x.value === 'real');
  real.listeners.change();
  await settle();
  assert.match(words(), /The preview then shows and changes that data\. Choose it only for data that may be seen and changed\./);
  type('pv-cmd', 'npm run dev');
  btn('Save and start').listeners.click();
  await settle();
  assert.deepEqual(posts(calls).slice(-2)[0], ['/api/preview/recipe', { chat: 'f1', recipe: { run: ['npm', 'run', 'dev'], data: 'real' } }]);
  closeAll();
});

test('B4: Forget and detect again drops his recipe and reads the state again', async () => {
  const calls = await ask({ ...VIEWS.none, needCommand: true });
  btn('Forget and detect again').listeners.click();
  await settle();
  assert.deepEqual(posts(calls).at(-1), ['/api/preview/recipe', { chat: 'f1', recipe: null }]);
  closeAll();
});

test('B4: Edit how it starts opens the form with what the preview has now', async () => {
  serve(VIEWS.live);
  await createPreview({ id: 'f1', put() {} }).open();
  await settle();
  byClass(byClass(sheet(), 'pv-details')[0], 'btn').find((b) => texts(b).join('') === 'Edit how it starts').listeners.click();
  await settle();
  assert.equal(field('pv-cmd').value, 'npm run dev -- -p 7440 -H 127.0.0.1');
  assert.equal(field('pv-env').value, 'SITE_URL');
  closeAll();
});

test('a chat on another computer sends every preview call to that computer (/m/<name>/...)', async () => {
  const calls = [];
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url);
    calls.push(u);
    const tail = u.replace(/^\/m\/bee/, '');
    const data = tail.startsWith('/api/preview/candidates') ? { show: true, list: [] } : tail.startsWith('/api/preview/devices') ? { mobile: false } : tail.startsWith('/api/preview?') ? VIEWS.none : {};
    return { ok: true, status: 200, json: async () => data };
  };
  await createPreview({ id: 'f2', put() {}, machine: 'bee' }).open();
  await settle();
  const pv = calls.filter((u) => u.includes('/api/preview'));
  assert.ok(pv.length >= 2, pv.join(' '));
  for (const u of pv) assert.match(u, /^\/m\/bee\/api\/preview/, u);
  closeAll();
});
