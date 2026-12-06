// A move whose receiver was killed while its state said handed: after the restart the cut is healed (staged again), the old
// hub took its state back and sent the withdrawal. The receiver must then expect no computer any more and its grants are
// void: else its page waits for followers and its keeper tries them while the old computer is the hub (first real run).
import assert from 'node:assert/strict';
import test from 'node:test';
import { expectStatus, moveWorld } from './world.mjs';

const W = await moveWorld('hmove-withdraw-expected');
const { A, N } = W;
test.after(() => W.cleanup());
const F = await import('../../src/machines/follow.mjs');
const S = await import('../../src/move/stage.mjs');

const startMove = async () => {
  A.use();
  (await import('../../src/move/send.mjs')).writeOutgoing(null);
  const look = await W.page(A, 'POST', '/api/move/look', {});
  expectStatus(await W.page(A, 'POST', '/api/move/start', { to: 'gamma', typed: 'gamma', seen: look.json.seen }), 200, 'start');
};
// What the prepare of a confirm writes on the receiver, then the kill: the state says confirming and handed.
const preparedThenKilled = () => {
  N.use();
  F.expectFollowers({ computers: [{ label: 'beta', id: 'b'.repeat(32), name: 'beta', target: 'u@beta' }, { label: 'alpha', id: 'a'.repeat(32), name: 'alpha' }], epoch: 1, ssh: null, from: { label: 'alpha' } });
  S.writeState({ ...S.readState(), status: 'confirming', handed: true, kept: '/nowhere' });
  assert.equal(F.followState().expecting.length, 2);
};

test('the heal of a cut confirm expects no computer any more', async () => {
  await startMove();
  preparedThenKilled();
  const st = await W.page(N, 'GET', '/api/move/state');
  assert.equal(st.json.incoming.status, 'staged', 'the cut is healed');
  N.use();
  assert.deepEqual(F.followState().expecting, [], 'nothing is expected after the heal');
});

test('a withdrawal expects no computer any more', async () => {
  expectStatus(await W.page(N, 'POST', '/api/move/discard', {}), 200, 'discard the first');
  await startMove();
  N.use();
  F.expectFollowers({ computers: [{ label: 'beta', id: 'b'.repeat(32), name: 'beta', target: 'u@beta' }], epoch: 1, ssh: null, from: { label: 'alpha' } });
  expectStatus(await W.hub(N, 'POST', '/api/move/withdraw', {}), 200, 'withdraw');
  N.use();
  assert.deepEqual(F.followState().expecting, [], 'nothing is expected after the withdrawal');
  assert.equal((await W.page(N, 'GET', '/api/move/state')).json.follow, 0);
});
