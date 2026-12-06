// Undo with the new hub alive, in his topology (the old hub can dial the new one, not the other way): alpha's Undo sends the
// ask over its own link with its own one-time number; gamma shows one card; Not now ends it; after seven days the words.
import assert from 'node:assert/strict';
import test from 'node:test';
import { backWorld, expectStatus } from './world.mjs';

const W = await backWorld('hmove-backask');
const { A, N } = W;
test.after(() => W.cleanup());
const DAY = 24 * 3600_000;
const stateOf = async (c) => (await W.page(c, 'GET', '/api/move/state')).json;

test('Undo on alpha sends the ask with its own number to gamma; gamma shows one card', async () => {
  W.calls = [];
  assert.equal((await W.tia(A, 'POST', '/api/move/undo', {})).status, 403, 'never Tia');
  assert.equal((await W.hub(A, 'POST', '/api/move/undo', {})).status, 403, 'never a token');
  const r = await W.page(A, 'POST', '/api/move/undo', {});
  expectStatus(r, 200, 'undo');
  assert.equal(r.json.asked, true);
  const ask = W.calls.find((c) => c.path === '/api/move/back/ask');
  assert.ok(ask, 'the ask went over alpha\'s own link');
  assert.match(ask.body.nonce, /^[0-9a-f]{32}$/);
  const a = await stateOf(A);
  assert.equal(a.undo.phase, 'asked');
  assert.match(a.undo.words, /gamma was asked to move Hoprig back/);
  const n = await stateOf(N);
  assert.deepEqual(n.backAsk, { label: 'alpha', status: 'asked' });
  const s = await W.back('GET', '/api/move/back/state');
  assert.equal(s.json.status, 'asked');
  assert.equal((await W.back('GET', '/api/move/back/part?i=0')).status, 409, 'no part before gamma\'s press');
});

test('the four back routes refuse a hub token, and the cookie routes of gamma refuse the back right and Tia', async () => {
  for (const p of ['/api/move/back/state', '/api/move/back/part?i=0']) assert.equal((await W.hub(N, 'GET', p)).status, 403, p);
  assert.equal((await W.hub(N, 'POST', '/api/move/back/ask', { nonce: 'a'.repeat(32) })).status, 403);
  assert.equal((await W.back('POST', '/api/move/back', { typed: 'alpha' })).status, 403, 'the press is gamma\'s own');
  assert.equal((await W.tia(N, 'POST', '/api/move/back/refuse', {})).status, 403);
});

test('Not now on gamma ends the ask; alpha says so and may ask again', async () => {
  expectStatus(await W.page(N, 'POST', '/api/move/back/refuse', {}), 200, 'refuse');
  assert.equal((await stateOf(N)).backAsk, undefined, 'the card is gone');
  await W.tickOf(A);
  const a = await stateOf(A);
  assert.equal(a.undo.phase, 'refused');
  assert.match(a.undo.words, /gamma said Not now/);
  expectStatus(await W.page(A, 'POST', '/api/move/undo', {}), 200, 'ask again');
  assert.equal((await stateOf(N)).backAsk.status, 'asked');
});

test('after seven days alpha says the undo is over, asks nothing, and shows no button', async () => {
  W.calls = [];
  W.clock.t += 7 * DAY + 60_000;
  const r = await W.page(A, 'POST', '/api/move/undo', {});
  assert.equal(r.status, 410);
  assert.match(r.message, /^Hoprig moved to gamma on .+\. The 7 days to undo are over\.$/);
  assert.equal(W.calls.length, 0, 'nothing is sent');
  const a = await stateOf(A);
  assert.equal(a.undo.over, true);
  assert.equal(a.undo.daysLeft, 0);
});
