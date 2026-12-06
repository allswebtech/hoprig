// A5 of the preview lane, with the amendment: a public unit stops by itself after "preview": { "idleMinutes" } without
// a visit (0: never), and says so; an open hot-reload socket is a visit that lasts. (Here a fraction of a minute.)
import assert from 'node:assert/strict';
import test from 'node:test';
import { sandbox } from '../server/helpers.mjs';
import { backendOf, fakeTunnels, get, recipe, shopWeb, skip, until , noData } from './unitkit.mjs';
import { ownPorts } from './ownports.mjs';

const box = sandbox('preview-unit-idle');
const backend = backendOf('pvidle');
const { makeRunner } = await import('../../src/preview/runner.mjs');
const { makeUnits, idleWords } = await import('../../src/preview/unit.mjs');
const { store } = await import('../../src/preview/store.mjs');
const { cleanRecipe } = await import('../../src/preview/recipe.mjs');
const { previewAdapter } = await import('../../src/preview/adapter.mjs');
const runner = makeRunner({ backend, ...ownPorts(), every: 150, readySeconds: 60 });
test.after(async () => {
  runner.close();
  await backend.killServer().catch(() => {});
  box.cleanup();
});

test('A5: the words of the idle stop', () => {
  assert.equal(idleWords(120), 'Stopped after 2 hours without a visit.');
  assert.equal(idleWords(60), 'Stopped after 1 hour without a visit.');
  assert.equal(idleWords(30), 'Stopped after 30 minutes without a visit.');
});

test('A5: a public unit without a visit stops by itself and says why; with idleMinutes 0 it runs on', { skip }, async () => {
  const dir = shopWeb(box);
  store.setRecipe(dir, cleanRecipe(recipe()).recipe);
  const tunnels = fakeTunnels();
  const min = 0.05; // 3 s
  const u = makeUnits({ dataPlan: noData, runner, tunnels, every: 200, lookMs: 300, idleMinutes: () => min });
  await u.start(dir, { host: 'localhost:7433' });
  await until(() => u.view(dir).state === 'running');
  await get(tunnels.made[0].url, '/health');
  // The view says stopped (with its reason) as soon as the idle stop begins; the program and its tunnel end after.
  const v = await until(() => (u.view(dir).state === 'stopped' && runner.byDir(dir) === null && !tunnels.alive({ pid: tunnels.made[0].pid }) ? u.view(dir) : null), 30_000);
  assert.equal(v.reason, idleWords(min));
  assert.equal(runner.byDir(dir), null, 'the program ended');
  assert.equal(tunnels.alive({ pid: tunnels.made[0].pid }), false, 'its tunnel ended');
  const dir2 = shopWeb(box, 'shop2');
  store.setRecipe(dir2, cleanRecipe(recipe()).recipe);
  const w = makeUnits({ dataPlan: noData, runner, tunnels, every: 200, lookMs: 300, idleMinutes: () => 0 });
  await w.start(dir2, { host: 'localhost:7433' });
  await until(() => w.view(dir2).state === 'running');
  await new Promise((r) => setTimeout(r, 4000));
  assert.equal(w.view(dir2).state, 'running');
  await w.stop(dir2);
  await tunnels.closeAll();
});

test('A5: while the idle stop runs, every look that says stopped says why: never the plain words of a Stop', { skip }, async () => {
  const dir = shopWeb(box, 'shop3');
  store.setRecipe(dir, cleanRecipe(recipe()).recipe);
  const tunnels = fakeTunnels();
  const min = 0.05;
  // The runner's own stopped state ("Stopped.") lasts while its stop ends the program and waits for the port: held
  // here for a while, as a loaded computer holds it.
  const real = previewAdapter(runner);
  let held = false;
  const adapter = {
    ...real,
    state: (d) => (held ? { ...real.state(d), state: 'stopped', reason: 'Stopped.' } : real.state(d)),
    async stop(d) {
      held = true;
      await new Promise((r) => setTimeout(r, 800));
      await real.stop(d);
      held = false;
    },
  };
  const u = makeUnits({ dataPlan: noData, runner, tunnels, adapter, every: 200, lookMs: 300, idleMinutes: () => min });
  await u.start(dir, { host: 'localhost:7433' });
  await until(() => u.view(dir).state === 'running');
  const seen = new Set();
  await until(() => {
    const v = u.view(dir);
    if (v.state === 'stopped') seen.add(v.reason);
    return v.state === 'stopped' && !held && runner.byDir(dir) === null;
  }, 30_000, 20);
  assert.deepEqual([...seen], [idleWords(min)]);
  await tunnels.closeAll();
});
