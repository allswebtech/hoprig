// A3 of the preview lane: Ready means the link answers. A unit on a quick tunnel (a stand-in relay that answers only
// after 4 s, as a name just made does) goes through the phases app and answer; no view carries an address or an open
// link before it is running; a tunnel that never answers is failed with "The address did not answer within 90 s."
// (here a bound of the test's own) and the tunnel's last lines.
import assert from 'node:assert/strict';
import test from 'node:test';
import { sandbox } from '../server/helpers.mjs';
import { backendOf, fakeTunnels, recipe, shopWeb, skip, until, get , noData } from './unitkit.mjs';
import { ownPorts } from './ownports.mjs';

const box = sandbox('preview-unit-ready');
const backend = backendOf('pvready');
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

test('A3: from the press to Ready no view carries an address; the phases are app, then answer; then the link', { skip }, async () => {
  const dir = shopWeb(box);
  store.setRecipe(dir, cleanRecipe(recipe()).recipe);
  const tunnels = fakeTunnels({ late: 9000 });
  const u = makeUnits({ dataPlan: noData, runner, tunnels, every: 200 });
  const t0 = Date.now();
  const seen = new Set();
  const first = await u.start(dir, { host: 'localhost:7433' });
  assert.equal(first.address, null);
  const live = await until(() => {
    const v = u.view(dir);
    if (v.state !== 'running') {
      assert.equal(v.address ?? null, null, `${v.state}/${v.phase}: an address before Ready`);
      assert.equal(v.open ?? null, null);
      seen.add(v.phase);
      return null;
    }
    return v;
  }, 60_000, 50);
  assert.ok(seen.has('app') && seen.has('answer'), [...seen].join(','));
  assert.ok(Date.now() - t0 >= 9000, 'Ready only once the address answers');
  assert.equal(live.public, true);
  assert.equal(live.address, `${tunnels.made[0].url}/`);
  assert.match((await get(tunnels.made[0].url, '/')).text, /first text/);
  await u.stop(dir);
  await tunnels.closeAll();
});

test('A3: an address that never answers is failed, with its reason and the tunnel\'s last lines; Stop clears it', { skip }, async () => {
  const dir = shopWeb(box, 'shop2');
  store.setRecipe(dir, cleanRecipe(recipe()).recipe);
  const tunnels = fakeTunnels({ late: 10 * 60_000 });
  const u = makeUnits({ dataPlan: noData, runner, tunnels, every: 200, answerMs: 3000 });
  await u.start(dir, { host: 'localhost:7433' });
  const v = await until(() => (u.view(dir).state === 'failed' ? u.view(dir) : null), 60_000);
  assert.equal(v.reason, WORDS.noAnswer);
  assert.ok(v.tail.some((l) => l.includes('Registered tunnel connection')), v.tail.join('\n'));
  assert.equal(v.address, null);
  await u.stop(dir);
  assert.notEqual(u.view(dir).state, 'failed');
  await tunnels.closeAll();
});

test('an address that never answers gets one new address before it fails; the program is told the new one', { skip }, async () => {
  const dir = shopWeb(box, 'shop3');
  store.setRecipe(dir, cleanRecipe(recipe()).recipe);
  const tunnels = fakeTunnels({ deaf: 1 });
  const u = makeUnits({ dataPlan: noData, runner, tunnels, every: 200, answerMs: 3000 });
  await u.start(dir, { host: 'localhost:7433' });
  const v = await until(() => (['running', 'failed'].includes(u.view(dir).state) ? u.view(dir) : null), 60_000);
  assert.equal(v.state, 'running', v.reason);
  assert.equal(tunnels.made.length, 2);
  assert.equal(v.address, `${tunnels.made[1].url}/`);
  assert.equal(tunnels.alive({ pid: tunnels.made[0].pid }), false, 'the first tunnel was ended');
  assert.ok(!v.renewed, 'not said as an address that ended by itself');
  await u.stop(dir);
  await tunnels.closeAll();
});

test('a new address that answers 530 for a few requests after the probe got through: asked again, then Ready', { skip }, async () => {
  const dir = shopWeb(box, 'shop4');
  store.setRecipe(dir, cleanRecipe(recipe()).recipe);
  const tunnels = fakeTunnels({ flaky: 3 });
  const u = makeUnits({ dataPlan: noData, runner, tunnels, every: 200, answerMs: 20_000 });
  await u.start(dir, { host: 'localhost:7433' });
  const v = await until(() => (['running', 'failed'].includes(u.view(dir).state) ? u.view(dir) : null), 60_000);
  assert.equal(v.state, 'running', v.reason);
  assert.equal(tunnels.made.length, 1, 'the same address');
  await u.stop(dir);
  await tunnels.closeAll();
});
