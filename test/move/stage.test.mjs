// A move up to the card: who may ask, the receiver's key from the brain only, the parts checked before one byte is
// written, and Discard bringing the receiver back byte for byte. Two made-up computers (world.mjs).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { MARK, moveWorld } from './world.mjs';
import { SKIP, makeParts, sampleEntries, treeHash } from './helpers.mjs';

const W = await moveWorld('hmove-stage');
const { A, N } = W;
test.after(() => W.cleanup());
const stageOf = () => {
  N.use();
  return path.join(N.home, '.state', 'move-in');
};
test.beforeEach(async () => {
  await W.page(N, 'POST', '/api/move/discard', {});
  A.use();
  (await import('../../src/move/send.mjs')).writeOutgoing(null);
});
const nHash = () => treeHash(N.home, SKIP);
const expectN = async () => (await W.hub(N, 'POST', '/api/move/expect', { from: 'alpha' })).json;

const COOKIE_ROUTES = [['POST', '/api/move/look'], ['POST', '/api/move/start'], ['POST', '/api/move/undo'], ['GET', '/api/move/state'], ['POST', '/api/move/confirm'], ['POST', '/api/move/discard'], ['POST', '/api/move/back']];
const HUB_ROUTES = [['POST', '/api/move/expect'], ['POST', '/api/move/receive'], ['GET', '/api/move/peer'], ['POST', '/api/move/handedover']];

test('the owner-page routes refuse Tia, a token and a hub token', async () => {
  for (const [m, u] of COOKIE_ROUTES) {
    for (const [who, call] of [['Tia', () => W.tia(A, m, u, {})], ['a token', () => W.token(A, m, u, {})], ['the hub token', () => W.hub(A, m, u, {})], ['a bearer header', () => W.page(A, m, u, {}, { headers: { authorization: 'Bearer hop_x' } })]]) {
      const r = await call();
      assert.equal(r.status, 403, `${m} ${u} as ${who}: ${JSON.stringify(r)}`);
    }
  }
});

test('the hub routes refuse the page, Tia and a token that is not the hub\'s', async () => {
  for (const [m, u] of HUB_ROUTES) {
    for (const [who, call] of [['his page', () => W.page(N, m, u, {})], ['Tia', () => W.tia(N, m, u, {})], ['another token', () => W.token(N, m, u, {})]]) {
      const r = await call();
      assert.equal(r.status, 403, `${m} ${u} as ${who}: ${JSON.stringify(r)}`);
    }
  }
});

test('a hub token can stage but never confirm or discard', async () => {
  for (const u of ['/api/move/confirm', '/api/move/discard']) assert.equal((await W.hub(N, 'POST', u, {})).status, 403);
});

test('start needs the receiver\'s name typed, a linked computer, and one marked as his own', async () => {
  const look = (await W.page(A, 'POST', '/api/move/look', {})).json;
  assert.equal((await W.page(A, 'POST', '/api/move/start', { to: 'gamma', seen: look.seen })).status, 400, 'no typed name');
  assert.equal((await W.page(A, 'POST', '/api/move/start', { to: 'gamma', typed: 'gam', seen: look.seen })).status, 400, 'a wrong name');
  assert.equal((await W.page(A, 'POST', '/api/move/start', { to: 'nobody', typed: 'nobody', seen: look.seen })).status, 404);
  const own = await W.page(A, 'POST', '/api/move/start', { to: 'delta', typed: 'delta', seen: look.seen });
  assert.equal(own.status, 403, 'a computer marked not his own can never be the receiver');
  assert.equal(own.json.code, 'not-own');
  assert.equal(fs.existsSync(path.join(stageOf(), 'stage')), false, 'nothing was sent');
});

test('a receiver marked not mine refuses to take a move', async () => {
  N.use();
  const { loadConfig, saveConfig } = await import('../../src/config.mjs');
  const c = loadConfig().computer;
  saveConfig({ computer: { ...c, notMine: true } });
  const r = await W.hub(N, 'POST', '/api/move/expect', { from: 'alpha' });
  assert.equal(r.status, 403);
  assert.equal(r.json.code, 'not-own');
  N.use();
  const { notMine, ...rest } = c;
  void notMine;
  saveConfig({ computer: rest });
  assert.equal((await W.hub(N, 'POST', '/api/move/expect', { from: 'alpha' })).status, 200);
});

test('the receiver\'s key is the brain\'s: none there blocks, a changed one blocks until Trust, the link cannot put one in', async () => {
  const brainFile = path.join(A.brain, 'computers', 'gamma.json');
  const good = fs.readFileSync(brainFile, 'utf8');
  const look = (await W.page(A, 'POST', '/api/move/look', {})).json;
  const go = () => W.page(A, 'POST', '/api/move/start', { to: 'gamma', typed: 'gamma', seen: look.seen });
  // no key in the brain
  const j = JSON.parse(good);
  const { keys, ...bare } = j;
  void keys;
  fs.writeFileSync(brainFile, `${JSON.stringify(bare, null, 2)}\n`);
  let r = await go();
  assert.equal(r.status, 409);
  assert.equal(r.json.code, 'key-unknown');
  assert.match(r.json.error, /has no transfer key in your AI brain yet/);
  // the link answers with a key of its own: it is not used
  fs.writeFileSync(brainFile, good);
  const crypto = await import('node:crypto');
  const pub = (k) => crypto.generateKeyPairSync(k).publicKey.export({ format: 'der', type: 'spki' }).toString('base64');
  W.mitm = (json) => ({ ...json, keys: { x25519: pub('x25519'), ed25519: pub('ed25519') } });
  W.sent = [];
  r = await go();
  W.mitm = null;
  assert.equal(r.status, 200, JSON.stringify(r));
  assert.ok(W.sent.length >= 1, 'the parts went to the receiver');
  assert.equal((await W.page(N, 'GET', '/api/move/state')).json.incoming.status, 'staged', 'sealed to the brain\'s key: the real receiver could open it');
  assert.equal((await W.page(N, 'POST', '/api/move/discard', {})).status, 200);
  W.A.use();
  const { writeOutgoing } = await import('../../src/move/send.mjs');
  writeOutgoing(null);
  // a changed key in the brain blocks sending until the owner presses Trust
  const other = JSON.parse(good);
  other.keys = { x25519: pub('x25519'), ed25519: pub('ed25519') };
  fs.writeFileSync(brainFile, `${JSON.stringify(other, null, 2)}\n`);
  r = await go();
  assert.equal(r.status, 409);
  assert.equal(r.json.code, 'key-changed');
  assert.match(r.json.error, /Trust/);
  assert.equal(fs.existsSync(path.join(stageOf(), 'stage')), false);
  fs.writeFileSync(brainFile, good);
});

test('a receiver that answers with another id or another name than the brain\'s is refused before anything is sent', async () => {
  const look = (await W.page(A, 'POST', '/api/move/look', {})).json;
  const go = () => W.page(A, 'POST', '/api/move/start', { to: 'gamma', typed: 'gamma', seen: look.seen });
  W.sent = [];
  W.mitm = (json) => ({ ...json, id: '0'.repeat(32) });
  let r = await go();
  assert.equal(r.status, 409);
  assert.equal(r.json.code, 'key-unknown');
  W.mitm = (json) => ({ ...json, label: 'delta' });
  r = await go();
  assert.equal(r.status, 409);
  assert.equal(r.json.code, 'key-unknown', 'a name that is not the receiver has no key (or not this id) in the brain');
  W.mitm = null;
  assert.deepEqual(W.sent, [], 'no part left alpha');
});

test('a sealed part of another purpose (a credentials move) is not a part of a move', async () => {
  const T = await import('../../src/workspace/transferkeys.mjs');
  N.use();
  const exp = await expectN();
  A.use();
  const peer = T.peerKeys({ label: 'gamma', dir: A.ws });
  const { thisComputer } = await import('../../src/workspace/computer.mjs');
  const c = thisComputer();
  const sealed = T.seal({ me: { label: c.label, id: c.id }, to: { label: 'gamma', id: peer.id, x25519: peer.x25519 }, nonce: exp.nonce, scope: { move: 1, i: 0, n: 1, size: 1, sha: 'a'.repeat(64) }, plain: Buffer.from('x'), now: W.clock.t });
  const r = await W.hub(N, 'POST', '/api/move/receive', { sealed: sealed.toString('base64') });
  assert.equal(r.status, 400);
  assert.equal(fs.existsSync(path.join(stageOf(), 'stage')), false);
});

async function deliver(parts, order = parts.map((_, i) => i)) {
  let last = null;
  for (const i of order) last = await W.hub(N, 'POST', '/api/move/receive', { sealed: parts[i].toString('base64') });
  return last;
}
const before = () => nHash();
const entriesOf = () => sampleEntries(A.home);

test('parts in any order stage the whole once all are here', async () => {
  const exp = await expectN();
  const { parts } = await makeParts(W, { entries: entriesOf(), nonce: exp.nonce });
  assert.ok(parts.length >= 3, `several parts (${parts.length})`);
  const b = before();
  const r = await deliver(parts, [...parts.keys()].reverse());
  assert.equal(r.status, 200, JSON.stringify(r));
  assert.ok(r.json.staged, 'the last part stages the whole');
  assert.equal(r.json.staged.providers, 1);
  // N's own state is still what it was: only the move-in folder (skipped) holds anything
  assert.deepEqual(nHash(), b);
  assert.equal((await W.page(N, 'POST', '/api/move/discard', {})).status, 200);
});

test('a cut bundle (a part missing) writes nothing and stages nothing', async () => {
  const exp = await expectN();
  const { parts } = await makeParts(W, { entries: entriesOf(), nonce: exp.nonce });
  const b = before();
  const r = await deliver(parts.slice(0, -1));
  assert.equal(r.status, 200);
  assert.equal(r.json.staged, undefined);
  N.use();
  assert.equal(fs.existsSync(path.join(stageOf(), 'stage')), false, 'no stage folder');
  assert.deepEqual(nHash(), b);
  await W.page(N, 'POST', '/api/move/discard', {});
});

test('a changed part is refused and nothing is written', async () => {
  const exp = await expectN();
  const { parts } = await makeParts(W, { entries: entriesOf(), nonce: exp.nonce });
  const b = before();
  const j = JSON.parse(parts[1].toString('utf8'));
  const c = Buffer.from(j.c, 'base64');
  c[3] ^= 1;
  j.c = c.toString('base64');
  const bad = Buffer.from(JSON.stringify(j));
  const r = await W.hub(N, 'POST', '/api/move/receive', { sealed: bad.toString('base64') });
  assert.equal(r.status, 403);
  assert.deepEqual(nHash(), b);
  assert.equal(fs.existsSync(path.join(stageOf(), 'stage')), false);
  await W.page(N, 'POST', '/api/move/discard', {});
});

test('a repeated part cannot take the place of another: the whole never completes', async () => {
  const exp = await expectN();
  const { parts } = await makeParts(W, { entries: entriesOf(), nonce: exp.nonce });
  const r = await deliver([parts[0], parts[0], ...parts.slice(2)].map((p) => p), [0, 1, ...parts.slice(2).map((_, k) => k + 2)]);
  assert.equal(r.status, 200);
  assert.equal(r.json.staged, undefined, 'part 1 is missing');
  assert.equal(fs.existsSync(path.join(stageOf(), 'stage')), false);
  await W.page(N, 'POST', '/api/move/discard', {});
});

test('parts that are each right but do not make the whole that was signed are refused', async () => {
  const exp = await expectN();
  const { parts } = await makeParts(W, { entries: entriesOf(), nonce: exp.nonce, sha: 'f'.repeat(64) });
  const b = before();
  const r = await deliver(parts);
  assert.equal(r.status, 403);
  assert.match(r.json.error, /not what was signed/);
  assert.equal(fs.existsSync(path.join(stageOf(), 'stage')), false, 'nothing was written');
  assert.deepEqual(nHash(), b);
});

test('a part that is too old is refused', async () => {
  const exp = await expectN();
  const { parts } = await makeParts(W, { entries: entriesOf(), nonce: exp.nonce, now: W.clock.t - 16 * 60_000 });
  const r = await W.hub(N, 'POST', '/api/move/receive', { sealed: parts[0].toString('base64') });
  assert.equal(r.status, 403);
  assert.match(r.json.error, /too old/);
  assert.equal(fs.existsSync(path.join(stageOf(), 'stage')), false);
});

test('parts for another receiver, or signed by another key, are refused', async () => {
  const exp = await expectN();
  const { parts } = await makeParts(W, { entries: entriesOf(), nonce: exp.nonce });
  const wrong = await W.hub(A, 'POST', '/api/move/receive', { sealed: parts[0].toString('base64') });
  assert.equal(wrong.status, 403, 'alpha is not the receiver');
  // signed with a key that is not the one in the brain
  const T = await import('../../src/workspace/transferkeys.mjs');
  A.use();
  const real = fs.readFileSync(T.keysFile(), 'utf8');
  fs.rmSync(T.keysFile());
  T.ensureKeys();
  const forged = await makeParts(W, { entries: entriesOf(), nonce: exp.nonce });
  A.use();
  fs.writeFileSync(T.keysFile(), real, { mode: 0o600 });
  const r = await W.hub(N, 'POST', '/api/move/receive', { sealed: forged.parts[0].toString('base64') });
  assert.equal(r.status, 403);
  assert.match(r.json.error, /signature/);
  assert.equal(fs.existsSync(path.join(stageOf(), 'stage')), false);
});

test('the one-time number works once: a replay of a staged move is refused', async () => {
  const exp = await expectN();
  const { parts } = await makeParts(W, { entries: entriesOf(), nonce: exp.nonce });
  assert.equal((await deliver(parts)).status, 200);
  await W.page(N, 'POST', '/api/move/discard', {});
  const again = await deliver(parts);
  assert.equal(again.status, 403);
  assert.equal(again.json.code, 'nonce');
});

test('a nonce made for a credentials move is not a move\'s', async () => {
  N.use();
  const { issueNonce } = await import('../../src/workspace/credmove.mjs');
  const n = issueNonce({ from: 'alpha', now: W.clock.t });
  const { parts } = await makeParts(W, { entries: entriesOf(), nonce: n.nonce });
  const r = await W.hub(N, 'POST', '/api/move/receive', { sealed: parts[0].toString('base64') });
  assert.equal(r.status, 403);
  assert.equal(r.json.code, 'nonce');
});

test('Discard brings the receiver back byte for byte after a whole start from alpha', async () => {
  const b = before();
  const look = (await W.page(A, 'POST', '/api/move/look', {})).json;
  const r = await W.page(A, 'POST', '/api/move/start', { to: 'gamma', typed: 'gamma', seen: look.seen });
  assert.equal(r.status, 200, JSON.stringify(r));
  assert.match(r.json.words, /Make this computer your hub\? It gets alpha's 4 providers, the gateway with 2 accounts, 2 schedules and the links to 2 computers\. alpha stops being your hub\./);
  assert.equal(r.json.card.providers, 4);
  assert.deepEqual(W.gwA.calls.slice(-2), ['stop', 'start'], 'the gateway is stopped for the copy, and runs again at once');
  assert.equal((await W.page(N, 'GET', '/api/move/state')).json.incoming.status, 'staged');
  assert.equal((await W.page(N, 'POST', '/api/move/discard', {})).status, 200);
  assert.deepEqual(nHash(), b, 'N is what it was, byte for byte');
  assert.equal((await W.page(N, 'GET', '/api/move/state')).json.incoming, null);
  A.use();
  const { readOutgoing } = await import('../../src/move/send.mjs');
  assert.ok(readOutgoing(), 'alpha waits for the receiver');
  // the receiver discarded: alpha's poll sees nothing waits there and stops waiting
  await W.featA.core.tick();
  A.use();
  assert.equal(readOutgoing(), null);
  assert.equal((await W.page(A, 'GET', '/api/move/state')).json.hub, true, 'alpha is still the hub');
});

test('a move does not put a marker value into any answer of the page', async () => {
  const look = await W.page(A, 'POST', '/api/move/look', {});
  const st = await W.page(A, 'GET', '/api/move/state');
  const text = JSON.stringify([look, st]);
  assert.equal(text.includes(MARK), false);
});
