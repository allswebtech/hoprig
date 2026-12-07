// Failed background jobs on linked computers reach the owner whatever "Look at my other computers too" says
// (src/operator/rooms.mjs jobsWatch): read every 30 minutes from computers that are online, pushed once per job a day.
import assert from 'node:assert/strict';
import test from 'node:test';
import { jobsWatch, JOBS_EVERY_MS } from '../../src/operator/rooms.mjs';
import { healthFeature } from '../../src/machines/health.mjs';

const clock = (t) => ({ t, now() { return this.t; } });

test('read every 30 minutes, the first 5 minutes after the start; pushed once per job and day', async () => {
  const c = clock(Date.parse('2026-12-07T06:00:00Z'));
  const asked = [];
  const pushed = [];
  let answer = { box: ['daily.service'], off: null };
  const w = jobsWatch({ units: (n) => (asked.push(n), answer[n]), notify: (ev) => pushed.push(ev), machines: () => [{ name: 'box' }, { name: 'off' }], now: () => c.now() });
  await w.tick();
  assert.deepEqual(asked, [], 'nothing at the start');
  c.t += 5 * 60_000;
  await w.tick();
  assert.deepEqual(asked.sort(), ['box', 'off']);
  assert.equal(pushed.length, 1);
  assert.match(pushed[0].message, /daily\.service on box/);
  assert.deepEqual(w.failed('box'), ['daily.service']);
  assert.deepEqual(w.failed('off'), [], 'a computer that is not online says nothing');
  await w.tick();
  assert.equal(asked.length, 2, 'not again within 30 minutes');
  c.t += JOBS_EVERY_MS;
  await w.tick();
  assert.equal(pushed.length, 1, 'the same job the same day is not pushed again');
  answer = { box: ['daily.service', 'bad name;rm'], off: null };
  c.t += 24 * 3600_000;
  await w.tick();
  assert.equal(pushed.length, 2, 'the next day it is pushed again');
  assert.deepEqual(w.failed('box'), ['daily.service'], 'a name that is not a unit name is dropped');
  answer = { box: [], off: null };
  c.t += JOBS_EVERY_MS;
  await w.tick();
  assert.deepEqual(w.failed('box'), [], 'gone once it no longer fails');
  assert.equal(pushed.length, 2);
});

test('GET /api/health?units=1 answers only the failed job names', async () => {
  const f = healthFeature({}, { units: async () => ({ hoprig: 'health', units: ['daily.service'] }) });
  const [, re, fn] = f.routes[0];
  assert.ok(re.test('/api/health'));
  assert.deepEqual(await fn({}, null, new URLSearchParams('units=1')), { hoprig: 'health', units: ['daily.service'] });
});
