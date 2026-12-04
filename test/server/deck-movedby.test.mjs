// TIAACTS-8 moved-by: a session Tia or Auto mode moved says so on its Home card ("Tia moved it to Key K"), until the
// next move. The deck keeps who moved it (deck.mjs move { by }), the list sends it, the card says it; a move by hand
// says nothing. Auto mode's move passes 'auto' (watcher.mjs); the Operator's own passes 'tia' (server.mjs session.move).
import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { sandbox } from './helpers.mjs';
import { texts } from '../chat/fakedom.mjs';

const box = sandbox('deck-movedby');
test.after(() => box.cleanup());
globalThis.window = globalThis.window || { addEventListener() {} };
globalThis.location = globalThis.location || { hash: '#/', pathname: '/', protocol: 'http:', hostname: 'localhost', origin: 'http://localhost', href: '' };
globalThis.localStorage = globalThis.localStorage || { getItem: () => null, setItem() {}, removeItem() {} };
globalThis.matchMedia = globalThis.matchMedia || (() => ({ matches: false, addEventListener() {} }));
const { Deck } = await import('../../src/server/deck.mjs');
const { createRun, updateRun } = await import('../../src/runs.mjs');
const { writeProfile } = await import('../../src/profiles.mjs');
const { Watcher } = await import('../../src/server/watcher.mjs');
const { sessionCard, movedByLine } = await import('../../web/sessionitem.js');

writeProfile('plana', { label: 'Plan A' });
writeProfile('keyk', { label: 'Key K', env: { ANTHROPIC_API_KEY: 'made-up-0123456789abcdef' } });
const TERM = 'pty-0123456789ab';
const cwd = path.join(box.workspace, 'app');

// A deck whose move is stood in at its end (respawn): the run record then names the new provider, as the new launcher's does.
function rig() {
  const { file, run } = createRun({ profile: 'plana', cwd, conversation: '5c1e7a9d-3b2f-4d8e-a6c4-9e0b1f2d3a47' });
  updateRun(file, { termId: TERM, status: 'waiting', sessionId: '5c1e7a9d-3b2f-4d8e-a6c4-9e0b1f2d3a47' });
  const term = { id: TERM, session: 'app', pid: process.pid, cwd, attached: false, created: 1, activity: 1, command: 'node', active: true };
  const deck = new Deck({ backend: { list: async () => [term], capture: async () => '' }, config: () => ({}), profiles: () => [{ name: 'plana', label: 'Plan A' }, { name: 'keyk', label: 'Key K' }] });
  deck.respawn = async () => { updateRun(file, { profile: 'keyk' }); return null; };
  return { deck, term, run: { ...run, runId: path.basename(file, '.json'), termId: TERM, sessionId: '5c1e7a9d-3b2f-4d8e-a6c4-9e0b1f2d3a47' }, file };
}

test('TIAACTS-8 moved-by: a move of Tia\'s is sent with the session and the card says "Tia moved it to Key K"', async () => {
  const { deck, term, run } = rig();
  await deck.move(term, run, 'keyk', { by: 'tia' });
  const [card] = await deck.list();
  assert.equal(card.movedBy.by, 'tia');
  assert.equal(movedByLine(card), 'Tia moved it to Key K.');
  assert.match(texts(sessionCard(card, [], () => {}, false)).join(' '), /Tia moved it to Key K\./);
});

test('TIAACTS-8 moved-by: a move by hand says nothing, and clears the line of an earlier move', async () => {
  const { deck, term, run, file } = rig();
  await deck.move(term, run, 'keyk', { by: 'auto' });
  assert.equal(movedByLine((await deck.list())[0]), 'Auto mode moved it to Key K.');
  updateRun(file, { profile: 'plana' });
  deck.respawn = async () => { updateRun(file, { profile: 'keyk' }); return null; };
  deck.movedFrom.clear();
  await deck.move(term, { ...run, profile: 'plana' }, 'keyk');
  const [card] = await deck.list();
  assert.equal(card.movedBy, undefined);
  assert.equal(movedByLine(card), null);
});

test('TIAACTS-8 moved-by: Auto mode\'s move is told to the deck as Auto mode\'s', async () => {
  const calls = [];
  let cards = [{ name: 'p', kind: 'claude', status: 'working', profile: { name: 'sub' }, sessionId: 's1', cwd: '/w', canSwitch: true, limit: null, runId: 'r1' }];
  let now = 0;
  const w = new Watcher({
    cards: async () => cards,
    deck: { find: async () => ({ term: { id: '%1' }, run: { runId: 'r1' } }), move: async (term, r, to, o) => calls.push([to, o && o.by]), sendToTool: async () => {} },
    auto: { getAutoSwitch: () => ({ enabled: true, prompt: 'continue', order: ['sub', 'api'] }), nextProfile: () => 'api', markLimited: () => {}, parseResets: () => null },
    settings: () => ({}), now: () => now, log: () => {}, send: async () => {},
  });
  await w.tick();
  cards = [{ ...cards[0], status: 'waiting', limit: { text: "You've hit your limit" } }];
  now = 1000;
  await w.tick();
  now = 22_000;
  await w.tick();
  assert.deepEqual(calls, [['api', 'auto']]);
});
