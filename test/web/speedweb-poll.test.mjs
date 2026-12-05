// The page's polls ask "has it changed?" (W1, W2 of the speed lane): the sessions list is asked with the ETag of the
// list the page holds, and a 304 (nothing changed) keeps that list and still tells every view, so the page is as
// fresh as before at a few hundred bytes. Stand-in answers only.
import assert from 'node:assert/strict';
import test from 'node:test';

globalThis.window = globalThis;
const docListeners = {};
globalThis.document = { addEventListener: (k, fn) => ((docListeners[k] ||= []).push(fn)), visibilityState: 'visible', title: '' };
const asked = []; // each request, with the way to answer it
globalThis.fetch = (url, o = {}) => new Promise((resolve) => asked.push({ url, tag: (o.headers || {})['If-None-Match'] || null, answer: (status, body, etag) => resolve({
  ok: status >= 200 && status < 300, status, headers: { get: (k) => (k.toLowerCase() === 'etag' ? etag || null : null) }, json: async () => body,
}) }));
const slow = new Set();
const realTimeout = globalThis.setTimeout;
globalThis.setTimeout = (fn, ms, ...rest) => {
  const t = realTimeout(fn, ms, ...rest);
  if (ms >= 1000) slow.add(t);
  return t;
};
test.after(() => {
  for (const t of slow) clearTimeout(t);
});
const until = async (what, fn, ms = 1000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (fn()) return;
    await new Promise((r) => realTimeout(r, 5));
  }
  throw new Error(`timed out waiting for ${what}`);
};
const list = (status) => ({ machines: [{ machine: null, sessions: [{ name: 'web', kind: 'claude', status }] }] });

test('W1: the sessions list is asked with the ETag the page holds; a 304 keeps the list and tells the views', async () => {
  const { store } = await import('../../web/store.js');
  const seen = [];
  store.subscribe((d) => d && seen.push(d.sessions[0].status));
  await until('the first look', () => asked.length === 1);
  assert.equal(asked[0].url, '/api/machines/sessions');
  assert.equal(asked[0].tag, null, 'nothing held yet: nothing to compare with');
  asked.shift().answer(200, list('waiting'), '"t1"');
  await until('its answer', () => seen.length === 1);

  const look = store.refresh();
  await until('the second look', () => asked.length === 1);
  assert.equal(asked[0].tag, '"t1"', 'the second look names the list the page holds');
  const before = store.readAt;
  asked.shift().answer(304, undefined, '"t1"');
  await look;
  assert.deepEqual(seen, ['waiting', 'waiting'], 'unchanged: the views hear it, with the same list');
  assert.equal(store.error, null);
  assert.ok(store.readAt >= before, 'it counts as a fresh look');

  const third = store.refresh();
  await until('the third look', () => asked.length === 1);
  assert.equal(asked[0].tag, '"t1"');
  asked.shift().answer(200, list('working'), '"t2"');
  await third;
  assert.equal(store.data.sessions[0].status, 'working', 'a changed list is taken');
  const fourth = store.refresh();
  await until('the fourth look', () => asked.length === 1);
  assert.equal(asked[0].tag, '"t2"', 'with the new ETag from then on');
  asked.shift().answer(304, undefined, '"t2"');
  await fourth;
  assert.equal(store.data.sessions[0].status, 'working');
});

test('W2: a poll runs at once, then every ms while seen, 5 × ms while hidden, and at once when seen again', async () => {
  const { every, pollDelay } = await import('../../web/store.js');
  assert.equal(pollDelay(8000), 8000);
  document.visibilityState = 'hidden';
  assert.equal(pollDelay(8000), 40000, 'a hidden tab asks five times less often');
  let runs = 0;
  const stop = every(() => runs++, 40);
  assert.equal(runs, 1, 'the first look at once');
  await new Promise((r) => realTimeout(r, 120));
  assert.equal(runs, 1, 'hidden: 200 ms between looks, none yet');
  document.visibilityState = 'visible';
  for (const fn of docListeners.visibilitychange || []) fn();
  await new Promise((r) => realTimeout(r, 10));
  assert.ok(runs >= 2, 'seen again: a look at once');
  const at = runs;
  await new Promise((r) => realTimeout(r, 150));
  assert.ok(runs >= at + 2, `seen: every 40 ms (${runs - at} looks in 150 ms)`);
  stop();
  const end = runs;
  await new Promise((r) => realTimeout(r, 100));
  assert.equal(runs, end, 'stopped: no more looks');
});

test('W2: an unchanged answer of another poll is a 304 too, and a failed one goes through api() as before', async () => {
  const { askChanged } = await import('../../web/lib.js');
  // The store's own poll may ask meanwhile (the tab was seen again above): only the assistant's asks are taken here.
  const mine = () => asked.findIndex((a) => a.url === '/api/assistant');
  const take = () => asked.splice(mine(), 1)[0];
  const first = askChanged('/api/assistant', null);
  await until('the ask', () => mine() >= 0);
  take().answer(200, { enabled: true, cards: [1] }, 'W/"a"');
  const r1 = await first;
  assert.deepEqual([r1.same, r1.held.tag, r1.data.cards.length], [false, 'W/"a"', 1]);
  const second = askChanged('/api/assistant', r1.held);
  await until('the second ask', () => mine() >= 0);
  assert.equal(asked[mine()].tag, 'W/"a"');
  take().answer(304, undefined, 'W/"a"');
  const r2 = await second;
  assert.deepEqual([r2.same, r2.data.cards.length], [true, 1]);
  r2.data.cards.push(2);
  assert.equal(r1.held.data.cards.length, 1, 'each answer is its own copy');
  const third = askChanged('/api/assistant', r2.held);
  await until('the third ask', () => mine() >= 0);
  take().answer(503, { error: 'down' });
  await until('asked again through api()', () => mine() >= 0);
  take().answer(503, { error: 'down' });
  await assert.rejects(third, /down/i);
});

test('W2: Tia and the Operator poll through every() and askChanged(), no setInterval of their own; the queue badges poll nothing', async () => {
  const fs = await import('node:fs');
  const read = (f) => fs.readFileSync(new URL(`../../web/${f}`, import.meta.url), 'utf8');
  const tia = read('tia.js');
  assert.match(tia, /every\(pollOverview, 8000\)/);
  assert.doesNotMatch(tia, /setInterval\(pollOverview/);
  assert.match(tia, /askChanged\(A, overviewHeld\)/);
  const op = read('operator.js');
  assert.match(op, /every\(pollCount, 30_000\)/);
  assert.doesNotMatch(op, /setInterval\(pollCount/);
  assert.match(op, /askChanged\(`\$\{A\}\/attention`, held\)/);
  // The queue badge is drawn from the session card (test/web/queue-badge.test.mjs): no ask of its own.
  assert.doesNotMatch(read('automation.js'), /askChanged\(/);
});
