// A6 of the preview lane: what a start asks first (`needs`), answered by `ok: [kinds]` on the next press, never skipped
// by itself: setup (steps not yet run here), data (a database of the preview's own to make and fill), stray (a program
// of his in the folder), small (a small computer where another preview runs). One unit per folder: a second Start
// gives the running one's view.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { sandbox } from '../server/helpers.mjs';
import { NODE, SEED, backendOf, fakeTunnels, get, recipe, shopWeb, skip, until , noData } from './unitkit.mjs';
import { ownPorts } from './ownports.mjs';

const box = sandbox('preview-unit-needs');
const backend = backendOf('pvneeds');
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
const running = (u, dir) => until(() => (u.view(dir).state === 'running' ? u.view(dir) : null));

test('A6: set-up steps not yet run here ask first; on his yes they run once, the next start asks nothing', { skip }, async () => {
  const dir = shopWeb(box);
  store.setRecipe(dir, cleanRecipe({ ...recipe([]), setup: [[NODE, '-e', "require('fs').appendFileSync('setup.log', 'ran\\n')"]] }).recipe);
  const u = makeUnits({ dataPlan: noData, runner, tunnels: fakeTunnels(), every: 200, small: () => false });
  const asked = await u.start(dir, { host: 'localhost:7433' });
  assert.deepEqual(asked.needs.map((n) => n.kind), ['setup']);
  assert.match(asked.needs[0].steps[0], /setup\.log/);
  assert.equal(runner.byDir(dir), null, 'nothing started');
  await u.start(dir, { host: 'localhost:7433', ok: ['setup'] });
  await running(u, dir);
  assert.equal(fs.readFileSync(path.join(dir, 'setup.log'), 'utf8'), 'ran\n');
  const again = await u.start(dir, { host: 'localhost:7433' });
  assert.equal(again.state, 'running', 'a second Start gives the running one');
  await u.stop(dir);
  const third = await u.start(dir, { host: 'localhost:7433' });
  assert.deepEqual(third.needs, [], 'run once here: no question');
  await running(u, dir);
  assert.equal(fs.readFileSync(path.join(dir, 'setup.log'), 'utf8'), 'ran\n', 'not run twice');
  await u.stop(dir);
});

test('A6: demo data asks first; on his yes the preview gets its own database, filled; the real one is untouched', { skip }, async () => {
  const dir = shopWeb(box, 'shop2');
  const real = fs.readFileSync(path.join(dir, 'real.json'));
  store.setRecipe(dir, cleanRecipe(recipe([])).recipe);
  const own = path.join(box.state, 'previews', 'data', 'demo.json');
  const plan = () => ({ kind: 'file', name: 'demo.json', env: { DATABASE_URL: `file:${own}` }, steps: [[NODE, SEED]], say: 'DATA_OWN' });
  fs.mkdirSync(path.dirname(own), { recursive: true });
  const tunnels = fakeTunnels();
  const u = makeUnits({ runner, tunnels, every: 200, small: () => false, dataPlan: plan });
  const asked = await u.start(dir, { host: 'pc.example.com' });
  assert.deepEqual(asked.needs.map((n) => [n.kind, n.say, n.name]), [['data', 'DATA_OWN', 'demo.json']]);
  await u.start(dir, { host: 'pc.example.com', ok: ['data'] });
  await running(u, dir);
  assert.equal((await get(tunnels.made[0].url, '/rows')).text, 'demo 1\ndemo 2\ndemo 3\n');
  assert.deepEqual(fs.readFileSync(path.join(dir, 'real.json')), real);
  const rec = JSON.stringify(store.records().find((r) => r.dir === dir));
  assert.ok(!rec.includes(own), 'no value of a setting in the record');
  assert.match(rec, /"DATABASE_URL"/);
  await u.stop(dir);
  await tunnels.closeAll();
});

test('A6: a remote database never starts; a small computer with another preview running asks', { skip }, async () => {
  const dir = shopWeb(box, 'shop3');
  store.setRecipe(dir, cleanRecipe(recipe([])).recipe);
  const remote = makeUnits({ runner, tunnels: fakeTunnels(), small: () => false, dataPlan: () => ({ kind: 'remote', name: null, key: 'DATABASE_URL', file: '.env', env: {}, steps: [], say: 'DATA_REMOTE' }) });
  const r1 = await remote.start(dir, { host: 'localhost:7433', ok: ['data'] });
  assert.deepEqual(r1.needs.map((n) => [n.kind, n.say, n.key]), [['data', 'DATA_REMOTE', 'DATABASE_URL']], 'his yes does not skip it');
  assert.equal(runner.byDir(dir), null);
  const u = makeUnits({ dataPlan: noData, runner, tunnels: fakeTunnels(), every: 200, small: () => true });
  const a = shopWeb(box, 'shop4');
  store.setRecipe(a, cleanRecipe(recipe([])).recipe);
  await u.start(a, { host: 'localhost:7433' });
  await running(u, a);
  const b = await u.start(dir, { host: 'localhost:7433' });
  assert.deepEqual(b.needs.map((n) => [n.kind, n.other]), [['small', 'shop-web']]);
  await u.start(dir, { host: 'localhost:7433', ok: ['small'] });
  await running(u, dir);
  assert.equal(u.list().filter((x) => x.state === 'running').length, 2);
  assert.deepEqual(await u.stopAll(), { stopped: 2 });
  assert.equal(u.list().filter((x) => x.state === 'running').length, 0);
});

test('while its set-up runs, the view names the steps (the line "Setting up: <words>")', { skip }, async () => {
  const dir = shopWeb(box, 'shop5');
  store.setRecipe(dir, cleanRecipe({ ...recipe([]), setup: [[NODE, '-e', 'setTimeout(() => {}, 2500)']] }).recipe);
  const u = makeUnits({ dataPlan: noData, runner, tunnels: fakeTunnels(), every: 200, small: () => false });
  const v = await u.start(dir, { host: 'localhost:7433', ok: ['setup'] });
  assert.equal(v.phase, 'setup');
  assert.equal(v.steps.length, 1);
  assert.match(v.steps[0], /setTimeout/);
  await running(u, dir);
  assert.equal(u.view(dir).steps ?? null, null);
  await u.stop(dir);
});
