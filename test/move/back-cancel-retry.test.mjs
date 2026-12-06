// After a move back alpha tells every computer that still holds its token to cancel what waits there for the other hub. A
// computer offline at that moment is kept in alpha's duty file and told again at each keeper tick until it answers 200, or
// 401/403 (it no longer takes alpha's token).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { backWorld, expectStatus } from './world.mjs';

const W = await backWorld('hmove-back-cancel', { followWire: true, handOverTo: async () => {}, followDeps: {
  prepare: async (o) => ({ to: { label: 'alpha', id: 'a', url: 'https://alpha.example.test' }, epoch: o.epoch, grants: {} }),
  abort: async () => {}, become: async () => {},
} });
const { A, N } = W;
test.after(() => W.cleanup());
const { stateDir } = await import('../../src/paths.mjs');
const F = await import('../../src/machines/follow.mjs');
const toCancel = () => {
  A.use();
  try {
    return JSON.parse(fs.readFileSync(path.join(stateDir(), 'follow.json'), 'utf8')).cancel || [];
  } catch {
    return [];
  }
};

test('a computer offline at the cancel is told again by the keeper until it answers', async () => {
  expectStatus(await W.page(A, 'POST', '/api/move/undo', {}), 200, 'undo');
  expectStatus(await W.page(N, 'POST', '/api/move/back', { typed: 'alpha' }), 200, 'the press on gamma');
  W.dropPaths = ['/api/follow/cancel'];
  await W.tickOf(A);
  W.dropPaths = [];
  assert.deepEqual(toCancel(), ['delta'], 'delta did not answer: it is kept');
  A.use();
  const sent = [];
  let answer = () => { throw Object.assign(new Error('offline'), { code: 'offline' }); };
  const keeper = F.followKeeper({ endpointOf: async () => ({}), everyMs: 3600_000, send: async (_ep, o) => { sent.push(o.path); return answer(); } });
  await keeper.tick();
  assert.deepEqual(sent, ['/api/follow/cancel']);
  assert.deepEqual(toCancel(), ['delta'], 'still offline: still kept');
  A.use();
  answer = () => ({ status: 200, json: { ok: true } });
  await keeper.tick();
  assert.deepEqual(toCancel(), [], 'it answered: done');
  A.use();
  F.queueCancels(['delta']);
  answer = () => ({ status: 403, json: { code: 'token-forbidden' } });
  await keeper.tick();
  assert.deepEqual(toCancel(), [], 'it no longer takes this token: done');
  keeper.stop();
});
