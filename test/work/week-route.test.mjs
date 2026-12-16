// GET and POST /api/work/week (src/work/feature.mjs): Home's one line, the table, the one row, and the owner's press on it.
import assert from 'node:assert/strict';
import test from 'node:test';
import { tempWork } from './helpers.mjs';

const t = tempWork('work-week');
test.after(() => t.cleanup());
const { workFeature } = await import('../../src/work/feature.mjs');
const U = await import('../../src/work/use.mjs');

const NOW = Date.parse('2026-11-29T12:00:00.000Z');
const DAY = 86_400_000;
const f = workFeature({ config: () => ({ work: { timeZone: 'UTC' } }), readJson: async () => ({}) }, { now: () => new Date(NOW) });
const route = (method, url) => f.routes.find(([m, re]) => m === method && re.test(url));
const owner = { headers: {} };
let n = 0;
const keep = (ago, x = {}) => U.keepUse({ id: `t${++n}`, at: new Date(NOW - ago * DAY).toISOString(), source: 'mission', kind: 'coder', tokens: 4000, minutes: 5, first: true, ...x });

test('nothing kept: no line, no row', async () => {
  const j = await route('GET', '/api/work/week')[2](owner, null, new URLSearchParams());
  assert.deepEqual(j, { week: null });
});

test('a week of work gives the line, the table and, at 10 tasks 15 points down, the one row', async () => {
  for (let i = 0; i < 20; i += 1) keep(12);
  for (let i = 0; i < 6; i += 1) keep(1);
  for (let i = 0; i < 4; i += 1) keep(1, { first: false });
  const j = (await route('GET', '/api/work/week')[2](owner, null, new URLSearchParams())).week;
  assert.match(j.line, /^This week: 10 tasks done, 4k tokens and about 5 min each, 6 right first time\./);
  assert.equal(j.table.rows[0].kind, 'coder');
  assert.equal(j.alarm.model, 'fable');
  assert.match(j.alarm.text, /Use Fable for code\?$/);
});

test('Use sets the override and the row goes; Undo brings the row back; Keep is silent', async () => {

  const body = (b) => ({ headers: {}, body: b });
  const f2 = workFeature({ config: () => ({ work: { timeZone: 'UTC' } }), readJson: async (req) => req.body }, { now: () => new Date(NOW) });
  const p = f2.routes.find(([m, re]) => m === 'POST' && re.test('/api/work/week'))[2];
  const g = f2.routes.find(([m, re]) => m === 'GET' && re.test('/api/work/week'))[2];
  let w = (await p(body({ kind: 'coder', action: 'use' }), null)).week;
  assert.equal(w.alarm, null);
  assert.deepEqual(w.overrides, [{ kind: 'coder', label: 'Code', model: 'fable' }]);
  w = (await p(body({ kind: 'coder', action: 'undo' }), null)).week;
  assert.ok(w.alarm);
  w = (await p(body({ kind: 'coder', action: 'keep' }), null)).week;
  assert.equal(w.alarm, null);
  assert.equal((await g(owner, null, new URLSearchParams())).week.overrides.length, 0);
  await assert.rejects(p(body({ kind: 'coder', action: 'down' }), null), /use, keep or undo/);
  await assert.rejects(p(body({ kind: 'coder', action: 'use', extra: 1 }), null), /extra/);
  await assert.rejects(p({ headers: { authorization: 'Bearer tia_x' }, body: { kind: 'coder', action: 'use' } }, null), /owner's only/);

});

test('syncing reads the finished runs of a made history once', async () => {
  const { makeHistory } = await import('./pulsehome.mjs');
  const { syncUse } = await import('../../src/work/pulse.mjs');
  const h = await makeHistory(t);
  const first = await syncUse(h.place);
  assert.ok(first > 0, 'the made history has finished runs');
  assert.equal(await syncUse(h.place), 0, 'a second look writes nothing');
  assert.equal(await syncUse(null), 0);
  assert.ok(U.readUse().some((r) => r.source === 'work'));
});
