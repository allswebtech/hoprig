// A5 of the preview lane, with the amendment (the link is public, so the phone gets the link itself, no ticket):
// POST /api/preview/phone of a public unit → { url: its link, until: null }; a unit on this computer gets its temporary
// address first, and an app with an address setting starts again with it.
import assert from 'node:assert/strict';
import test from 'node:test';
import { sandbox } from '../server/helpers.mjs';
import { backendOf, fakeTunnels, post, recipe, shopWeb, skip, until , noData } from './unitkit.mjs';
import { ownPorts } from './ownports.mjs';

const box = sandbox('preview-phone-link');
const backend = backendOf('pvphone');
const { makeRunner } = await import('../../src/preview/runner.mjs');
const { makeUnits } = await import('../../src/preview/unit.mjs');
const { store } = await import('../../src/preview/store.mjs');
const { cleanRecipe } = await import('../../src/preview/recipe.mjs');
const runner = makeRunner({ backend, ...ownPorts(), every: 150, readySeconds: 60 });
test.after(async () => {
  runner.close();
  await backend.killServer().catch(() => {});
  box.cleanup();
});

test('A5: the phone gets the public link itself', { skip }, async () => {
  const dir = shopWeb(box);
  store.setRecipe(dir, cleanRecipe(recipe()).recipe);
  const tunnels = fakeTunnels();
  const u = makeUnits({ dataPlan: noData, runner, tunnels, every: 200 });
  await u.start(dir, { host: 'localhost:7433' });
  await until(() => u.view(dir).state === 'running');
  assert.deepEqual(await u.phone(dir, 'localhost:7433'), { url: `${tunnels.made[0].url}/`, until: null });
  await u.stop(dir);
  await tunnels.closeAll();
});

test('A5: a unit on this computer gets its temporary address on the press, and the app is told it', { skip }, async () => {
  const dir = shopWeb(box, 'shop2');
  store.setRecipe(dir, cleanRecipe({ ...recipe(), addressEnv: [] }).recipe);
  const tunnels = fakeTunnels();
  const u = makeUnits({ dataPlan: noData, runner, tunnels, every: 200 });
  await u.start(dir, { host: 'localhost:7433' });
  await until(() => u.view(dir).state === 'running');
  assert.equal(tunnels.made.length, 0);
  store.setRecipe(dir, cleanRecipe(recipe()).recipe); // now it names SITE_URL
  const p = await u.phone(dir, 'localhost:7433');
  const link = tunnels.made[0].url;
  assert.deepEqual(p, { url: `${link}/`, until: null });
  assert.equal(u.view(dir).public, true);
  assert.equal((await post(link, '/login')).headers.location, `${link}/account`, 'the app started again with its address');
  await u.stop(dir);
  await tunnels.closeAll();
});
