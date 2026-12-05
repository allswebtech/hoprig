// The "3 queued" badge on Home's session cards: the sessions list carries each coding session's queue size
// (src/server/deck.mjs `queued`, `queuePaused`, read from the automations' own queue file), and the badge is drawn from
// the card (web/automation.js). Home then asks nothing of its own for it: no /api/automation while it sits idle.
import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { sandbox } from '../server/helpers.mjs';
import { byClass, texts } from '../chat/fakedom.mjs';

const box = sandbox('queue-badge');
globalThis.window = globalThis.window || { addEventListener() {}, removeEventListener() {} };
globalThis.location = globalThis.location || { hash: '#/', pathname: '/', protocol: 'http:', hostname: 'localhost', origin: 'http://localhost', href: '' };
globalThis.localStorage = globalThis.localStorage || { getItem: () => null, setItem() {}, removeItem() {} };
globalThis.matchMedia = globalThis.matchMedia || (() => ({ matches: false, addEventListener() {} }));

// Every request the page makes, by path; the sessions list is answered with what `listed` holds.
const asked = [];
let listed = [];
globalThis.fetch = async (u) => {
  const p = String(u).split('?')[0];
  asked.push(p);
  const body = p === '/api/machines/sessions' ? { machines: [{ machine: null, sessions: listed }] } : { error: 'no such route' };
  const status = p === '/api/machines/sessions' ? 200 : 404;
  return { ok: status === 200, status, headers: { get: () => null }, json: async () => body, text: async () => JSON.stringify(body) };
};
// The store polls every 3 s by its own timer: those end with the test.
const slow = new Set();
const realTimeout = globalThis.setTimeout;
globalThis.setTimeout = (fn, ms, ...rest) => {
  const t = realTimeout(fn, ms, ...rest);
  if (ms >= 1000) slow.add(t);
  return t;
};
test.after(() => {
  for (const t of slow) clearTimeout(t);
  box.cleanup();
});

const { Deck } = await import('../../src/server/deck.mjs');
const { createRun, updateRun } = await import('../../src/runs.mjs');
const { stateDir } = await import('../../src/paths.mjs');
const { createStore } = await import('../../src/automation/store.mjs');
const queue = await import('../../src/automation/queue.mjs');
const { sessionCard } = await import('../../web/sessionitem.js');
await import('../../web/automation.js');
const { store } = await import('../../web/store.js');

const cwd = path.join(box.workspace, 'shop');
const TERMS = { alpha: 'pty-0123456789aa', beta: 'pty-0123456789bb', gamma: 'pty-0123456789cc' };
for (const [name, id] of Object.entries(TERMS)) {
  const { file } = createRun({ profile: 'plana', cwd });
  updateRun(file, { termId: id, status: 'working' });
  TERMS[name] = { id, session: name, pid: process.pid, cwd, attached: false, created: 1, activity: 1, command: 'node', active: true };
}
const deck = new Deck({ backend: { list: async () => Object.values(TERMS), capture: async () => '' }, config: () => ({}), profiles: () => [{ name: 'plana', label: 'Plan A' }] });

// The queues as the automations write them (src/automation/index.mjs enqueue and pause): their own store, their own file.
const auto = createStore(path.join(stateDir(), 'automation'));
let n = 0;
const enqueue = (name, text) => auto.update('queue', {}, (all) => ({ ...all, [name]: queue.add(all[name], text, { now: Date.now(), id: `q${++n}` }) }));
for (const t of ['first job', 'second job', 'third job']) enqueue('alpha', t);
for (const t of ['tests', 'docs']) enqueue('beta', t);
auto.update('queue', {}, (all) => ({ ...all, beta: queue.pause(all.beta, true) }));

const badgeText = (card) => byClass(sessionCard(card, [], () => {}, false), 'badge').map((b) => texts(b).join('').trim()).filter((t) => /queued/.test(t));

test('each coding session card carries its queue size, and its badge says it from the card', async () => {
  const cards = await deck.list();
  const by = Object.fromEntries(cards.map((c) => [c.name, c]));
  assert.equal(by.alpha.queued, 3);
  assert.equal(by.alpha.queuePaused, undefined, 'a queue that runs: no paused mark');
  assert.deepEqual([by.beta.queued, by.beta.queuePaused], [2, true]);
  assert.equal(by.gamma.queued, undefined, 'nothing queued: nothing on the card');

  const before = asked.length;
  assert.deepEqual(badgeText({ ...by.alpha, machine: null }), ['3 queued'], 'drawn at once, from the card');
  assert.deepEqual(badgeText({ ...by.beta, machine: null }), ['2 queued · paused']);
  assert.deepEqual(badgeText({ ...by.gamma, machine: null }), []);
  assert.deepEqual(badgeText({ ...by.alpha, machine: 'laptop', machineLabel: 'Laptop', queued: 4 }), ['4 queued'], 'another computer\'s card: the same, from its own card');
  assert.deepEqual(asked.slice(before), [], 'drawing the badges asks nothing');
});

test('Home idle for 40 s: the sessions list is polled, /api/automation never', async () => {
  const cards = await deck.list();
  listed = cards;
  const realNow = Date.now;
  let ahead = 0;
  Date.now = () => realNow() + ahead;
  try {
    // Home draws the cards, then the store polls; the clock moves 3 s per poll (the store's own pace while seen).
    const drawn = cards.map((c) => sessionCard({ ...c, machine: null, machineLabel: 'This computer' }, [], () => {}, false));
    assert.ok(drawn.length === 3);
    const off = store.subscribe(() => {});
    for (let i = 0; i < 14; i++) {
      ahead += 3000;
      await store.refresh();
    }
    off();
  } finally {
    Date.now = realNow;
  }
  assert.ok(ahead >= 40_000, `${ahead / 1000} s on the clock`);
  assert.ok(asked.filter((p) => p === '/api/machines/sessions').length >= 14, 'the store polled the sessions list');
  assert.deepEqual(asked.filter((p) => /\/api\/automation/.test(p)), [], 'no queue poll of its own');
});
