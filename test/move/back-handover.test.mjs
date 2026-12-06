// The hand-over of the move back, decided by alpha alone: step confirming moves gamma once (a repeat answers handed); alpha
// becomes the hub at gamma's epoch plus one; step hub makes gamma queue the notices with alpha's grants and delete the back
// right; alpha then tells the computers that still hold its token to cancel what waits. One schedule fires once.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { backWorld, expectStatus } from './world.mjs';

const queued = [];
const prepared = [];
const W = await backWorld('hmove-backhand', {
  followWire: true,
  handOverTo: async (o) => { queued.push(o); },
  followDeps: {
    prepare: async (o) => {
      prepared.push(o);
      const { thisComputer } = await import('../../src/workspace/computer.mjs');
      const me = thisComputer();
      return { to: { label: me.label, id: me.id, url: `https://${me.label}.example.test` }, epoch: o.epoch, grants: { delta: `grant-of-${me.label}` } };
    },
    abort: async () => {},
    become: async () => {},
  },
});
const { A, N } = W;
test.after(() => W.cleanup());
const { loadConfig } = await import('../../src/config.mjs');
const { movedMode } = await import('../../src/move/mode.mjs');
const T = await import('../../src/machines/tokens.mjs');

test('alpha takes Hoprig back by itself after the one press on gamma; gamma hands over once, a lost answer is asked again', async () => {
  queued.length = 0;
  expectStatus(await W.page(A, 'POST', '/api/move/undo', {}), 200, 'undo');
  expectStatus(await W.page(N, 'POST', '/api/move/back', { typed: 'alpha' }), 200, 'the press on gamma');
  N.use();
  const nEpoch = Number(loadConfig().hubEpoch);
  let lost = 0;
  W.calls = [];
  W.cut = (o, r) => Boolean(r && o.body && o.body.step === 'confirming' && lost++ === 0); // the first answer is lost
  await W.tickOf(A);
  W.cut = null;
  const steps = W.calls.filter((c) => c.path === '/api/move/back/step').map((c) => c.body.step);
  assert.deepEqual(steps.slice(0, 2), ['confirming', 'confirming'], 'alpha repeats the step whose answer it did not hear');
  assert.equal(W.gwN.calls.filter((c) => c === 'autostart-off').length, 1, 'gamma moved once');
  N.use();
  assert.equal(movedMode().label, 'alpha', 'gamma is no hub');
  assert.equal(movedMode().epoch, nEpoch + 1);
  A.use();
  assert.equal(movedMode(), null, 'alpha is the hub again');
  assert.equal(Number(loadConfig().hubEpoch), nEpoch + 1, 'at gamma\'s epoch plus one');
  assert.ok(W.gwA.calls.includes('autostart-on'), 'its gateway comes back at a boot again');
  assert.equal(fs.existsSync(path.join(A.home, '.state', 'move-undo.json')), false, 'nothing is due any more');
  // gamma queued the notices with alpha's grants, after the hub step only
  assert.equal(queued.length, 1);
  assert.equal(queued[0].plan.to.label, 'alpha');
  assert.equal(queued[0].plan.grants.delta, 'grant-of-alpha');
  assert.equal(prepared.at(-1).from.label, 'gamma', 'the move back prepares from gamma');
  assert.equal(steps.at(-1), 'hub');
  N.use();
  assert.equal(T.storedTokens().some((t) => t.back), false, 'the back right is deleted');
  // alpha tells the computers that still hold its token (not gamma) to cancel what waits for the other hub
  const cancels = W.calls.filter((c) => c.path === '/api/follow/cancel').map((c) => c.machine);
  assert.deepEqual(cancels, ['delta']);
});

test('a step after the end is refused: the back right is gone', async () => {
  const r = await W.back('POST', '/api/move/back/step', { step: 'confirming', nonce: 'a'.repeat(32) });
  assert.equal(r.status, 403, 'the back right is gone');
});

test('one schedule across the move back fires once, on alpha, with a stand-in clock', async () => {
  const S = await import('../../src/automation/schedules.mjs');
  A.use();
  const list = loadConfig().automation.schedules.list.filter((s) => s.id === 's1');
  const data = JSON.parse(fs.readFileSync(path.join(A.home, '.state', 'automation', 'schedules.json'), 'utf8'));
  const t0 = W.clock.t + 30_000;
  assert.equal(S.decide({ schedules: list, lateHours: 6, data, now: t0 }).actions.length, 0, 'the slot already run does not run again');
  const next = Date.UTC(2026, 10, 28, 9, 0, 5);
  const d = S.decide({ schedules: list, lateHours: 6, data, now: next });
  assert.equal(d.actions.length, 1, 'tomorrow it runs once');
  assert.equal(S.decide({ schedules: list, lateHours: 6, data: d.data, now: next + 60_000 }).actions.length, 0);
  N.use();
  assert.ok(movedMode(), 'gamma\'s scheduler is off in moved mode');
});
