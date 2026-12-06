// A4 of the preview lane, with the amendment: the address is made FIRST and the program gets it in its environment
// (SITE_URL); the quick tunnel's address is PUBLIC and reaches ONLY the previewed app: /login, /api/state, the
// dashboard's socket path /ws/term, Hoprig's own /__hoprig/ paths and a path with .. asked on the public host get the
// stand-in app's own answer, never the dashboard's or the private proxy's. Restart keeps the address. A tunnel that
// ends by itself: the unit starts again once with a new address, and says so; a second time within 10 minutes it is
// failed. On this computer with no address setting: no tunnel, as before.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { sandbox } from '../server/helpers.mjs';
import { backendOf, fakeTunnels, get, post, recipe, shopWeb, skip, until, upgrade , noData } from './unitkit.mjs';
import { ownPorts } from './ownports.mjs';

const box = sandbox('preview-unit-address');
const backend = backendOf('pvaddr');
const { makeRunner } = await import('../../src/preview/runner.mjs');
const { makeUnits, WORDS } = await import('../../src/preview/unit.mjs');
const { store } = await import('../../src/preview/store.mjs');
const { cleanRecipe } = await import('../../src/preview/recipe.mjs');
const runner = makeRunner({ backend, ...ownPorts(), every: 150, readySeconds: 60 });
test.after(async () => {
  runner.close();
  await backend.killServer().catch(() => {});
  box.cleanup();
});
const running = (u, dir) => until(() => (u.view(dir).state === 'running' ? u.view(dir) : null), 60_000);

test('A4: the app gets its address as SITE_URL; the public address answers with the app only, never a dashboard route', { skip }, async () => {
  const dir = shopWeb(box);
  store.setRecipe(dir, cleanRecipe(recipe()).recipe);
  const tunnels = fakeTunnels();
  const u = makeUnits({ dataPlan: noData, runner, tunnels, every: 200 });
  await u.start(dir, { host: 'localhost:7433' });
  const v = await running(u, dir);
  const link = tunnels.made[0].url;
  assert.deepEqual(v.envKeys, ['SITE_URL']);
  const login = await post(link, '/login');
  assert.equal(login.headers.location, `${link}/account`, 'the app was told its public address, over the .env value');
  for (const p of ['/login', '/api/state', '/api/chats', '/__hoprig/ping', '/__hoprig/enter?t=made-up', '/../api/state', '/%2e%2e/api/state', '/preview/go/x']) {
    const r = await get(link, p);
    assert.match(r.text, /shop stand-in: no page/, `${p}: ${r.status} ${r.text.slice(0, 80)}`);
    assert.equal(r.headers['x-hoprig-preview'], undefined, p);
  }
  assert.equal((await upgrade(link, '/ws/term?name=x')).text, 'Not Found (shop stand-in)');
  assert.equal((await upgrade(link, '/_dev/hmr')).status, 101, 'the hot-reload socket goes through');
  assert.match((await get(link, '/')).text, /first text/, 'no sign-in in front of it');
  const other = await get(`http://shop-admin.example.com:${new URL(link).port}`, '/');
  assert.equal(other.status, 404, 'another name on the listener is refused');
  assert.doesNotMatch(other.text, /stand-in/);
  // Restart keeps the address.
  await u.restart(dir);
  await running(u, dir);
  assert.equal(tunnels.made.length, 1);
  assert.match((await get(link, '/')).text, /first text/);
  await u.stop(dir);
  const after = await get(link, '/').catch(() => null);
  assert.ok(!after || !/first text/.test(after.text), 'after Stop the address is not the app any more');
  assert.equal(store.records().some((r) => r.dir === dir), false, 'no record');
});

test('A4: a tunnel that ends by itself: started again once with a new address, said; a second time within 10 min failed', { skip }, async () => {
  const dir = shopWeb(box, 'shop3');
  store.setRecipe(dir, cleanRecipe(recipe()).recipe);
  const tunnels = fakeTunnels();
  const u = makeUnits({ dataPlan: noData, runner, tunnels, every: 200, lookMs: 300 });
  await u.start(dir, { host: 'localhost:7433' });
  await running(u, dir);
  await tunnels.kill(tunnels.made[0].url);
  const again = await until(() => (tunnels.made.length === 2 && u.view(dir).state === 'running' ? u.view(dir) : null), 60_000);
  assert.equal(again.renewed, true);
  const link = tunnels.made[1].url;
  assert.equal((await post(link, '/login')).headers.location, `${link}/account`, 'the program has the new address');
  await tunnels.kill(link);
  const f = await until(() => (u.view(dir).state === 'failed' ? u.view(dir) : null), 30_000);
  assert.equal(f.reason, WORDS.endedTwice);
  await u.stop(dir);
  await tunnels.closeAll();
});

test('A4: on this computer with no address setting, no tunnel: the local address of before', { skip }, async () => {
  const dir = shopWeb(box, 'shop4');
  store.setRecipe(dir, cleanRecipe({ run: recipe().run }).recipe);
  const tunnels = fakeTunnels();
  const u = makeUnits({ dataPlan: noData, runner, tunnels, every: 200 });
  await u.start(dir, { host: 'localhost:7433' });
  const v = await running(u, dir);
  assert.equal(tunnels.made.length, 0);
  assert.equal(v.public, false);
  await u.stop(dir);
});

test('A4: a page not on this computer gets a temporary address in the same press', { skip }, async () => {
  const dir = shopWeb(box, 'shop5');
  store.setRecipe(dir, cleanRecipe({ run: recipe().run }).recipe);
  const tunnels = fakeTunnels();
  const u = makeUnits({ dataPlan: noData, runner, tunnels, every: 200 });
  await u.start(dir, { host: 'pc.example.com' });
  const v = await running(u, dir);
  assert.equal(tunnels.made.length, 1);
  assert.equal(v.address, `${tunnels.made[0].url}/`);
  await u.stop(dir);
  await tunnels.closeAll();
  assert.ok(fs.existsSync(path.join(box.state, 'previews')));
});
