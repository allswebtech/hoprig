// The old computer stopped inside enterMoved, after the mark and before its sealed backup (a restart, a power loss), and the
// receiver's wait for the hand-over ran out meanwhile: one of the two must be the hub again by itself.
import assert from 'node:assert/strict';
import test from 'node:test';
import { moveWorld } from './world.mjs';

const W = await moveWorld('hmove-killmark');
const { A, N } = W;
test.after(() => W.cleanup());

test('a mark without a backup and a receiver that went back to waiting do not leave both without a hub', async () => {
  const look = await W.page(A, 'POST', '/api/move/look', {});
  assert.equal((await W.page(A, 'POST', '/api/move/start', { to: 'gamma', typed: 'gamma', seen: look.json.seen })).status, 200);
  // What enterMoved leaves at a kill right after its first write (moved.mjs line 132): the mark, no backup yet.
  A.use();
  const { saveConfig } = await import('../../src/config.mjs');
  saveConfig({ movedTo: { label: 'gamma', id: 'x', at: W.clock.t, epoch: 1 } });
  // gamma: Make this my hub; alpha is down, so nobody hands over and the confirm goes back to staged.
  W.handoverBy = N;
  const c = await W.page(N, 'POST', '/api/move/confirm', {});
  assert.equal(c.status, 409);
  W.handoverBy = null;
  // alpha is back: its look runs now and then.
  for (const step of [60_000, 600_000, 3 * 3600_000]) {
    W.clock.t += step;
    await W.featA.core.tick();
  }
  A.use();
  const { movedMode } = await import('../../src/move/mode.mjs');
  const aHub = movedMode() === null;
  N.use();
  const { loadConfig } = await import('../../src/config.mjs');
  const nHub = Number(loadConfig().hubEpoch) > 0;
  assert.ok(aHub || nHub, 'neither alpha nor gamma acts as the hub');
  // The mark went by itself: nothing to undo, and nothing was removed (the backup is written before any removal).
  const undo = await W.page(A, 'POST', '/api/move/undo', { restore: true, typed: 'gamma' });
  assert.equal(undo.status, 409, JSON.stringify(undo));
  assert.equal(aHub, true, 'alpha is the hub again by itself');
});
