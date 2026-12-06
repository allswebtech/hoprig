// Make this my hub with a gateway that cannot be checked on the new computer (not installed there): one plain sentence,
// nothing changed, no "undefined" counts in it (found by the replay with real computers).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { moveWorld } from './world.mjs';

const W = await moveWorld('hmove-gwrefuse');
const { A, N } = W;
test.after(() => W.cleanup());

test('a gateway that cannot be checked is told in one plain sentence and nothing is changed', async () => {
  const look = await W.page(A, 'POST', '/api/move/look', {});
  const start = await W.page(A, 'POST', '/api/move/start', { to: 'gamma', typed: 'gamma', seen: look.json.seen });
  assert.equal(start.status, 200, JSON.stringify(start));
  W.gwN.check = async () => ({ ok: false, reason: 'The gateway is not installed on this computer: set it up here first, then press Make this my hub again.' });
  const c = await W.page(N, 'POST', '/api/move/confirm', {});
  assert.equal(c.status, 409, JSON.stringify(c));
  assert.match(c.json.error, /not installed on this computer/);
  assert.doesNotMatch(c.json.error, /undefined|\.\./);
  assert.match(c.json.error, /Nothing was changed\.$/);
  N.use();
  assert.equal(fs.existsSync(path.join(N.home, '.profiles', 'shop-api.env')), false);
});
