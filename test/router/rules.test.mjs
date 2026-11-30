// The rules of design E (R1 to R5) and E8's decision, as the ONE set the router, the launcher and the chat ask at a
// reply's end. Pure: every fact comes in. Labels Plan A, Plan B, Max, Max 2; no real account.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { COMPACT_RESERVE, FIXED_RESERVE, compactFirst, reserveFor, replyEnd, waitInstead, wallOf } from '../../src/router/rules.mjs';

const plan = (left, o = {}) => ({ billing: 'plan', subscription: true, windows: { fiveHour: { left } }, ...o });

test('R1 reserve: the fixed 5% (design A: 95%) until three replies are measured, then twice the median of the last five', () => {
  assert.deepEqual(reserveFor([]), { pct: FIXED_RESERVE, measured: false });
  assert.deepEqual(reserveFor([3, 4]), { pct: FIXED_RESERVE, measured: false });
  assert.deepEqual(reserveFor([6, 2, 4]), { pct: 8, measured: true });
  assert.deepEqual(reserveFor([9, 9, 1, 2, 3, 4]), { pct: 6, measured: true }, 'only the last five: 9,1,2,3,4 → median 3');
  assert.deepEqual(reserveFor([1, 1, 1], { compactAhead: true }), { pct: FIXED_RESERVE + COMPACT_RESERVE, measured: true }, 'a compaction ahead keeps its room too (over the floor)');
  assert.equal(reserveFor([NaN, -1, 'x', 2]).measured, false, 'only real shares count');
});

test('the wall is the tightest window: the week when it has less left than the 5 hours', () => {
  assert.deepEqual(wallOf({ fiveHour: { left: 40 }, week: { left: 3 } }, 5), { name: 'week', left: 3 });
  assert.deepEqual(wallOf({ fiveHour: { left: 4 } }, 5), { name: 'fiveHour', left: 4 });
  assert.equal(wallOf({ fiveHour: { left: 6 } }, 5), null);
  assert.equal(wallOf({}, 5), null, 'no figures: no wall seen (the limit itself still moves it)');
});

test('R1: less than the reserve left on the provider in use → the next of the order, at this reply end, with its reason in one line', () => {
  const r = replyEnd({ mode: 'order', current: 'a', order: ['a', 'b', 'c'], providers: { a: plan(4, { name: 'Max' }), b: plan(80, { name: 'Max 2' }), c: plan(90, { name: 'Plan C' }) }, shares: [] });
  assert.deepEqual({ to: r.to, rule: r.rule }, { to: 'b', rule: 'W' });
  assert.equal(r.why, 'Moved to Max 2 at the end of this reply: Max had 4% of its 5-hour limit left.');
});

test('R1 with a measured reserve: a big conversation moves earlier, a small one later', () => {
  const p = { a: plan(11, { name: 'Max' }), b: plan(80, { name: 'Max 2' }) };
  assert.equal(replyEnd({ mode: 'order', current: 'a', order: ['a', 'b'], providers: p, shares: [6, 6, 6] }).to, 'b', '12% reserve, 11% left');
  assert.equal(replyEnd({ mode: 'order', current: 'a', order: ['a', 'b'], providers: p, shares: [1, 1, 1] }), null, '2% reserve, 11% left: stays');
});

test('R1: a next one that is out, below the kind, or itself at the wall is passed over; nobody to go to: it stays (the limit moves it later)', () => {
  const p = { a: plan(3, { name: 'Max' }), b: plan(2, { name: 'Max 2' }), c: plan(70, { name: 'Plan C', out: true }), d: plan(70, { name: 'Plan D', belowKind: true }), e: plan(50, { name: 'Plan E' }) };
  assert.equal(replyEnd({ mode: 'order', current: 'a', order: ['a', 'b', 'c', 'd', 'e'], providers: p, shares: [] }).to, 'e');
  assert.equal(replyEnd({ mode: 'order', current: 'a', order: ['a', 'b', 'c', 'd'], providers: p, shares: [] }), null);
  const week = replyEnd({ mode: 'order', current: 'a', order: ['a', 'e'], providers: { a: { ...plan(60, { name: 'Max' }), windows: { fiveHour: { left: 60 }, week: { left: 2 } } }, e: p.e }, shares: [] });
  assert.equal(week.why, 'Moved to Plan E at the end of this reply: Max had 2% of its weekly limit left.');
});

test('R1 where Hoprig chooses: a plan account before one billed by use, whatever the order', () => {
  const p = { a: plan(3, { name: 'Max' }), k: { name: 'Plan K', billing: 'use', windows: {} }, b: plan(60, { name: 'Max 2' }) };
  assert.equal(replyEnd({ mode: 'choose', current: 'a', order: ['a', 'k', 'b'], providers: p, shares: [] }).to, 'b');
  assert.equal(replyEnd({ mode: 'order', current: 'a', order: ['a', 'k', 'b'], providers: p, shares: [] }).to, 'k', 'My order: the order decides where');
});

test('R2: on a provider billed by use, back to a plan account with room at this reply end (both modes); never to one at its wall', () => {
  const p = { k: { name: 'Plan K', billing: 'use', windows: {} }, a: plan(50, { name: 'Max' }) };
  const r = replyEnd({ mode: 'choose', current: 'k', order: ['k', 'a'], providers: p, shares: [] });
  assert.deepEqual({ to: r.to, rule: r.rule }, { to: 'a', rule: 'B' });
  assert.equal(r.why, 'Back on Max: it was cheaper than staying on Plan K, which is billed for every use.');
  assert.equal(replyEnd({ mode: 'choose', current: 'k', order: ['k', 'a'], providers: { ...p, a: plan(3, { name: 'Max' }) }, shares: [] }), null);
  assert.equal(replyEnd({ mode: 'choose', current: 'k', order: ['k', 'a'], providers: { ...p, a: plan(50, { name: 'Max', out: true }) }, shares: [] }), null);
});

test('R2 in My order: only to a plan the order puts before the paid one', () => {
  const p = { k: { name: 'Plan K', billing: 'use', windows: {} }, a: plan(50, { name: 'Max' }) };
  assert.equal(replyEnd({ mode: 'order', current: 'k', order: ['k', 'a'], providers: p, shares: [] }), null, 'the order puts the paid one first: his word');
  assert.equal(replyEnd({ mode: 'order', current: 'k', order: ['a', 'k'], providers: p, shares: [] }).to, 'a');
});

test('R4: between two plans nothing moves back at a reply end while the provider in use has room', () => {
  const p = { a: plan(90, { name: 'Max' }), b: plan(40, { name: 'Max 2' }) };
  assert.equal(replyEnd({ mode: 'choose', current: 'b', order: ['a', 'b'], providers: p, shares: [] }), null);
  assert.equal(replyEnd({ mode: 'order', current: 'b', order: ['a', 'b'], providers: p, shares: [] }), null, 'My order keeps its own way back (0.4.4); this set adds no other');
});

test('R5: at a limit, wait for a reset within 3 minutes only when the next is billed by use and the reset is exact', () => {
  const now = 1_000_000;
  assert.deepEqual(waitInstead({ until: now + 120_000, exact: true, now, nextBilled: true }), { ms: 120_000, minutes: 2 });
  assert.equal(waitInstead({ until: now + 120_000, exact: true, now, nextBilled: false }), null, 'toward a plan: move at once');
  assert.equal(waitInstead({ until: now + 240_000, exact: true, now, nextBilled: true }), null, 'over 3 minutes: the work does not stop');
  assert.equal(waitInstead({ until: now + 60_000, exact: false, now, nextBilled: true }), null, 'an estimated end is no reason to wait');
  assert.equal(waitInstead({ until: now - 1, exact: true, now, nextBilled: true }), null);
});

test('E8: compact on the old provider first when the conversation is over half of the next provider window; its reserve', () => {
  assert.deepEqual(compactFirst({ size: 120_000, nextWindow: 200_000 }), { compact: true, reservePct: COMPACT_RESERVE });
  assert.deepEqual(compactFirst({ size: 90_000, nextWindow: 200_000 }), { compact: false, reservePct: 0 });
  assert.deepEqual(compactFirst({ size: 120_000, nextWindow: null }), { compact: false, reservePct: 0 }, 'a window not known: Claude Code shortens by itself on the next one');
  assert.deepEqual(compactFirst({ size: null, nextWindow: 200_000 }), { compact: false, reservePct: 0 });
});

test('R1 with E8: when the move ahead needs a compaction, the reserve holds room for it, and the answer says compact first', () => {
  const p = { a: plan(7, { name: 'Max' }), b: plan(80, { name: 'Max 2', window: 200_000 }) };
  const r = replyEnd({ mode: 'order', current: 'a', order: ['a', 'b'], providers: p, shares: [3, 3, 3], size: 150_000 });
  assert.equal(r.to, 'b', '6% for two replies and 2% for the compaction: 7% left is under it');
  assert.equal(r.compactFirst, true);
  assert.equal(replyEnd({ mode: 'order', current: 'a', order: ['a', 'b'], providers: p, shares: [3, 3, 3], size: 50_000 }), null, 'small enough: 6% reserve, 7% left, stays');
});
