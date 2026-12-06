// The count of computers that still have to follow comes from the follow duty (what is expected and what waits in the
// outbox), not from the list the confirm wrote once: after everyone followed it says 0.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { moveWorld } from './world.mjs';

const W = await moveWorld('hmove-follow-count');
const { N } = W;
test.after(() => W.cleanup());
const F = await import('../../src/machines/follow.mjs');
const { followFile } = await import('../../src/move/confirm.mjs');

test('the follow count is what the duty still waits for', async () => {
  N.use();
  fs.writeFileSync(followFile(), JSON.stringify({ from: 'alpha', computers: [{ label: 'beta' }, { label: 'alpha' }] }));
  F.expectFollowers({ computers: [], epoch: 0 });
  assert.equal((await W.page(N, 'GET', '/api/move/state')).json.follow, 0, 'everyone followed');
  N.use();
  F.expectFollowers({ computers: [{ label: 'beta', id: 'b'.repeat(32) }], epoch: 1 });
  assert.equal((await W.page(N, 'GET', '/api/move/state')).json.follow, 1, 'beta still has to follow');
});
