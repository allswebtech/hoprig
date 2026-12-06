// The switch on the linked computer: N's token in, the old hub's token out, in ONE write. At every instant at most one hub
// token works there; a stop between the claim and the write leaves the old hub alone; a computer that follows is never
// commanded by the new hub before its swap.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { followWorld } from './world.mjs';

const w = await followWorld('swap');
const { A, B, N } = w;
test.after(() => w.cleanup());
const F = await import('../../src/machines/follow.mjs');
const Gr = await import('../../src/machines/grants.mjs');
const T = await import('../../src/machines/tokens.mjs');
const J = await import('../../src/machines/join.mjs');
const { loadConfig, saveConfig } = await import('../../src/config.mjs');
const { configFile } = await import('../../src/paths.mjs');

const URL_N = 'https://nova.example.com';
const bodyFor = (epoch = 1) => {
  N.use();
  const grant = Gr.issueGrant({ to: { label: 'beta', id: B.id }, epoch });
  A.use();
  const body = F.makeNotice({ to: { label: 'nova', id: N.id, url: URL_N }, target: { label: 'beta', id: B.id }, epoch, grant });
  B.use(); // the notice arrives at beta
  return body;
};
/** beta with the old hub's token (hub-marked, as one made by an SSH add or a pairing code). */
const freshB = () => {
  B.use();
  saveConfig({ server: { tokens: [] }, follow: { epoch: 0, hub: null } });
  fs.rmSync(J.joinedFile(), { force: true });
  return T.createToken('alpha', { hub: true });
};
const working = (tokens) => Object.entries(tokens).filter(([, t]) => T.verifyToken(t)).map(([n]) => n);

test('after the swap exactly one hub token works: the new hub, never the old one, and the epoch moved with it', async () => {
  const oldTok = freshB();
  let newToken = null;
  const seen = [];
  const claim = async ({ made }) => {
    newToken = made.token;
    seen.push(['at claim', working({ old: oldTok.token, nova: made.token })]);
    return null;
  };
  const r = await F.applyNotice(bodyFor(), { dir: B.ws, callerTokenId: oldTok.id, claim, beforeSwap: ({ made }) => void seen.push(['before swap', working({ old: oldTok.token, nova: made.token })]) });
  assert.equal(r.following, true);
  assert.deepEqual(seen, [['at claim', ['old']], ['before swap', ['old']]], 'until the write only the old hub works, though nova already holds its token');
  assert.deepEqual(working({ old: oldTok.token, nova: newToken }), ['nova']);
  assert.equal(loadConfig().follow.epoch, 1);
  assert.deepEqual(loadConfig().follow.hub, { label: 'nova', id: N.id });
  assert.equal(T.listTokens().find((t) => t.name === 'nova').hub, true, 'the new hub keeps the mark the old one had');
});

test('at every write of config.json at most one of the two tokens verifies (a loop of verifyToken across the swap)', async () => {
  const oldTok = freshB();
  let newToken = null;
  const states = [];
  const real = fs.renameSync;
  fs.renameSync = function patched(from, to, ...rest) {
    const isConfig = String(to) === configFile();
    if (isConfig && newToken) states.push(working({ old: oldTok.token, nova: newToken }));
    const r = real.call(this, from, to, ...rest);
    if (isConfig && newToken) states.push(working({ old: oldTok.token, nova: newToken }));
    return r;
  };
  try {
    await F.applyNotice(bodyFor(), { dir: B.ws, callerTokenId: oldTok.id, claim: async ({ made }) => ((newToken = made.token), null) });
  } finally {
    fs.renameSync = real;
  }
  assert.ok(states.length >= 2, 'the writes were seen');
  for (const s of states) assert.ok(s.length <= 1, `two hubs worked at once: ${s}`);
  assert.deepEqual(states.at(-1), ['nova']);
  assert.deepEqual(states[0], ['old'], 'the write that matters changes both in one step: old before, new after');
});

test('a stop between the claim and the write leaves the old hub alone, and nothing of the new one is kept', async () => {
  const oldTok = freshB();
  let newToken = null;
  const boom = new Error('killed');
  await assert.rejects(F.applyNotice(bodyFor(), { dir: B.ws, callerTokenId: oldTok.id, claim: async ({ made }) => ((newToken = made.token), null), beforeSwap: () => { throw boom; } }), (e) => e === boom);
  assert.deepEqual(working({ old: oldTok.token, nova: newToken }), ['old']);
  assert.equal(loadConfig().follow.epoch, 0, 'the epoch did not move');
  // The same, with the write of config.json itself failing, after the joined entry was saved: the entry is dropped by the keeper.
  const real = fs.renameSync;
  const entry = { id: 'a1b2c3d4e5f6', via: 'link', url: URL_N, secret: `ccl_${'x'.repeat(43)}`, tokenId: 'ffffffffffff', name: 'nova-box', hubLabel: 'nova', joined: Date.now() };
  fs.renameSync = function patched(from, to, ...rest) {
    if (String(to) === configFile() && String(from).includes('.tmp')) throw boom;
    return real.call(this, from, to, ...rest);
  };
  try {
    await assert.rejects(F.applyNotice(bodyFor(), { dir: B.ws, callerTokenId: oldTok.id, claim: async ({ made }) => ((newToken = made.token), { ...entry, tokenId: made.id }) }), (e) => e === boom);
  } finally {
    fs.renameSync = real;
  }
  assert.deepEqual(working({ old: oldTok.token, nova: newToken }), ['old']);
  const keeper = new J.JoinKeeper();
  assert.deepEqual(keeper.sync(), [], 'the keeper forgets an entry whose token is not stored: nothing dials nova');
  assert.deepEqual(J.loadJoined(), []);
  keeper.close();
});

test('nova commands no computer before that computer swapped: the token it holds opens nothing until then', async () => {
  const oldTok = freshB();
  let heldByNova = null;
  await F.applyNotice(bodyFor(), { dir: B.ws, callerTokenId: oldTok.id, claim: async ({ made }) => ((heldByNova = made.token), null), beforeSwap: ({ made }) => assert.equal(T.verifyToken(made.token), null, 'at beta nova token is nothing yet') });
  assert.ok(T.verifyToken(heldByNova), 'it works after the swap');
});

test('a notice that is refused changes nothing and the old hub keeps working', async () => {
  const oldTok = freshB();
  const body = bodyFor();
  await assert.rejects(F.applyNotice({ ...body, sig: 'AAAA' }, { dir: B.ws, callerTokenId: oldTok.id, claim: async () => assert.fail('no claim for a refused notice') }), (e) => e.code === 'notice-signature');
  assert.deepEqual(working({ old: oldTok.token }), ['old']);
});

test('nova that cannot be claimed leaves beta as it was, and a claim refused by nova is reported', async () => {
  const oldTok = freshB();
  await assert.rejects(F.applyNotice(bodyFor(), { dir: B.ws, callerTokenId: oldTok.id, claim: async () => { throw Object.assign(new Error('this grant was used already'), { code: 'grant-used', status: 403 }); } }), (e) => e.code === 'grant-used' && e.status === 403);
  assert.deepEqual(working({ old: oldTok.token }), ['old']);
  assert.equal(loadConfig().follow.epoch, 0);
});
