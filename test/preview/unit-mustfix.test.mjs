// The last check of the Preview feature (must-fix 1, 2, 3, 5, 6 and the proofs P1, P4), on a real tmux backend with
// the stand-in dev server and stand-in tunnels: the demo data stays across a dashboard restart, Restart and a new
// address; a failed unit leaves nothing running and can be removed; nothing is made before his yes for a project's
// own start words; a preview on his domain never gets a quick tunnel for the phone; the idle stop is said only where it
// exists; two starts at once leave one tunnel; a closing dashboard leaves no tunnel to a free port.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { sandbox } from '../server/helpers.mjs';
import { NODE, backendOf, fakeTunnels, get, noData, recipe, shopWeb, skip, until } from './unitkit.mjs';
import { ownPorts } from './ownports.mjs';

const box = sandbox('preview-unit-mustfix');
const backend = backendOf('pvmust');
const { makeRunner } = await import('../../src/preview/runner.mjs');
const { makeUnits } = await import('../../src/preview/unit.mjs');
const { store } = await import('../../src/preview/store.mjs');
const { cleanRecipe } = await import('../../src/preview/recipe.mjs');
const runnerOf = (o = {}) => makeRunner({ backend, ...ownPorts(), every: 150, readySeconds: 60, ...o });
const runner = runnerOf();
test.after(async () => {
  runner.close();
  await backend.killServer().catch(() => {});
  box.cleanup();
});
// On a failure only: the port the start got, its exit code and the last lines it printed.
const running = (u, dir, ms = 60_000) => until(() => (u.view(dir).state === 'running' ? u.view(dir) : null), ms).catch((e) => {
  const v = u.view(dir);
  throw new Error(`${e.message}
trace: port ${v.port}, exit ${v.exit}, last lines: ${JSON.stringify((v.tail || []).slice(-12))}`);
});
const DEMO = 'demo 1\ndemo 2\ndemo 3\n';
/** A data plan of a file of the preview's own, filled already (the seed is not what is tested here). */
const ownData = () => {
  const own = path.join(box.state, `own-${Math.random().toString(16).slice(2)}.json`);
  fs.writeFileSync(own, JSON.stringify([{ name: 'demo 1' }, { name: 'demo 2' }, { name: 'demo 3' }]));
  return () => ({ kind: 'file', name: path.basename(own), env: { DATABASE_URL: `file:${own}` }, steps: [], say: 'DATA_OWN' });
};

test('1: after a dashboard restart, Restart and a new address keep the preview own database (never REAL)', { skip }, async () => {
  const dir = shopWeb(box, 'data1');
  store.setRecipe(dir, cleanRecipe(recipe()).recipe);
  const tunnels = fakeTunnels();
  const plan = ownData();
  const r1 = runnerOf();
  const u1 = makeUnits({ runner: r1, tunnels, every: 200, dataPlan: plan, outlives: () => true });
  await u1.start(dir, { host: 'localhost:7433', ok: ['data'] });
  const v1 = await running(u1, dir);
  assert.equal((await get(v1.address.replace(/\/$/, ''), '/rows')).text, DEMO);
  await u1.close();
  r1.close();
  const r2 = runnerOf();
  await r2.restore();
  const u2 = makeUnits({ runner: r2, tunnels, every: 200, lookMs: 300, dataPlan: plan });
  await u2.restore();
  const v2 = await running(u2, dir);
  assert.equal((await get(v2.address.replace(/\/$/, ''), '/rows')).text, DEMO, 'taken up after the restart');
  assert.notEqual(v2.address, v1.address, 'a new address: the old tunnel ended with the dashboard');
  assert.equal(v2.renewed, 'restart', 'said');
  await u2.restart(dir);
  const v3 = await running(u2, dir);
  assert.equal((await get(v3.address.replace(/\/$/, ''), '/rows')).text, DEMO, 'after Restart');
  await tunnels.kill(v3.address.replace(/\/$/, ''));
  const v4 = await until(() => { const v = u2.view(dir); return v.state === 'running' && v.address !== v3.address ? v : null; }, 60_000);
  assert.equal((await get(v4.address.replace(/\/$/, ''), '/rows')).text, DEMO, 'after a new address by itself');
  await u2.stop(dir);
  r2.close();
  await tunnels.closeAll();
});

test('2: a unit that failed leaves no program, no tunnel and no listener; it is listed, and Stop all removes it', { skip }, async () => {
  const dir = shopWeb(box, 'fail1');
  store.setRecipe(dir, cleanRecipe({ ...recipe(), health: '/nope' }).recipe); // the stand-in answers 404 there
  const tunnels = fakeTunnels();
  const u = makeUnits({ runner, tunnels, every: 200, dataPlan: noData, appMs: 3000 });
  await u.start(dir, { host: 'localhost:7433' });
  const f = await until(() => (u.view(dir).state === 'failed' ? u.view(dir) : null), 60_000);
  assert.match(f.reason, /did not answer \/nope/);
  await until(() => runner.byDir(dir) === null, 10_000);
  assert.equal(tunnels.alive({ pid: tunnels.made[0].pid }), false, 'its tunnel ended');
  assert.equal(u.addressOf(dir), null, 'its listener closed');
  assert.deepEqual(u.list().map((x) => [x.name, x.state]), [[path.basename(dir), 'failed']]);
  assert.deepEqual(await u.stopAll(), { stopped: 1 });
  assert.deepEqual(u.list(), []);
  assert.notEqual(u.view(dir).state, 'failed');
});

test('2: a program the runner gave up on (nothing answered) leaves its tunnel and listener no more', { skip }, async () => {
  const dir = shopWeb(box, 'fail2');
  fs.writeFileSync(path.join(dir, 'idle.js'), 'setInterval(() => {}, 1000);\n'); // it never listens
  store.setRecipe(dir, cleanRecipe({ run: [NODE, 'idle.js'], addressEnv: ['SITE_URL'] }).recipe);
  const tunnels = fakeTunnels();
  const quick = runnerOf({ readySeconds: 2 });
  const u = makeUnits({ runner: quick, tunnels, every: 200, dataPlan: noData });
  await u.start(dir, { host: 'localhost:7433' });
  const f = await until(() => (u.view(dir).state === 'failed' ? u.view(dir) : null), 30_000);
  assert.match(f.reason, /Nothing answered/);
  await until(() => quick.byDir(dir) === null, 10_000);
  assert.equal(tunnels.alive({ pid: tunnels.made[0].pid }), false);
  assert.equal(u.addressOf(dir), null);
  await u.stop(dir);
  quick.close();
});

test('3: a project block that waits for his yes: nothing is made before it, no tunnel, no listener', { skip }, async () => {
  const dir = shopWeb(box, 'ask1');
  fs.writeFileSync(path.join(dir, 'project.json'), JSON.stringify({ preview: { run: [NODE, 'devserver.mjs', '.', '--port', '{port}'] } }));
  const tunnels = fakeTunnels();
  const u = makeUnits({ runner, tunnels, every: 200, dataPlan: noData });
  const v = await u.start(dir, { host: 'pc.example.com' });
  assert.equal(v.ask && v.ask.kind, 'confirm');
  assert.equal(tunnels.made.length, 0);
  assert.equal(u.addressOf(dir), null);
  assert.equal(runner.byDir(dir), null);
});

test('5: on his domain the phone gets the domain address; no quick tunnel is made', { skip }, async () => {
  const dir = shopWeb(box, 'dom1');
  store.setRecipe(dir, cleanRecipe(recipe()).recipe);
  const tunnels = fakeTunnels();
  const addresses = { kindOf: () => 'domain', domainOrigin: () => 'https://shop-web.preview.example.com' };
  const u = makeUnits({ runner, tunnels, addresses, every: 200, dataPlan: noData });
  await u.start(dir, { host: 'shop.example.com' });
  await until(() => runner.byDir(dir) && runner.byDir(dir).state === 'running');
  assert.deepEqual(await u.phone(dir, 'shop.example.com'), { url: 'https://shop-web.preview.example.com/', until: null });
  assert.equal(tunnels.made.length, 0);
  await u.stop(dir);
});

test('6: the idle stop is said only for a public unit: 0 on this computer, 120 on a quick tunnel', { skip }, async () => {
  const here = shopWeb(box, 'idle1');
  store.setRecipe(here, cleanRecipe({ run: recipe().run }).recipe);
  const pub = shopWeb(box, 'idle2');
  store.setRecipe(pub, cleanRecipe(recipe()).recipe);
  const tunnels = fakeTunnels();
  const u = makeUnits({ runner, tunnels, every: 200, dataPlan: noData, small: () => false });
  await u.start(here, { host: 'localhost:7433' });
  await u.start(pub, { host: 'localhost:7433' });
  assert.equal((await running(u, here)).idleMinutes, 0);
  assert.equal((await running(u, pub)).idleMinutes, 120);
  const rows = Object.fromEntries(u.list().map((x) => [x.project, x.idleMinutes]));
  assert.deepEqual(rows, { idle1: 0, idle2: 120 });
  await u.stopAll();
  await tunnels.closeAll();
});

test('P1: two starts of one folder at the same moment leave one unit and one tunnel', { skip }, async () => {
  const dir = shopWeb(box, 'twice');
  store.setRecipe(dir, cleanRecipe(recipe()).recipe);
  const tunnels = fakeTunnels();
  const u = makeUnits({ runner, tunnels, every: 200, dataPlan: noData });
  await Promise.all([u.start(dir, { host: 'localhost:7433' }), u.start(dir, { host: 'localhost:7433' })]);
  const v = await running(u, dir);
  const alive = tunnels.made.filter((t) => tunnels.alive({ pid: t.pid }));
  assert.equal(alive.length, 1, `${tunnels.made.length} made, ${alive.length} alive`);
  assert.equal(v.address, `${alive[0].url}/`);
  await u.stop(dir);
  assert.equal(tunnels.made.filter((t) => tunnels.alive({ pid: t.pid })).length, 0, 'nothing left after Stop');
});

test('P4: a closing dashboard leaves no tunnel that leads to its free listener port', { skip }, async () => {
  const dir = shopWeb(box, 'close1');
  store.setRecipe(dir, cleanRecipe(recipe()).recipe);
  const tunnels = fakeTunnels();
  const r1 = runnerOf();
  const u = makeUnits({ runner: r1, tunnels, every: 200, dataPlan: noData, outlives: () => true });
  await u.start(dir, { host: 'localhost:7433' });
  await running(u, dir);
  await u.close();
  r1.close();
  assert.equal(tunnels.made.filter((t) => tunnels.alive({ pid: t.pid })).length, 0);
  const r2 = runnerOf();
  await r2.restore();
  if (r2.byDir(dir)) await r2.stop(r2.byDir(dir).id);
  r2.close();
});
