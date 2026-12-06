// A4 of the preview lane, with the last check's P4: across a restart of the dashboard. A temporary address ends with the
// dashboard (its listener goes with it, so nothing may be reached through the tunnel on a free port). A unit whose
// program lives on (tmux) gets a NEW address at the next start, said as such, and Ready again; a unit whose program
// ended meanwhile is stopped: "Stopped while Hoprig was off. Start makes it again."
import assert from 'node:assert/strict';
import test from 'node:test';
import { sandbox } from '../server/helpers.mjs';
import { backendOf, fakeTunnels, get, recipe, shopWeb, skip, until , noData } from './unitkit.mjs';
import { ownPorts } from './ownports.mjs';

const box = sandbox('preview-unit-restore');
const backend = backendOf('pvrest');
const { makeRunner } = await import('../../src/preview/runner.mjs');
const { makeUnits, WORDS } = await import('../../src/preview/unit.mjs');
const { store } = await import('../../src/preview/store.mjs');
const { cleanRecipe } = await import('../../src/preview/recipe.mjs');
test.after(async () => {
  await backend.killServer().catch(() => {});
  box.cleanup();
});
const runnerOf = () => makeRunner({ backend, ...ownPorts(), every: 150, readySeconds: 60 });

test('A4: the tunnel ends with the dashboard; a living unit gets a new address, said; one whose program ended is stopped', { skip }, async () => {
  const tunnels = fakeTunnels();
  const one = shopWeb(box);
  const two = shopWeb(box, 'shop2');
  for (const d of [one, two]) store.setRecipe(d, cleanRecipe(recipe()).recipe);
  const r1 = runnerOf();
  // Not about a small computer: on one of 4 CPUs (a public test runner) the second start would ask first (needs small).
  const u1 = makeUnits({ dataPlan: noData, runner: r1, tunnels, every: 200, outlives: () => true, small: () => false });
  for (const d of [one, two]) await u1.start(d, { host: 'localhost:7433' });
  await until(() => u1.view(one).state === 'running' && u1.view(two).state === 'running', 60_000, 100, { units: u1, dirs: [one, two] });
  const [a] = tunnels.made;
  const pgid = store.records().find((x) => x.dir === two).pgid;
  await u1.close(); // the dashboard ends; its terminals live on (tmux)
  r1.close();
  assert.equal(tunnels.made.filter((t) => tunnels.alive({ pid: t.pid })).length, 0, 'no tunnel outlives the dashboard');
  process.kill(-pgid, 'SIGKILL'); // the second unit's program ends meanwhile
  await new Promise((res) => setTimeout(res, 500));
  const r2 = runnerOf();
  await r2.restore();
  const u2 = makeUnits({ dataPlan: noData, runner: r2, tunnels, every: 200 });
  await u2.restore();
  const v = await until(() => (u2.view(one).state === 'running' ? u2.view(one) : null), 60_000, 100, { units: u2, dirs: [one, two] });
  assert.notEqual(v.address, `${a.url}/`, 'a new address');
  assert.equal(v.renewed, 'restart');
  assert.match((await get(v.address.replace(/\/$/, ''), '/')).text, /first text/);
  const w = await until(() => (u2.view(two).state === 'stopped' ? u2.view(two) : null), 60_000, 100, { units: u2, dirs: [one, two] });
  assert.equal(w.reason, WORDS.wasOff);
  assert.equal(r2.byDir(two) && ['starting', 'running'].includes(r2.byDir(two).state), false, 'its program is not running');
  await u2.stopAll();
  await u2.close();
  r2.close();
  await tunnels.closeAll();
});
