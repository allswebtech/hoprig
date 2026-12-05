// Amendment 1 of the preview lane, part 2: a chat never keeps a preview out of sight. Closing (archiving) a chat whose
// preview runs asks once "Its preview is still running. Stop it too?"; deleting it stops its preview and says so; Home
// has one quiet line while at least one preview runs, which opens All previews. Painted from P0's fixtures (ALL).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { FakeElement, byClass, texts } from './fakedom.mjs';
import { ALL, IDS } from '../preview/fixtures/views.mjs';

FakeElement.prototype.showModal = function showModal() { this.open = true; };
FakeElement.prototype.close = function close() { this.open = false; if (this.listeners.close) this.listeners.close(); };
globalThis.location ||= { hash: '', search: '', pathname: '/' };
const { closePreviews, deletePreviews, homeLine } = await import('../../web/chat/previewlist.js');
const { runningLine } = await import('../../web/chat/previewwords.js');

let all = ALL;
const calls = [];
globalThis.fetch = async (url, init = {}) => {
  const body = init.body ? JSON.parse(init.body) : undefined;
  const u = String(url);
  calls.push([init.method || 'GET', u, body]);
  const data = u === '/api/previews' ? all : u === '/api/previews/stop' ? { list: [] } : {};
  return { ok: true, status: 200, json: async () => data };
};
const settle = async () => { for (let i = 0; i < 8; i++) await new Promise((r) => setImmediate(r)); };
const sheet = () => byClass(document.body, 'sheet').at(-1);
const btn = (label) => byClass(sheet(), 'btn').find((b) => texts(b).join('') === label);
const posts = () => calls.filter(([m]) => m === 'POST').map(([, u, b]) => [u, b]);

test('close: a chat whose preview runs asks once; Stop it stops it, Keep it running leaves it', async () => {
  let r = closePreviews('c_made_up_1');
  await settle();
  assert.match(texts(sheet()).join(' | '), /Its preview is still running\. Stop it too\?/);
  btn('Stop it').listeners.click();
  assert.equal(await r, 'stop');
  await settle();
  assert.deepEqual(posts().at(-1), ['/api/previews/stop', { at: IDS.web }]);
  const before = posts().length;
  r = closePreviews('c_made_up_1');
  await settle();
  btn('Keep it running').listeners.click();
  assert.equal(await r, 'keep');
  assert.equal(posts().length, before, 'nothing stopped');
});

test('close: a chat with no running preview asks nothing; closing the question cancels the archive', async () => {
  const n = byClass(document.body, 'sheet').filter((d) => d.open).length;
  assert.equal(await closePreviews('c_made_up_2'), true, 'its preview failed: nothing runs');
  assert.equal(byClass(document.body, 'sheet').filter((d) => d.open).length, n);
  const r = closePreviews('c_made_up_1');
  await settle();
  sheet().close();
  assert.equal(await r, false);
});

test('delete: its running preview is stopped, and the words say so', async () => {
  assert.equal(await deletePreviews('c_made_up_1'), 'Its preview was stopped too.');
  assert.deepEqual(posts().at(-1), ['/api/previews/stop', { at: IDS.web }]);
  assert.equal(await deletePreviews('c_made_up_2'), '');
});

test('Home: one quiet line while at least one preview runs, which opens All previews; none while none runs', async () => {
  assert.equal(runningLine(1), '1 preview is running');
  assert.equal(runningLine(2), '2 previews are running');
  const el = homeLine();
  await settle();
  assert.equal(texts(el).join(''), '2 previews are running');
  byClass(el, 'pv-homeline')[0].listeners.click();
  await settle();
  assert.match(texts(sheet()).join(' | '), /^Previews/);
  all = { list: [ALL.list[2]] };
  const none = homeLine();
  await settle();
  assert.equal(texts(none).join(''), '');
  all = ALL;
});

test('Home left before its line looked again (a chat opened within 15 s): the line does not ask every 15 s for the life of the tab', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const el = homeLine();
  document.body.append(el);
  await settle();
  el.remove(); // the next page took Home's place
  const asked = () => calls.filter(([m, u]) => m === 'GET' && u === '/api/previews').length;
  const before = asked();
  for (let i = 0; i < 40; i++) { // ten minutes
    t.mock.timers.tick(15_000);
    await settle();
  }
  assert.ok(asked() - before <= 10, `asked ${asked() - before} times in the ten minutes after Home was left`);
});

test('Archive asks in the one archive function (the session menu and a row of the list), Delete stops; Home shows the line', () => {
  const side = fs.readFileSync(new URL('../../web/chat/sidebar.js', import.meta.url), 'utf8');
  assert.match(side, /const previews = await closePreviews\(chatId\);\n\s*if \(!previews\) return false;/);
  assert.match(side, /previews === 'keep' \? \{ keepPreviews: true \} : \{\}/, 'Keep it running reaches the close');
  const page = fs.readFileSync(new URL('../../web/chat/page.js', import.meta.url), 'utf8');
  assert.match(page, /const said = await deletePreviews\(id\);/);
  const home = fs.readFileSync(new URL('../../web/home.js', import.meta.url), 'utf8');
  assert.match(home, /homeLine\(\)/);
});
