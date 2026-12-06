// The new computer's own chats, their names and its archived list stay when it takes a move: the moved ones are added
// (merged by id, the moved record wins, a name only one side has is kept). After the confirm, after the chat feature's
// re-read of the swap, after a restart (a new load), and after a move back (they go with it to the old computer).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { expectStatus, fullMove, moveWorld } from './world.mjs';

const OWN = '44444444-4444-4444-8444-444444444444';
const OWN_ARCH = '55555555-5555-4555-8555-555555555555';
const BOTH = '66666666-6666-4666-8666-666666666666';
const worlds = [];
test.after(() => worlds.forEach((w) => w.cleanup()));
const { loadConfig } = await import('../../src/config.mjs');
const { chatFeature } = await import('../../src/chat/feature.mjs');

const st = (c, n) => path.join(c.home, '.state', n);
const read = (c, n, d) => {
  try {
    return JSON.parse(fs.readFileSync(st(c, n), 'utf8'));
  } catch {
    return d;
  }
};

/** gamma's own chat, archived chat and names before the move; alpha has a chat with the same id (BOTH), its own way. */
function seedGamma(W) {
  const { A, N } = W;
  N.use();
  const proj = path.join(N.home, 'Workspace', 'own');
  fs.mkdirSync(proj, { recursive: true });
  fs.mkdirSync(path.join(N.home, '.state'), { recursive: true });
  const rec = (id, more = {}) => ({ id, cwd: proj, profile: 'work', at: 1, ...more });
  fs.writeFileSync(st(N, 'chats.json'), JSON.stringify([rec(OWN, { title: 'Gamma own' }), rec(BOTH, { title: 'Gamma name of both' })]));
  fs.writeFileSync(st(N, 'chat-archived.json'), JSON.stringify([{ id: OWN_ARCH, cwd: proj, conversationId: OWN_ARCH, title: 'Gamma archived', tool: 'claude', profile: 'work', at: 2 }]));
  fs.writeFileSync(st(N, 'session-names.json'), JSON.stringify({ [OWN]: { title: 'Named on gamma', size: 1 }, [BOTH]: { title: 'Gamma said', size: 1 } }));
  A.use();
  const chats = read(A, 'chats.json', []);
  fs.writeFileSync(st(A, 'chats.json'), JSON.stringify([...chats, { id: BOTH, cwd: path.join(A.home, 'Workspace'), profile: 'work', at: 3 }]));
  fs.writeFileSync(st(A, 'session-names.json'), JSON.stringify({ [BOTH]: { title: 'Alpha said', size: 2 } }));
  return proj;
}

function featureOf(c) {
  c.use();
  class HttpError extends Error {}
  const f = chatFeature({ HttpError, config: () => loadConfig(), readJson: async () => ({}), backend: { list: async () => [] }, caller: () => 'page' }, { file: st(c, 'chats.json') });
  const get = async (url) => {
    c.use();
    const r = f.routes.find(([m, re]) => m === 'GET' && re.test(url));
    return r[2]({ headers: {} }, r[1].exec(url), new URLSearchParams(), null);
  };
  return { f, chats: async () => (await get('/api/chats')).chats.map((x) => x.chatId), archived: async () => (await get('/api/chats/archived')).list.map((x) => x.conversationId) };
}

test('gamma keeps its own chats, names and archived list after Make this my hub, the re-read and a restart', async () => {
  const W = await moveWorld('hmove-own-chats');
  worlds.push(W);
  seedGamma(W);
  const live = featureOf(W.N);
  test.after(() => live.f.close());
  assert.ok((await live.chats()).includes(OWN), 'listed before the move');
  await fullMove(W);
  W.N.use();
  const ids = read(W.N, 'chats.json', []).map((r) => r.id);
  for (const id of [OWN, BOTH, 'c1', 'c2', 'c3']) assert.ok(ids.includes(id), `chats.json holds ${id}: ${ids}`);
  assert.equal(ids.filter((x) => x === BOTH).length, 1, 'one record per id');
  assert.equal(read(W.N, 'chats.json', []).find((r) => r.id === BOTH).cwd, path.join(W.N.home, 'Workspace'), 'the moved record wins');
  assert.equal(read(W.N, 'chats.json', []).find((r) => r.id === BOTH).title, 'Gamma name of both', 'a name only gamma had is kept');
  assert.deepEqual(read(W.N, 'chat-archived.json', []).map((x) => x.conversationId), [OWN_ARCH]);
  const names = read(W.N, 'session-names.json', {});
  assert.equal(names[OWN].title, 'Named on gamma');
  assert.equal(names[BOTH].title, 'Alpha said', 'the moved name wins');
  assert.ok((await live.chats()).includes(OWN), 'still listed after the re-read of the swap');
  assert.ok(read(W.N, 'chats.json', []).some((r) => r.id === OWN), 'the re-read wrote it back');
  assert.deepEqual(await live.archived(), [OWN_ARCH]);
  const again = featureOf(W.N);
  test.after(() => again.f.close());
  const listed = await again.chats();
  assert.ok(listed.includes(OWN) && listed.includes(BOTH), `listed after a restart: ${listed}`);
  assert.deepEqual(await again.archived(), [OWN_ARCH]);
});

test('a move back carries gamma own chats, names and archived list to alpha with the moved ones', async () => {
  const W = await moveWorld('hmove-own-chats-back');
  worlds.push(W);
  seedGamma(W);
  await fullMove(W);
  // As backWorld: alpha's token on gamma is the back right.
  const { thisComputer } = await import('../../src/workspace/computer.mjs');
  W.A.use();
  W.A.id = thisComputer().id;
  W.N.use();
  const { saveConfig } = await import('../../src/config.mjs');
  const T = await import('../../src/machines/tokens.mjs');
  const id = 'b'.repeat(12);
  const s = loadConfig().server || {};
  saveConfig({ server: { ...s, tokens: [...(s.tokens || []), { id, hash: 'f'.repeat(64), name: 'alpha', hub: true }] } });
  T.backRight({ id, label: 'alpha', aid: W.A.id, now: W.clock.t });
  W.callTokenId = id;
  expectStatus(await W.page(W.A, 'POST', '/api/move/undo', {}), 200, 'undo');
  expectStatus(await W.page(W.N, 'POST', '/api/move/back', { typed: 'alpha' }), 200, 'press');
  await W.tickOf(W.A);
  W.A.use();
  const ids = read(W.A, 'chats.json', []).map((r) => r.id);
  for (const x of [OWN, BOTH, 'c1', 'c2', 'c3']) assert.ok(ids.includes(x), `alpha holds ${x}: ${ids}`);
  assert.deepEqual(read(W.A, 'chat-archived.json', []).map((x) => x.conversationId), [OWN_ARCH]);
  assert.equal(read(W.A, 'session-names.json', {})[OWN].title, 'Named on gamma');
  assert.deepEqual(read(W.N, 'chats.json', []), [], 'gamma keeps no chat after it handed back');
});

test('a corrupt moved chats.json, chat-archived.json and session-names.json count as empty: the confirm goes on with gamma own', async () => {
  const W = await moveWorld('hmove-own-chats-corrupt');
  worlds.push(W);
  seedGamma(W);
  W.A.use();
  for (const n of ['chats.json', 'chat-archived.json', 'session-names.json']) fs.writeFileSync(st(W.A, n), '{ not json');
  await fullMove(W);
  W.N.use();
  const ids = read(W.N, 'chats.json', null);
  assert.ok(Array.isArray(ids) && ids.some((r) => r.id === OWN), `gamma own chat stays: ${JSON.stringify(ids)}`);
  assert.deepEqual(read(W.N, 'chat-archived.json', null).map((x) => x.conversationId), [OWN_ARCH]);
  assert.equal(read(W.N, 'session-names.json', {})[OWN].title, 'Named on gamma');
  const live = featureOf(W.N);
  test.after(() => live.f.close());
  assert.ok((await live.chats()).includes(OWN), 'listed after the confirm');
});

test('the merged archived list is newest first and cut at the archived module own limit', async () => {
  const { mergeRecords } = await import('../../src/move/confirm.mjs');
  const { ARCHIVED_MAX } = await import('../../src/chat/archived.mjs');
  const e = (n, at) => ({ conversationId: `c${n}`, cwd: '/w', at });
  const mine = Array.from({ length: ARCHIVED_MAX }, (_, i) => e(i, 1000 + i));
  const theirs = [e('new', 5000), e(0, 4000), e('old', 1)];
  const out = mergeRecords('conversationId', mine, theirs);
  assert.equal(out.length, ARCHIVED_MAX);
  assert.deepEqual(out.slice(0, 3).map((x) => x.conversationId), ['cnew', 'c0', `c${ARCHIVED_MAX - 1}`]);
  for (let i = 1; i < out.length; i++) assert.ok(out[i - 1].at >= out[i].at, `newest first at ${i}`);
  assert.ok(!out.some((x) => x.conversationId === 'cold'), 'the oldest is cut');
});
