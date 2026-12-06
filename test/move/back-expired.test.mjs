// Seven days over: the hourly sweep on gamma deletes the back right (an Activity line says so), alpha says the over words
// with no button, and the day before it says tomorrow the undo ends. Gamma shows nothing.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { backWorld } from './world.mjs';

const W = await backWorld('hmove-backexp');
const { A, N } = W;
test.after(() => W.cleanup());
const DAY = 24 * 3600_000;
const T = await import('../../src/machines/tokens.mjs');
const stateOf = async (c) => (await W.page(c, 'GET', '/api/move/state')).json;

test('the day before, alpha says tomorrow the undo ends', async () => {
  W.clock.t += 6 * DAY + 3600_000;
  const u = (await stateOf(A)).undo;
  assert.equal(u.daysLeft, 1);
  assert.equal(u.words, 'Undo (1 day left): tomorrow the undo ends.');
});

test('after seven days the sweep deletes the entry on gamma, with a line in its Activity; alpha says the over words', async () => {
  W.clock.t += DAY;
  N.use();
  assert.ok(T.storedTokens().some((t) => t.back), 'still there before the sweep');
  W.featN.start();
  await new Promise((r) => setTimeout(r, 50));
  N.use();
  assert.equal(T.storedTokens().some((t) => t.back), false, 'the entry is gone');
  const log = fs.readFileSync(path.join(N.home, '.state', 'automation.log'), 'utf8');
  assert.match(log, /alpha can no longer ask for Hoprig back/);
  assert.equal((await stateOf(N)).backAsk, undefined, 'gamma shows nothing');
  const u = (await stateOf(A)).undo;
  assert.equal(u.over, true);
  assert.match(u.words, /^Hoprig moved to gamma on .+\. The 7 days to undo are over\.$/);
});
