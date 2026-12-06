// A5 of the preview lane: an app that sends the browser to a loopback address that is NOT its own port (it read its
// own address from a setting, here SITE_URL=http://localhost:3000 in .env) sets the view's hint { to }; the redirect
// itself goes to the browser as the app sent it.
import assert from 'node:assert/strict';
import test from 'node:test';
import { sandbox } from '../server/helpers.mjs';
import { backendOf, fakeTunnels, post, recipe, shopWeb, skip, until , noData } from './unitkit.mjs';
import { ownPorts } from './ownports.mjs';

const box = sandbox('preview-proxy-hint');
const backend = backendOf('pvhint');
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

test('A5: a redirect to another loopback address sets the hint; none before', { skip }, async () => {
  const dir = shopWeb(box);
  store.setRecipe(dir, cleanRecipe({ run: recipe().run }).recipe); // no address setting: the app keeps its .env one
  const tunnels = fakeTunnels();
  const u = makeUnits({ dataPlan: noData, runner, tunnels, every: 200 });
  await u.start(dir, { host: 'pc.example.com' });
  const v = await until(() => (u.view(dir).state === 'running' ? u.view(dir) : null));
  assert.equal(v.hint, null);
  const r = await post(tunnels.made[0].url, '/login');
  assert.equal(r.headers.location, 'http://localhost:3000/account');
  assert.deepEqual(u.view(dir).hint, { to: 'http://localhost:3000/account' });
  await u.stop(dir);
  await tunnels.closeAll();
});
