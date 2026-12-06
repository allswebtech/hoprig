// What the old hub keeps on the new hub after the move: a back right that reaches four routes for seven days, nothing else.
import assert from 'node:assert/strict';
import test from 'node:test';
import { followWorld } from '../follow/world.mjs';

const w = await followWorld('backright');
const { A, N } = w;
test.after(() => w.cleanup());
const T = await import('../../src/machines/tokens.mjs');
const { tokenMayReach } = await import('../../src/machines/index.mjs');
const { loadConfig } = await import('../../src/config.mjs');

const DAY = 24 * 3600_000;
const FOUR = ['/api/move/back/ask', '/api/move/back/state', '/api/move/back/part', '/api/move/back/step'];
const ELSE = ['/ws/term', '/api/move/peer', '/api/move/receive', '/api/move/expect', '/api/move/back', '/api/move/back/refuse', '/api/follow/notice', '/api/hubprov/push', '/api/tokens/self/revoke', '/api/sessions', '/api/gateways', '/api/files/list', '/api/assistant/run'];

test('the confirm turns the old hub token into a back right in one write, with the new hub settings', () => {
  N.use();
  const t = T.createToken('alpha', { hub: true });
  const e = T.backRight({ id: t.id, label: 'alpha', aid: A.id, now: 1000, patch: { follow: { epoch: 2, hub: null, at: 1000 } } });
  assert.equal(e.hub, undefined);
  assert.deepEqual(e.back, { label: 'alpha', id: A.id, until: 1000 + 7 * DAY });
  assert.equal(loadConfig().follow.epoch, 2);
  assert.ok(T.verifyToken(t.token), 'the value A holds still works');
  assert.equal(T.storedTokens().length, 1);
});

test('it reaches the four routes of the move back, before its end, and nothing else', () => {
  N.use();
  const e = T.storedTokens()[0];
  const t0 = e.back.until - DAY;
  for (const p of FOUR) assert.equal(tokenMayReach(p, e, t0), true, p);
  for (const p of ELSE) assert.equal(tokenMayReach(p, e, t0), false, p);
  for (const p of FOUR) assert.equal(tokenMayReach(p, e, e.back.until), false, `${p} after the end`);
});

test('a hub token, a plain token and no token get no back route', () => {
  const hub = { id: 'a'.repeat(12), name: 'x', hub: true };
  for (const p of FOUR) {
    assert.equal(tokenMayReach(p, hub), false, p);
    assert.equal(tokenMayReach(p, { id: 'b'.repeat(12), name: 'y' }), false, p);
    assert.equal(tokenMayReach(p, null), false, p);
  }
});

test('the hourly sweep deletes the right after its end, and says whose it was', () => {
  N.use();
  const e = T.storedTokens()[0];
  assert.deepEqual(T.sweepBackRights({ now: e.back.until - 1 }), []);
  assert.equal(T.storedTokens().length, 1);
  assert.deepEqual(T.sweepBackRights({ now: e.back.until }), ['alpha']);
  assert.equal(T.storedTokens().length, 0);
});
