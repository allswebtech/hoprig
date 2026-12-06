// The old computer took its move back (its own state restored): the receiver drops what it held, byte for byte, and its
// grants are void; a confirm that waits for the hand-over ends with plain words; the old computer says it until it is heard.
import assert from 'node:assert/strict';
import test from 'node:test';
import { expectStatus, moveWorld } from './world.mjs';

const W = await moveWorld('hmove-withdraw');
const { A, N } = W;
test.after(() => W.cleanup());

const startMove = async () => {
  A.use();
  (await import('../../src/move/send.mjs')).writeOutgoing(null);
  const look = await W.page(A, 'POST', '/api/move/look', {});
  expectStatus(await W.page(A, 'POST', '/api/move/start', { to: 'gamma', typed: 'gamma', seen: look.json.seen }), 200, 'start');
  assert.equal((await W.page(N, 'GET', '/api/move/state')).json.incoming.status, 'staged');
};
const incoming = async () => (await W.page(N, 'GET', '/api/move/state')).json.incoming;

test('a staged move is dropped when the computer that sent it says it took the move back; another token cannot', async () => {
  await startMove();
  assert.equal((await W.token(N, 'POST', '/api/move/withdraw', {})).status, 403);
  assert.equal((await incoming()).status, 'staged', 'a token that is not the hub changes nothing');
  expectStatus(await W.hub(N, 'POST', '/api/move/withdraw', {}), 200, 'withdraw');
  assert.equal(await incoming(), null, 'the card is gone');
  assert.equal((await W.hub(N, 'POST', '/api/move/withdraw', {})).json.withdrawn, false, 'a second time is heard too');
  assert.equal((await W.page(N, 'POST', '/api/move/confirm', {})).status, 409, 'nothing to confirm');
});

test('a confirm that waits for the hand-over ends with plain words when the move is taken back meanwhile', async () => {
  await startMove();
  W.featureOpts = { handover: async () => { await W.hub(N, 'POST', '/api/move/withdraw', {}); throw new Error('withdrawn'); } };
  W.rebuild();
  const c = await W.page(N, 'POST', '/api/move/confirm', {});
  assert.equal(c.status, 409);
  assert.equal(c.code, 'withdrawn');
  assert.match(c.message, /took this move back: nothing was changed here/);
  assert.equal(await incoming(), null);
  W.featureOpts = null;
  W.rebuild();
});

test('a timeout says so, and the card stays to make the computer the hub again or discard', async () => {
  await startMove();
  W.featureOpts = { handover: async () => { throw new Error('no answer in time'); } };
  W.rebuild();
  const c = await W.page(N, 'POST', '/api/move/confirm', {});
  assert.equal(c.code, 'handover');
  assert.match(c.message, /did not hand over in time: nothing was changed here.*Make this my hub again, or Discard/);
  assert.equal((await incoming()).status, 'staged');
  expectStatus(await W.page(N, 'POST', '/api/move/discard', {}), 200, 'discard');
  W.featureOpts = null;
  W.rebuild();
});

test('the old computer repeats the withdrawal until the receiver answers, also after a restart', async () => {
  await startMove();
  A.use();
  const { writeOutgoing, readOutgoing } = await import('../../src/move/send.mjs');
  writeOutgoing({ ...readOutgoing(), withdraw: true });
  W.linkDown = true;
  await W.tickOf(A);
  A.use();
  assert.equal(readOutgoing().withdraw, true, 'not heard: it stays');
  assert.equal((await incoming()).status, 'staged');
  W.linkDown = false;
  await W.tickOf(A);
  A.use();
  assert.equal(readOutgoing(), null, 'heard: the record is gone');
  assert.equal(await incoming(), null);
});
