// B5 of the preview lane (docs/PREVIEW.md "From a chat"): the cards of the chat's tool preview. The ask card before a
// start (preview-ask: Start it, Not now, the tick), its end (preview-ask-closed), and the live card (preview-card) that
// reads GET /api/preview with `at` and says the state as the sheet does. Painted from P0's fixtures.
import assert from 'node:assert/strict';
import test from 'node:test';
import { FakeElement, byClass, texts } from './fakedom.mjs';
import { IDS, NEEDS, PHONE, VIEWS } from '../preview/fixtures/views.mjs';

FakeElement.prototype.showModal = function showModal() { this.open = true; };
FakeElement.prototype.close = function close() { this.open = false; if (this.listeners.close) this.listeners.close(); };
globalThis.location ||= { hash: '', search: '', pathname: '/' };
const { previewEvent } = await import('../../web/chat/previewcard.js');

let view = VIEWS.live;
const calls = [];
globalThis.fetch = async (url, init = {}) => {
  const body = init.body ? JSON.parse(init.body) : undefined;
  const u = String(url);
  calls.push([init.method || 'GET', u, body]);
  const data = u === '/api/preview/phone' ? { ...PHONE, qr: ['1010', '0101', '1010', '0101'] } : u.startsWith('/api/preview?') ? view : u === '/api/preview/start' ? VIEWS.app : u === '/api/preview/stop' ? VIEWS.stopped : {};
  return { ok: true, status: 200, json: async () => data };
};
const settle = async () => { for (let i = 0; i < 8; i++) await new Promise((r) => setImmediate(r)); };
const said = (el) => texts(el).join(' | ');
const btn = (el, label) => byClass(el, 'btn').find((b) => texts(b).join('') === label);
const posts = () => calls.filter(([m]) => m === 'POST').map(([, u, b]) => [u, b]);
const ctx = (put = () => {}) => ({ chat: '/api/chats/c1', cwd: '/made/up/shop', put });
const ASK = { kind: 'preview-ask', id: 'p_0a1b2c3d4e', at: IDS.web, name: 'shop-web', label: 'Next.js', rel: 'code/shop-web', run: 'npm run dev -- -p {port}', needs: [NEEDS.setup, NEEDS.data], address: 'temporary' };

test('B5: the ask card says what starts, where, what runs first, who opens the link and the data, with Start it and Not now', async () => {
  const el = previewEvent(ASK, ctx());
  const w = said(el);
  assert.match(w, /^Start a preview\? \| shop-web \(Next\.js\) in code\/shop-web \| Hoprig will run: npm run dev -- -p \{port\} \| First: npm ci/);
  assert.match(w, /It gets a temporary https address\. Anyone who has this link can open it\./);
  assert.match(w, /Demo data: the preview gets a database of its own \(shop_preview\), filled by: npm run db:seed\./);
  assert.match(w, /Do not ask again for previews of this project/);
  btn(el, 'Start it').listeners.click();
  await settle();
  assert.deepEqual(posts().at(-1), ['/api/chat-preview/p_0a1b2c3d4e/answer', { start: true, ok: ['setup', 'data'], standing: false }]);
  const no = previewEvent(ASK, ctx());
  btn(no, 'Not now').listeners.click();
  await settle();
  assert.deepEqual(posts().at(-1), ['/api/chat-preview/p_0a1b2c3d4e/answer', { start: false }]);
});

test('B5: the address line of the ask card, per address', () => {
  assert.match(said(previewEvent({ ...ASK, address: 'host', host: 'shop-web.preview.example.com' }, ctx())), /It gets the address shop-web\.preview\.example\.com\. Only you can open it\./);
  assert.match(said(previewEvent({ ...ASK, address: 'local' }, ctx())), /It opens on this computer only\./);
});

test('B5: the tick gives a standing yes with the start', async () => {
  const el = previewEvent({ ...ASK, needs: [] }, ctx());
  const tick = byClass(el, 'pv-tick')[0];
  tick.checked = true;
  btn(el, 'Start it').listeners.click();
  await settle();
  assert.deepEqual(posts().at(-1), ['/api/chat-preview/p_0a1b2c3d4e/answer', { start: true, ok: [], standing: true }]);
});

test('B5: a closed question says how it ended', () => {
  assert.equal(said(previewEvent({ kind: 'preview-ask-closed', id: ASK.id, text: 'Not started.' }, ctx())), 'Not started.');
  assert.equal(said(previewEvent({ kind: 'preview-ask-closed', id: ASK.id, text: 'Replaced by a newer question.' }, ctx())), 'Replaced by a newer question.');
});

test('B5: the live card reads its preview with at, and shows the link, who opens it, Open, On my phone, Stop', async () => {
  view = VIEWS.live;
  const el = previewEvent({ kind: 'preview-card', id: 'p_1a1b2c3d4e', at: IDS.web, name: 'shop-web' }, ctx());
  await settle();
  assert.ok(calls.some(([m, u]) => m === 'GET' && u === `/api/preview?chat=c1&at=${IDS.web}`));
  const w = said(el);
  assert.match(w, /^shop-web · preview \| Ready/);
  assert.match(w, /https:\/\/quiet-fox-example\.trycloudflare\.com\/ \| Anyone who has this link can open it\. \| It stops by itself after 2 hours without a visit\./);
  for (const b of ['Open', 'On my phone', 'Stop']) assert.ok(btn(el, b), b);
  btn(el, 'On my phone').listeners.click();
  await settle();
  assert.equal(byClass(el, 'pv-qr').length, 1);
  btn(el, 'Stop').listeners.click();
  await settle();
  assert.deepEqual(posts().at(-1), ['/api/preview/stop', { chat: 'c1', at: IDS.web }]);
  assert.match(said(el), /Stopped\. \| Start again/);
});

test('B5: the live card while it starts has no address; failed: the reason, its last lines, Ask the chat to fix it', async () => {
  view = VIEWS.answer;
  const el = previewEvent({ kind: 'preview-card', id: 'p_2a1b2c3d4e', at: IDS.web, name: 'shop-web' }, ctx());
  await settle();
  assert.match(said(el), /Starting… \| The site answers here\. Waiting for the address to answer…/);
  assert.equal(!!btn(el, 'Open'), false);
  assert.doesNotMatch(said(el), /trycloudflare/);
  view = VIEWS.failed;
  const put = [];
  const bad = previewEvent({ kind: 'preview-card', id: 'p_3a1b2c3d4e', at: IDS.web, name: 'shop-web' }, ctx((t) => put.push(t)));
  await settle();
  assert.match(said(bad), /It did not start \| The address did not answer within 90 s\. \| 2026-12-04T10:01:30Z ERR failed to connect to the edge/);
  btn(bad, 'Ask the chat to fix it').listeners.click();
  assert.match(put[0], /^The preview of this project did not start/);
  btn(bad, 'Start again').listeners.click();
  await settle();
  assert.deepEqual(posts().at(-1), ['/api/preview/start', { chat: 'c1', at: IDS.web }]);
});

test('a live card that saw its preview stop still looks again: started from the sheet, it says Ready', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  view = VIEWS.stopped;
  const el = previewEvent({ kind: 'preview-card', id: 'p_1a2b3c4d5e', at: IDS.web, name: 'shop-web' }, ctx());
  document.body.append(el); // on the page: it keeps looking
  await settle();
  assert.match(said(el), /Stopped/);
  view = VIEWS.live;
  t.mock.timers.tick(15_000);
  await settle();
  assert.match(said(el), /Ready/);
  assert.ok(btn(el, 'Open'));
  el.remove();
});

test('Stop pressed while the card looks again: the look that left before the press does not draw it running again', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  view = VIEWS.live;
  const el = previewEvent({ kind: 'preview-card', id: 'p_5a4b3c2d1e', at: IDS.web, name: 'shop-web' }, ctx());
  document.body.append(el);
  await settle();
  assert.match(said(el), /Ready/);
  const real = globalThis.fetch;
  let release = null;
  globalThis.fetch = (url, init = {}) => (String(url).startsWith('/api/preview?')
    ? new Promise((r) => { release = () => r({ ok: true, status: 200, json: async () => VIEWS.live }); })
    : real(url, init));
  try {
    t.mock.timers.tick(5000); // the card looks again; its answer is on the way
    await settle();
    assert.ok(release, 'a look is asked');
    btn(el, 'Stop').listeners.click();
    await settle();
    assert.match(said(el), /Stopped\./);
    release(); // the look's answer, from before the stop, comes now
    await settle();
    assert.match(said(el), /Stopped\./, 'the stop stays on the card');
    assert.equal(!!btn(el, 'Open'), false, 'no Open for a preview that was stopped');
  } finally {
    globalThis.fetch = real;
    el.remove();
  }
});

test('an answered ask card loses its presses and says how it ended; a closed one without its card is a note', () => {
  const card = previewEvent({ ...ASK, id: 'p_9a8b7c6d5e' }, ctx());
  document.body.append(card);
  assert.ok(btn(card, 'Start it'));
  assert.equal(previewEvent({ kind: 'preview-ask-closed', id: 'p_9a8b7c6d5e', outcome: 'yes' }, ctx()), null, 'no second element');
  assert.equal(!!btn(card, 'Start it'), false);
  assert.equal(!!btn(card, 'Not now'), false);
  assert.match(said(card), /Started\./);
  const no = previewEvent({ ...ASK, id: 'p_1f2e3d4c5b' }, ctx());
  document.body.append(no);
  previewEvent({ kind: 'preview-ask-closed', id: 'p_1f2e3d4c5b', outcome: 'no', text: 'Not started.' }, ctx());
  assert.match(said(no), /Not started\./);
  assert.equal(!!btn(no, 'Not now'), false);
  card.remove();
  no.remove();
  assert.match(said(previewEvent({ kind: 'preview-ask-closed', id: 'p_0000000000', outcome: 'replaced', text: 'Replaced by a newer question.' }, ctx())), /Replaced/);
});
