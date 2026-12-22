// The API's 24-hour customer service window: free-form messages only while it is open, which is
// 24 hours after the customer's last message; outside it only an approved template. Pure: no file, no network.
import assert from 'node:assert/strict';
import { test } from 'node:test';

const W = await import('../../../src/desk/api/window.mjs');
const H = 60 * 60 * 1000;
const T = Date.UTC(2026, 11, 21, 9, 0, 0);

test('window: open for 24 hours after the last message in, closed at the edge and after', () => {
  assert.equal(W.WINDOW_MS, 24 * H);
  assert.deepEqual(W.windowOf(T, T), { kind: 'api', open: true, closesAt: T + 24 * H });
  assert.deepEqual(W.windowOf(T, T + 24 * H - 1), { kind: 'api', open: true, closesAt: T + 24 * H });
  assert.deepEqual(W.windowOf(T, T + 24 * H), { kind: 'api', open: false, closesAt: T + 24 * H });
  assert.deepEqual(W.windowOf(T, T + 30 * H), { kind: 'api', open: false, closesAt: T + 24 * H });
});

test('window: no message in yet means closed, a time in the future is not trusted past now', () => {
  assert.deepEqual(W.windowOf(null, T), { kind: 'api', open: false, closesAt: null });
  assert.deepEqual(W.windowOf(undefined, T), { kind: 'api', open: false, closesAt: null });
  assert.deepEqual(W.windowOf(0, T), { kind: 'api', open: false, closesAt: null });
  // a clock that ran ahead on the other side never keeps a window open longer than 24 hours from now
  assert.deepEqual(W.windowOf(T + 5 * H, T), { kind: 'api', open: true, closesAt: T + 24 * H });
  for (const bad of ['x', NaN, -1, 1.5, {}]) assert.deepEqual(W.windowOf(bad, T), { kind: 'api', open: false, closesAt: null }, String(bad));
});

test('window: what may go out (free form only while open, a template always)', () => {
  assert.equal(W.mayGo({ template: false, lastIn: T, now: T + H }), true);
  assert.equal(W.mayGo({ template: false, lastIn: T, now: T + 24 * H }), false);
  assert.equal(W.mayGo({ template: false, lastIn: null, now: T }), false);
  assert.equal(W.mayGo({ template: true, lastIn: null, now: T }), true);
  assert.equal(W.mayGo({ template: true, lastIn: T, now: T + 48 * H }), true);
});
