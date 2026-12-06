// A move back healed at start (its swap was finished, the epoch is there: hub-due) must leave no staged move on alpha: a
// Make this my hub card there could only time out.
import assert from 'node:assert/strict';
import test from 'node:test';
import { backWorld, expectStatus } from './world.mjs';

const W = await backWorld('hmove-back-healstage');
const { A, N } = W;
test.after(() => W.cleanup());
const S = await import('../../src/move/stage.mjs');
const Back = await import('../../src/move/back.mjs');
const { loadConfig } = await import('../../src/config.mjs');

test('after a healed move back alpha shows no incoming move', async () => {
  expectStatus(await W.page(A, 'POST', '/api/move/undo', {}), 200, 'undo');
  expectStatus(await W.page(N, 'POST', '/api/move/back', { typed: 'alpha' }), 200, 'press');
  await W.tickOf(A);
  A.use();
  const epoch = Number(loadConfig().hubEpoch);
  // the kill: the undo still said confirming-sent and a staged move was left on alpha
  Back.writeUndo({ ...(Back.readUndo() || { v: 1, label: 'gamma', machine: 'gamma', nonce: 'n'.repeat(32), at: W.clock.t }), phase: 'confirming-sent', epoch });
  S.writeState({ v: 1, status: 'staged', from: 'gamma', card: { providers: 1, gatewayAccounts: null, schedules: 0, links: 0, from: 'gamma' }, at: Date.now(), stagedAt: Date.now(), got: [], n: 0 }); // the heal at start reads the real clock

  assert.equal(S.readState().status, 'staged', 'the left stage is there before the restart');
  W.rebuild();
  A.use();
  W.featA.start();
  A.use();
  assert.equal(Back.readUndo().phase, 'hub-due');
  assert.equal(S.readState(), null, 'the stage is cleared by the heal');
  assert.equal((await W.page(A, 'GET', '/api/move/state')).json.incoming, null, 'no Make this my hub card on alpha');
});
