// After a move back, alpha is the hub again and its prepare (the real one) granted the computers that must follow it. The
// end of the move back drops only alpha's old outbox: what it expects and the grants it just made stay.
import assert from 'node:assert/strict';
import test from 'node:test';
import { backWorld, expectStatus } from './world.mjs';

const W = await backWorld('hmove-back-realprepare', { followWire: true, handOverTo: async () => {} });
const { A, N } = W;
test.after(() => W.cleanup());
const F = await import('../../src/machines/follow.mjs');

test('after a move back alpha still expects the computers its prepare granted', async () => {
  expectStatus(await W.page(A, 'POST', '/api/move/undo', {}), 200, 'undo');
  expectStatus(await W.page(N, 'POST', '/api/move/back', { typed: 'alpha' }), 200, 'the press on gamma');
  await W.tickOf(A);
  A.use();
  const { movedMode } = await import('../../src/move/mode.mjs');
  assert.equal(movedMode(), null, 'alpha is the hub again');
  const exp = F.followState().expecting.map((e) => e.label);
  assert.ok(exp.includes('gamma'), `gamma is expected on alpha: ${JSON.stringify(exp)}`);
  assert.equal(F.followState().stopped, false, 'the follow of alpha is not stopped');
  const g = F.regrantFor({ label: 'gamma', id: (await import('../../src/workspace/computer.mjs')).computersHere(A.ws).files.find((x) => x.label === 'gamma').id, asker: { own: true, info: { workspace: 'gamma' } } });
  assert.ok(g, 'a grant for gamma can still be had');
});
