// The close table of a QR link (src/desk/qr/reconnect.mjs): which close codes end the link, which come back, how long
// to wait, and which ones count towards the end. Pure: no socket, no clock.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { closeAction, backoffMs, CLOSE_TABLE, COUNTED_MAX, codeOf } from '../../../src/desk/qr/reconnect.mjs';

test('401, 403, 411 and 440 end the link and never come back by themselves', () => {
  assert.deepEqual(closeAction(401), { act: 'end', reason: 'logged-out', relink: true, forget: true });
  assert.deepEqual(closeAction(411), { act: 'end', reason: 'logged-out', relink: true, forget: true });
  assert.deepEqual(closeAction(403), { act: 'end', reason: 'banned', relink: false, forget: false });
  assert.deepEqual(closeAction(440), { act: 'end', reason: 'replaced', relink: true, forget: false });
});

test('515 comes back at once; 408, 428 and 503 come back later and are never counted', () => {
  assert.deepEqual(closeAction(515, { counted: 3 }), { act: 'retry', delayMs: 0, counted: 3 });
  for (const code of [408, 428, 503, 502, 504]) {
    const a = closeAction(code, { attempt: 1, counted: 2 });
    assert.equal(a.act, 'retry', String(code));
    assert.equal(a.counted, 2, `${code} is not counted`);
    assert.equal(a.delayMs, 2000);
  }
  // a close without a code (the network went, a plain Error) is the network: back later, not counted
  assert.deepEqual(closeAction(null, { attempt: 0 }), { act: 'retry', delayMs: 1000, counted: 0 });
});

test('500 counts: back later, and the fifth in a row ends the link as changed', () => {
  let counted = 0;
  for (let i = 1; i < COUNTED_MAX; i += 1) {
    const a = closeAction(500, { attempt: i, counted });
    assert.equal(a.act, 'retry');
    assert.equal(a.counted, i);
    counted = a.counted;
  }
  assert.deepEqual(closeAction(500, { attempt: COUNTED_MAX, counted }), { act: 'end', reason: 'changed', relink: true, forget: false });
});

test('a code outside the table ends the link as changed (WhatsApp changed something)', () => {
  assert.deepEqual(closeAction(499), { act: 'end', reason: 'changed', relink: false, forget: false });
  assert.deepEqual(closeAction(777), { act: 'end', reason: 'changed', relink: false, forget: false });
});

test('the wait doubles and stays at 60 s at most', () => {
  assert.deepEqual([0, 1, 2, 3, 4, 5, 6, 7, 20].map(backoffMs), [1000, 2000, 4000, 8000, 16000, 32000, 60000, 60000, 60000]);
});

test('codeOf reads a Boom code, a plain error and nothing', () => {
  assert.equal(codeOf({ error: { output: { statusCode: 401 } } }), 401);
  assert.equal(codeOf({ error: new Error('socket hang up') }), null);
  assert.equal(codeOf(undefined), null);
  assert.equal(codeOf({ error: { output: { statusCode: '401' } } }), null, 'only a whole number');
  // every code of the table is a whole number with one act
  for (const [code, row] of Object.entries(CLOSE_TABLE)) assert.ok(Number.isSafeInteger(Number(code)) && ['end', 'retry', 'now', 'count'].includes(row.act), code);
});
