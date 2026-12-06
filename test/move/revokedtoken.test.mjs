// After the swap the new computer has revoked the old hub's token. The real relay does not answer such a call with a
// status: it throws an error whose code is computer-not-allowed. The old computer must take that as the move being done
// (so it tells the computers linked here to follow), not as a link that is down (found by the replay with real
// computers: the notices were never queued and no computer followed).
import assert from 'node:assert/strict';
import test from 'node:test';
import { fullMove, moveWorld } from './world.mjs';

const W = await moveWorld('hmove-revoked');
test.after(() => W.cleanup());
const { readOutgoing } = await import('../../src/move/send.mjs');
const { RelayError } = await import('../../src/machines/relay.mjs');

test('the old computer finishes the move when the new one no longer accepts its token', async () => {
  await fullMove(W);
  W.A.use();
  assert.ok(readOutgoing(), 'alpha still waits for the new computer to be the hub');
  W.featureOpts = { ...W.featureOpts, call: async (m, o) => {
    if (o.path === '/api/move/peer') throw new RelayError('computer-not-allowed', 'gamma no longer lets this dashboard in.');
    throw new Error('the link is down');
  } };
  W.rebuild();
  W.clock.t += 10_000; // the refusal counts after the first seconds of the hand-over
  await W.tickOf(W.A);
  W.A.use();
  assert.equal(readOutgoing(), null, 'the move is done: nothing is waited for any more');
});
