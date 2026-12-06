// After a move back the computer it came from (gamma) is moved toward alpha, but it holds no back right on alpha: its own
// Undo can only fail and a restore there would make a second hub. Its page shows neither, and says what it can do.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { backWorld, expectStatus } from './world.mjs';

const W = await backWorld('hmove-back-noundo', { followWire: true, handOverTo: async () => {}, followDeps: {
  prepare: async (o) => ({ to: { label: 'alpha', id: 'a', url: 'https://alpha.example.test' }, epoch: o.epoch, grants: {} }),
  abort: async () => {}, become: async () => {},
} });
const { A, N } = W;
test.after(() => W.cleanup());

test('after a move back the old new hub offers no Undo and no restore, and says what it can do', async () => {
  expectStatus(await W.page(A, 'POST', '/api/move/undo', {}), 200, 'undo');
  expectStatus(await W.page(N, 'POST', '/api/move/back', { typed: 'alpha' }), 200, 'the press on gamma');
  await W.tickOf(A);
  const s = (await W.page(N, 'GET', '/api/move/state')).json;
  assert.equal(s.hub, false);
  assert.equal(s.undo, undefined, 'no undo view on gamma');
  assert.equal(s.backup, undefined, 'no restore offered on gamma');
  assert.match(s.moved.words, /Hoprig moved back to alpha\. This computer is no longer your hub and uses no provider\. To make it your hub again, move Hoprig here from alpha\./);
  const u = await W.page(N, 'POST', '/api/move/undo', {});
  assert.equal(u.status, 409);
  assert.equal(u.code, 'moved-back');
  assert.equal((await W.page(N, 'POST', '/api/move/undo', { restore: true, typed: 'alpha' })).status, 409, 'no restore either');
});

test('the page shows Undo only with an undo view', () => {
  const src = fs.readFileSync(new URL('../../web/move.js', import.meta.url), 'utf8');
  assert.match(src, /u\.over \|\| busy \|\| !s\.undo \? null/, 'the Undo bar needs the undo view');
  assert.match(src, /s\.backup && s\.undo && s\.backup\.lastDay/, 'the backup words need the undo view');
});
