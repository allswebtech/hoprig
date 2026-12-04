// TIAACTS-8 counts: a start that lasts over two minutes runs nothing (the coding tool waits at a question of its own on
// its screen). Home, the counts of Needs you (badges, the App's list, the desktop bar) and the session page read one
// state for it (web/lib.js stateOf): "Not started yet", under Needs you.
import assert from 'node:assert/strict';
import test from 'node:test';
import '../chat/fakedom.mjs';

globalThis.window = globalThis.window || { addEventListener() {} };
globalThis.location = globalThis.location || { hash: '#/', pathname: '/', protocol: 'http:', hostname: 'localhost', origin: 'http://localhost', href: '' };
globalThis.localStorage = globalThis.localStorage || { getItem: () => null, setItem() {}, removeItem() {} };
globalThis.matchMedia = globalThis.matchMedia || (() => ({ matches: false, addEventListener() {} }));
const { stateOf, needsYou } = await import('../../web/lib.js');
const { groupOf, homeGroupOf } = await import('../../web/home.js');

const base = { name: 'app', kind: 'claude', tool: 'claude', profile: { name: 'keyk', label: 'Key K' }, cwd: '/w/projects/app' };

test('TIAACTS-8 counts: a long start is Not started yet under Needs you, for the badge, Home and the session page alike', () => {
  const held = { ...base, status: 'starting', statusAt: Date.now() - 15 * 60_000 };
  const st = stateOf(held);
  assert.equal(st.key, 'attention');
  assert.equal(st.text, 'Not started yet');
  assert.equal(needsYou(held), true, 'the badge counts it');
  assert.equal(groupOf(held), 'needs');
  assert.equal(homeGroupOf(held), 'needs');
});

test('TIAACTS-8 counts: a fresh start, a failed one and one stopped on purpose keep their own state', () => {
  const now = Date.now();
  const fresh = { ...base, status: 'starting', statusAt: now - 20_000 };
  assert.equal(stateOf(fresh).text, 'Starting');
  assert.equal(needsYou(fresh), false);
  assert.equal(groupOf(fresh), 'working');
  assert.equal(stateOf({ ...base, status: 'starting', statusAt: now - 15 * 60_000, startFailed: true }).key, 'failed');
  assert.equal(stateOf({ ...base, status: 'starting', statusAt: now - 15 * 60_000, startStopped: true }).text, 'Starting');
  assert.equal(stateOf({ ...base, status: 'starting' }).text, 'Starting', 'no time: no long start');
});

test('TIAACTS-8 counts: the card of a long start has no second answer line, its own page says where to answer', async () => {
  const { permissionActions } = await import('../../web/lib.js');
  const { texts } = await import('../chat/fakedom.mjs');
  const held = { ...base, status: 'starting', statusAt: Date.now() - 15 * 60_000 };
  assert.equal(permissionActions(held, () => {}), null);
  assert.match(texts(permissionActions(held, () => {}, { here: true })).join(' '), /Answer in the terminal below\./);
});
