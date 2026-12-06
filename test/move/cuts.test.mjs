// A move can be cut anywhere. For each step of the move, in turn: the old computer (alpha) killed, the new computer (gamma)
// killed, or the link lost; then the waits that follow (the fake clock). After each: exactly one computer acts as the hub,
// or alpha is the hub again with nothing queued (no notice is carried to the linked computers, its providers are back).
// What a unit test cannot express is said in the last test.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { moveWorld } from './world.mjs';

const { loadConfig, saveConfig } = await import('../../src/config.mjs');
const { movedMode } = await import('../../src/move/mode.mjs');
const S = await import('../../src/move/stage.mjs');
const { readOutgoing } = await import('../../src/move/send.mjs');
const { setSwapping } = await import('../../src/move/kept.mjs');
const { enterMoved } = await import('../../src/move/moved.mjs');

/** A world whose moves carry a follow plan, with a spy where the notices would be queued. */
async function world(name) {
  const W = await moveWorld(name);
  const spy = { queued: 0, aborted: 0, become: 0 };
  W.spy = spy;
  W.featureOpts = {
    followWire: true,
    handOverTo: async () => { spy.queued++; },
    followDeps: {
      prepare: async () => ({ to: { label: 'gamma', id: W.N.id, url: 'https://gamma.example.test' }, epoch: 1, grants: {} }),
      abort: async () => { spy.aborted++; },
      become: async () => { spy.become++; },
    },
  };
  W.rebuild();
  return W;
}

async function press(W) {
  const look = await W.page(W.A, 'POST', '/api/move/look', {});
  const r = await W.page(W.A, 'POST', '/api/move/start', { to: 'gamma', typed: 'gamma', seen: look.json.seen });
  assert.equal(r.status, 200, JSON.stringify(r));
}

/** The waits after a cut: both computers look now and then, over three hours and more. */
async function settle(W) {
  for (const step of [20_000, 60_000, 600_000, 3 * 3600_000, 3 * 3600_000]) {
    W.clock.t += step;
    W.N.use();
    await W.page(W.N, 'GET', '/api/move/state'); // the receiver's own look heals a cut swap
    await W.tickOf(W.A);
  }
}

function verdict(W, what, { moved = false } = {}) {
  const { A, N, spy } = W;
  A.use();
  const aHub = movedMode() === null;
  const aHas = fs.existsSync(path.join(A.home, '.profiles', 'shop-api.env'));
  const queuedA = readOutgoing();
  N.use();
  const nHub = Number(loadConfig().hubEpoch) > 0;
  const nHas = fs.existsSync(path.join(N.home, '.profiles', 'shop-api.env'));
  assert.notEqual(aHub, nHub, `${what}: exactly one hub (alpha ${aHub}, gamma ${nHub})`);
  if (moved) {
    assert.ok(nHub && nHas, `${what}: gamma has the providers`);
    assert.equal(spy.queued, 1, `${what}: the linked computers are told once`);
  } else {
    assert.ok(aHub && aHas, `${what}: alpha is the hub with its providers`);
    assert.equal(nHas, false, `${what}: gamma holds nothing`);
    assert.equal(spy.queued, 0, `${what}: nothing was queued for the linked computers`);
    assert.equal(queuedA, null, `${what}: no move is still waiting on alpha`);
    const st = S.readState();
    assert.ok(!st || st.status === 'staged', `${what}: gamma is not mid-swap`);
  }
}

const cases = {
  'alpha killed after the three presses, before gamma pressed anything': async () => {},
  'gamma killed after it prepared, before alpha was asked (state left confirming)': async (W) => {
    W.N.use();
    const s = S.readState();
    S.writeState({ ...s, status: 'confirming', kept: path.join(W.N.home, '.state', 'move-kept', 'kept-cut') });
  },
  'alpha killed after its mark, before its backup': async (W) => {
    W.A.use();
    saveConfig({ movedTo: { label: 'gamma', id: 'x', at: W.clock.t, epoch: 1 } });
    W.handoverBy = W.N; // nobody hands over: the wait runs out
    assert.equal((await W.page(W.N, 'POST', '/api/move/confirm', {})).status, 409);
    W.handoverBy = null;
  },
  'alpha killed after its backup, before its pending record': async (W) => {
    W.A.use();
    await enterMoved({ to: { label: 'gamma', id: W.N.id }, epoch: 1, gw: W.gwA, dir: W.A.ws, projects: W.A.projects, now: W.clock.t });
    W.handoverBy = W.N;
    assert.equal((await W.page(W.N, 'POST', '/api/move/confirm', {})).status, 409);
    W.handoverBy = null;
  },
  'gamma killed while alpha handed over (its wait runs out)': async (W) => {
    W.featureOpts = { ...W.featureOpts, handover: async () => {
      await W.tickOf(W.A); // alpha sees confirming and hands over
      W.N.use();
      throw new Error('gamma was killed');
    } };
    W.rebuild();
    assert.equal((await W.page(W.N, 'POST', '/api/move/confirm', {})).status, 409);
  },
  'gamma killed in its swap (state left confirming and handed) after alpha handed over': async (W) => {
    W.N.use();
    const s = S.readState();
    S.writeState({ ...s, status: 'confirming', kept: path.join(W.N.home, '.state', 'move-kept', 'kept-cut') });
    setSwapping(true); // the swap is running in gamma, as in a live confirm
    await W.tickOf(W.A); // alpha hands over (moved, pending) and tells gamma
    W.A.use();
    assert.notEqual(movedMode(), null, 'alpha handed over');
    W.N.use();
    assert.equal(S.readState().handed, true);
    setSwapping(false); // gamma is killed here: a new process has no swap running, its state says confirming and handed
  },
  'the link lost after alpha handed over, before gamma heard it': async (W) => {
    W.dropPaths = ['/api/move/handedover'];
    W.featureOpts = { ...W.featureOpts, handover: async () => {
      await W.tickOf(W.A);
      W.N.use();
      throw new Error('no answer in time');
    } };
    W.rebuild();
    assert.equal((await W.page(W.N, 'POST', '/api/move/confirm', {})).status, 409);
    W.dropPaths = [];
  },
  'the link lost for a long time after alpha handed over, then back': async (W) => {
    W.featureOpts = { ...W.featureOpts, handover: async () => {
      await W.tickOf(W.A);
      W.linkDown = true;
      W.N.use();
      throw new Error('no answer in time');
    } };
    W.rebuild();
    assert.equal((await W.page(W.N, 'POST', '/api/move/confirm', {})).status, 409);
    W.clock.t += 20 * 60_000;
    await W.tickOf(W.A); // still down: alpha must not decide anything
    W.A.use();
    assert.notEqual(movedMode(), null, 'alpha waits while it cannot see gamma');
    W.linkDown = false;
  },
};

for (const [what, cut] of Object.entries(cases)) {
  test(`cut: ${what}`, async () => {
    const W = await world(`hmove-cut-${Object.keys(cases).indexOf(what)}`);
    try {
      await press(W);
      await cut(W);
      await settle(W);
      verdict(W, what);
    } finally {
      W.cleanup();
    }
  });
}

test('control and cuts after the swap: gamma is the hub, alone, and alpha tells the linked computers once', async () => {
  const W = await world('hmove-cut-ok');
  try {
    await press(W);
    W.featureOpts = { ...W.featureOpts, handover: async () => {
      await W.tickOf(W.A);
      W.N.use();
      const { readState } = S;
      assert.equal(readState().handed, true);
    } };
    W.rebuild();
    const cc = await W.page(W.N, 'POST', '/api/move/confirm', {});
    assert.equal(cc.status, 200, JSON.stringify(cc));
    // alpha is killed here and starts again: its record says pending, it looks at gamma and finds it the hub
    W.rebuild();
    W.A.use();
    W.featA.start();
    await settle(W);
    verdict(W, 'after the swap', { moved: true });
  } finally {
    W.cleanup();
  }
});

test('what this test cannot express', () => {
  // Real processes: a kill in the middle of one write (the files are written whole by replace, so a half file is not made
  // here), the real follow keeper with the linked computers (test/follow/failedmove.test.mjs covers the notice side), and
  // two machines whose clocks differ. A kill of gamma between its swap and the clearing of its state is not cut here: it is
  // put back by its journal (test/move/faults.test.mjs), which leaves alpha to restore after 45 seconds.
  assert.ok(true);
});
