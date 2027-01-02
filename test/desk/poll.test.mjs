// Desk's one poll scheduler (src/desk/poll.mjs): one timer for all jobs, none without a job, quiet jobs back off.
import assert from 'node:assert/strict';
import test from 'node:test';
import { makeScheduler } from '../../src/desk/poll.mjs';

/** A clock and timers by hand: at most one timer may be set at a time. */
function clock() {
  let at = 1000;
  let timer = null;
  return {
    now: () => at,
    set: (fn, ms) => {
      assert.equal(timer, null, 'one timer only');
      timer = { fn, due: at + ms };
      return timer;
    },
    clear: (t) => {
      if (timer === t) timer = null;
    },
    waits: () => (timer ? timer.due - at : null),
    async fire() {
      const t = timer;
      timer = null;
      at = t.due;
      t.fn();
      await new Promise((r) => setImmediate(r));
    },
  };
}

test('no job, no timer; a quiet job waits longer each time up to its limit, a find makes it quick again', async () => {
  const c = clock();
  const s = makeScheduler(c);
  assert.equal(c.waits(), null);
  let found = false;
  let runs = 0;
  s.every('a', () => ((runs += 1), found), { activeMs: 10, idleMs: 35 });
  const waits = [];
  for (let i = 0; i < 4; i += 1) {
    await c.fire();
    waits.push(c.waits());
  }
  assert.deepEqual(waits, [20, 35, 35, 35]);
  found = true;
  await c.fire();
  assert.equal(c.waits(), 10);
  assert.equal(runs, 5);
  s.remove('a');
  assert.equal(c.waits(), null);
});

test('once runs at its time and is gone; a failing job backs off; a job removed while it runs stays removed; stop ends all', async () => {
  const c = clock();
  const s = makeScheduler(c);
  const ran = [];
  s.once('post', 1500, () => ran.push('post'));
  assert.equal(c.waits(), 500);
  await c.fire();
  assert.deepEqual([ran, s.size(), c.waits()], [['post'], 0, null]);
  s.every('bad', () => {
    throw new Error('network');
  }, { activeMs: 10, idleMs: 100 });
  await c.fire();
  assert.equal(c.waits(), 20);
  s.every('self', () => s.remove('self'), { activeMs: 1 });
  await c.fire();
  assert.equal(s.size(), 1);
  s.stop();
  assert.deepEqual([s.size(), c.waits()], [0, null]);
});

test('kick asks now, and once more after a run that is under way', async () => {
  const c = clock();
  const s = makeScheduler(c);
  let runs = 0;
  let release;
  s.every('a', () => {
    runs += 1;
    return runs === 2 ? new Promise((r) => (release = r)) : false;
  }, { activeMs: 10, idleMs: 100 });
  await c.fire();
  s.kick('a');
  assert.equal(c.waits(), 0);
  await c.fire();
  s.kick('a');
  assert.equal(c.waits(), null, 'running: no second run beside it');
  release();
  await new Promise((r) => setImmediate(r));
  assert.equal(c.waits(), 0);
});
