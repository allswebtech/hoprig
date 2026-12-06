// A busy address service (Cloudflare refuses a quick tunnel with a 429): the unit does not fail at the first press. It
// stays starting, says that the address service is busy and when it tries again, tries up to three times with a
// growing wait (here short ones of the test's own), and only then fails with one sentence and Try again.
import assert from 'node:assert/strict';
import test from 'node:test';
import { sandbox } from '../server/helpers.mjs';
import { backendOf, fakeTunnels, get, noData, recipe, shopWeb, skip, until } from './unitkit.mjs';
import { ownPorts } from './ownports.mjs';

const box = sandbox('preview-unit-busy');
const backend = backendOf('pvbusy');
const { makeRunner } = await import('../../src/preview/runner.mjs');
const { makeUnits, WORDS, BUSY_WAITS_MS } = await import('../../src/preview/unit.mjs');
const { stateWords } = await import('../../src/preview/words.mjs');
const { store } = await import('../../src/preview/store.mjs');
const { cleanRecipe } = await import('../../src/preview/recipe.mjs');
const runner = makeRunner({ backend, ...ownPorts(), every: 150, readySeconds: 60 });
test.after(async () => {
  runner.close();
  await backend.killServer().catch(() => {});
  box.cleanup();
});

test('the product waits longer each time, three times', () => {
  assert.equal(BUSY_WAITS_MS.length, 3);
  assert.ok(BUSY_WAITS_MS[0] < BUSY_WAITS_MS[1] && BUSY_WAITS_MS[1] < BUSY_WAITS_MS[2]);
});

test('refused twice: it stays starting, says it is busy and when it tries again, then the link', { skip }, async () => {
  const dir = shopWeb(box);
  store.setRecipe(dir, cleanRecipe(recipe()).recipe);
  const tunnels = fakeTunnels({ refuse: 2 });
  const u = makeUnits({ dataPlan: noData, runner, tunnels, every: 200, busyWaitsMs: [1500, 2500, 3500] });
  const v = await u.start(dir, { host: 'localhost:7433' });
  assert.equal(v.state, 'starting');
  assert.equal(v.phase, 'address');
  assert.deepEqual([v.busy.attempt, v.busy.of], [1, 3]);
  assert.ok(v.busy.inS >= 1 && v.busy.inS <= 2, String(v.busy.inS));
  assert.equal(v.address, null);
  assert.match(stateWords(v).line, /^The address service is busy\. Hoprig tries again in \d+ s \(1 of 3\)\.$/);
  const second = await until(() => (u.view(dir).busy && u.view(dir).busy.attempt === 2 ? u.view(dir) : null), 10_000, 50);
  assert.match(stateWords(second).line, /\(2 of 3\)/);
  const live = await until(() => (u.view(dir).state === 'running' ? u.view(dir) : null), 60_000);
  assert.equal(tunnels.tries, 3);
  assert.equal(live.busy ?? null, null);
  assert.match((await get(tunnels.made[0].url, '/')).text, /first text/);
  await u.stop(dir);
  await tunnels.closeAll();
});

test('refused every time: after three more tries one sentence and Try again, no log lines', { skip }, async () => {
  const dir = shopWeb(box, 'shop2');
  store.setRecipe(dir, cleanRecipe(recipe()).recipe);
  const tunnels = fakeTunnels({ refuse: 99 });
  const u = makeUnits({ dataPlan: noData, runner, tunnels, every: 200, busyWaitsMs: [300, 400, 500] });
  await u.start(dir, { host: 'localhost:7433' });
  const f = await until(() => (u.view(dir).state === 'failed' ? u.view(dir) : null), 20_000, 50);
  assert.equal(tunnels.tries, 4, 'the first and three more');
  assert.equal(f.reason, WORDS.busy);
  assert.equal(f.retry, true);
  assert.deepEqual(f.tail, []);
  assert.equal(runner.byDir(dir), null, 'no program was started');
  await u.stop(dir);
});

test('Stop while it waits: nothing is tried again', { skip }, async () => {
  const dir = shopWeb(box, 'shop3');
  store.setRecipe(dir, cleanRecipe(recipe()).recipe);
  const tunnels = fakeTunnels({ refuse: 1 });
  const u = makeUnits({ dataPlan: noData, runner, tunnels, every: 200, busyWaitsMs: [800, 800, 800] });
  await u.start(dir, { host: 'localhost:7433' });
  await u.stop(dir);
  await new Promise((r) => setTimeout(r, 1500));
  assert.equal(tunnels.tries, 1);
  assert.equal(u.view(dir).state, 'none');
});
