// The move back cut at each step. Alpha alone decides, gamma never by a timer. After each cut and the looks that follow:
// exactly one of alpha and gamma is not moved, or the state before (alpha moved, gamma the hub).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { backWorld, expectStatus } from './world.mjs';

const worlds = [];
test.after(() => worlds.forEach((w) => w.cleanup()));
const { movedMode } = await import('../../src/move/mode.mjs');
const { loadConfig } = await import('../../src/config.mjs');

async function ready(name) {
  const W = await backWorld(`hmove-bcut-${name}`);
  worlds.push(W);
  expectStatus(await W.page(W.A, 'POST', '/api/move/undo', {}), 200, 'undo');
  expectStatus(await W.page(W.N, 'POST', '/api/move/back', { typed: 'alpha' }), 200, 'press');
  return W;
}
const hubs = (W) => {
  W.A.use();
  const a = movedMode() === null;
  W.N.use();
  const n = movedMode() === null;
  return { a, n };
};
const undoRecord = (W) => {
  W.A.use();
  try {
    return JSON.parse(fs.readFileSync(path.join(W.A.home, '.state', 'move-undo.json'), 'utf8'));
  } catch {
    return null;
  }
};
/** A restart of alpha's dashboard: a new feature, its start, then its looks. */
async function restartA(W) {
  W.rebuild();
  W.A.use();
  W.featA.start();
  for (let i = 0; i < 3; i++) await W.tickOf(W.A);
}

test('cut before step confirming: nothing changed', async () => {
  const W = await ready('before');
  W.cut = (o) => o.path.startsWith('/api/move/back/part');
  await W.tickOf(W.A);
  W.cut = null;
  assert.deepEqual(hubs(W), { a: false, n: true });
  assert.equal(undoRecord(W).phase, 'asked', 'alpha asks again at its next look');
  await W.tickOf(W.A);
  assert.deepEqual(hubs(W), { a: true, n: false }, 'and then takes Hoprig back');
});

test('every answer of confirming lost, then the link back: alpha repeats, gamma answers handed, one hub', async () => {
  const W = await ready('lost');
  W.cut = (o, r) => Boolean(r && o.body && o.body.step === 'confirming');
  await W.tickOf(W.A);
  W.cut = null;
  assert.deepEqual(hubs(W), { a: false, n: false }, 'gamma moved, alpha did not hear it: nobody commands for that time');
  assert.equal(undoRecord(W).phase, 'confirming-sent');
  await W.tickOf(W.A);
  assert.deepEqual(hubs(W), { a: true, n: false });
  assert.equal(undoRecord(W), null);
});

test('alpha killed before its swap, after gamma moved: at start the step is abort, gamma restores, the state before', async () => {
  const W = await ready('akill');
  W.cut = (o, r) => Boolean(r && o.body && o.body.step === 'confirming');
  await W.tickOf(W.A);
  W.cut = null;
  assert.deepEqual(hubs(W), { a: false, n: false });
  await restartA(W);
  assert.deepEqual(hubs(W), { a: false, n: true }, 'gamma is the hub again, alpha moved');
  assert.equal(undoRecord(W), null);
  W.N.use();
  assert.ok(fs.existsSync(path.join(W.N.home, '.profiles', 'shop-api.env')), 'gamma has its providers back');
});

test('alpha killed after its hub epoch, before step hub was heard: at start the step hub is sent again', async () => {
  const W = await ready('hubdue');
  W.cut = (o) => Boolean(o.body && o.body.step === 'hub');
  await W.tickOf(W.A);
  W.cut = null;
  assert.deepEqual(hubs(W), { a: true, n: false });
  assert.equal(undoRecord(W).phase, 'hub-due');
  await restartA(W);
  assert.deepEqual(hubs(W), { a: true, n: false });
  assert.equal(undoRecord(W), null);
  W.N.use();
  assert.equal((loadConfig().server.tokens || []).some((t) => t.back), false, 'the back right went with step hub');
});

test('alpha killed with the stage half written: at start abort, gamma never moved, the state before', async () => {
  const W = await ready('half');
  W.cut = (o) => Boolean(o.body && o.body.step === 'confirming');
  await W.tickOf(W.A);
  W.cut = null;
  assert.deepEqual(hubs(W), { a: false, n: true }, 'gamma never heard confirming');
  await restartA(W);
  assert.deepEqual(hubs(W), { a: false, n: true });
  assert.equal(undoRecord(W), null);
});
