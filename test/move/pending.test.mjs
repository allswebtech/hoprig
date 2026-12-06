// The old computer after the move must never take its own state back while the new hub is the hub: the receiver's state is
// gone after its confirm (it answers none), and the old computer used to read that as "the receiver went back to waiting".
import assert from 'node:assert/strict';
import test from 'node:test';
import { fullMove, moveWorld } from './world.mjs';

const W = await moveWorld('hmove-pending');
const { A } = W;
test.after(() => W.cleanup());

test('after the confirm the old computer stays moved however long it waits, and stops waiting', async () => {
  await fullMove(W);
  A.use();
  const { readOutgoing } = await import('../../src/move/send.mjs');
  const { movedMode } = await import('../../src/move/mode.mjs');
  assert.ok(movedMode(), 'moved after the move');
  for (const wait of [10_000, 120_000, 3600_000]) {
    W.clock.t += wait;
    await W.featA.core.tick();
    A.use();
    assert.ok(movedMode(), `still moved after ${wait} ms: ${JSON.stringify(readOutgoing())}`);
  }
  assert.equal(readOutgoing(), null, 'it has stopped waiting for the receiver');
});
