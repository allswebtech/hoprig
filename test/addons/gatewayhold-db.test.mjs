// The hold of an update (gatewaypress.mjs waitUpdate): a session's start, the router's PRERUN and the forward for other
// computers wait while an update of the gateway holds its mark. An update whose new version works on a large database
// waits for it up to an upper end sized by that database (gatewaywork.mjs workLimitMs, up to 10 minutes); the mark says
// how long the update may take, so the hold lasts as long, not only two minutes. A mark without it holds HOLD_MS.
// A clock and a nap of the test's own; nothing waits for real.
import assert from 'node:assert/strict';
import test from 'node:test';
import { sandbox } from '../server/helpers.mjs';

const box = sandbox('gatewayhold-db');
test.after(() => box.cleanup());
const { HOLD_MS, UPDATE_STALE_MS, updateBegin, updateEnd, updateMark, waitUpdate } = await import('../../src/addons/gatewaypress.mjs');
const { holdMsFor, DRAIN_MS } = await import('../../src/addons/gatewaystage.mjs');
const { workLimitMs } = await import('../../src/addons/gatewaywork.mjs');

const clock = (t0, endAt, id, mark) => {
  let t = t0;
  return {
    now: () => t,
    nap: async (ms) => {
      t += ms;
      if (endAt !== null && t >= endAt && updateMark(id, t)) updateEnd(id, mark);
    },
  };
};

test('an update that says it may take 6 minutes is waited for past two minutes, and the wait ends with it', async () => {
  const t0 = Date.now();
  const mark = updateBegin('gwh', { port: 20801, holdMs: 6 * 60_000, now: t0 });
  assert.ok(mark, 'the mark is written');
  assert.equal(updateMark('gwh', t0).holdMs, 6 * 60_000, 'the mark carries how long the update may take');
  const c = clock(t0, t0 + 4 * 60_000, 'gwh', mark);
  const w = await waitUpdate('gwh', { any: true, nap: c.nap, now: c.now });
  assert.deepEqual(w, { waited: true, still: false }, 'held until the update ended at 4 minutes');
  assert.ok(c.now() - t0 >= 4 * 60_000 && c.now() - t0 < 4 * 60_000 + 1000);
});

test('the hold ends at the update\'s own upper end, never later than a stale mark', async () => {
  const t0 = Date.now();
  const mark = updateBegin('gwh2', { port: 20802, holdMs: 6 * 60_000, now: t0 });
  const c = clock(t0, null, 'gwh2', mark);
  const w = await waitUpdate('gwh2', { any: true, nap: c.nap, now: c.now });
  assert.equal(w.still, true);
  assert.ok(c.now() - t0 >= 6 * 60_000 && c.now() - t0 < 6 * 60_000 + 1000, `${c.now() - t0}`);
  updateEnd('gwh2', mark);
  const huge = updateBegin('gwh3', { port: 20803, holdMs: 60 * 60_000, now: t0 });
  const c2 = clock(t0, null, 'gwh3', huge);
  const w2 = await waitUpdate('gwh3', { any: true, nap: c2.nap, now: c2.now });
  assert.equal(w2.still, false, 'a mark that grew stale is gone');
  assert.ok(c2.now() - t0 <= UPDATE_STALE_MS + 1000);
  updateEnd('gwh3', huge);
});

test('a mark without its length (an older Hoprig wrote it) holds two minutes, as before; a caller\'s own limit wins', async () => {
  const t0 = Date.now();
  const mark = updateBegin('gwh4', { port: 20804, now: t0 });
  const c = clock(t0, null, 'gwh4', mark);
  assert.equal((await waitUpdate('gwh4', { any: true, nap: c.nap, now: c.now })).still, true);
  assert.ok(c.now() - t0 >= HOLD_MS && c.now() - t0 < HOLD_MS + 1000);
  updateEnd('gwh4', mark);
  const m2 = updateBegin('gwh5', { port: 20805, holdMs: 6 * 60_000, now: t0 });
  const c2 = clock(t0, null, 'gwh5', m2);
  assert.equal((await waitUpdate('gwh5', { any: true, maxMs: 1000, nap: c2.nap, now: c2.now })).still, true);
  assert.ok(c2.now() - t0 < 2000, 'maxMs given: that');
  updateEnd('gwh5', m2);
});

test('the length the update writes: the drain, the start sized by the database and the proof, at least HOLD_MS', () => {
  const big = 900 * 1024 ** 2;
  assert.ok(holdMsFor(big) >= DRAIN_MS + workLimitMs(big) + 60_000, `${holdMsFor(big)}`);
  assert.ok(holdMsFor(big) > HOLD_MS);
  assert.equal(holdMsFor(0) >= HOLD_MS, true);
  assert.ok(holdMsFor(1e12) < UPDATE_STALE_MS, 'always inside the mark\'s own life');
});
