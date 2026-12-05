// The page's Forget takes the AI brain's lock, as every other write of the brain does (brainlock.test.mjs): a
// forget pressed while the upkeep is between reading the map and writing it waits, and is never undone by the
// upkeep's write (the forgotten project came back, and its "never add back" mark was gone). Local repositories and a
// made-up "git server"; no network.
import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { gitWorld, quietUi } from './gitfix.mjs';

const w = gitWorld('ws-maplock');
test.after(() => w.cleanup());
const C = w.computer('ml');
C.use();
const M = await import('../../src/workspace/map.mjs');
const { tryRepoLock } = await import('../../src/work/lock.mjs');
const { capture } = await import('../../src/setup/system.mjs');
const { workspaceFeature } = await import('../../src/workspace/feature.mjs');
const brain = path.join(C.ws, 'ai_brain');
w.clone(w.bare('brain'), brain);
w.clone(w.bare('shop'), path.join(C.projects, 'shop'));
await M.updateMap({ dir: C.ws, projects: C.projects, manifests: false });
const f = workspaceFeature({ config: () => ({}), readJson: async (req) => req.body }, { dir: C.ws, projectsDir: () => C.projects });
const route = (p) => f.routes.find(([m, re]) => m === 'POST' && re.test(p))[2];
const names = () => M.readMap(C.ws).map.projects.map((p) => M.refOf(p)).sort();

test('a forget pressed while the upkeep writes the map is kept', async () => {
  assert.deepEqual(names(), ['shop']);
  // A new project on disk: the upkeep's round has something to write.
  w.clone(w.bare('alpha'), path.join(C.projects, 'alpha'));
  // The upkeep's round: the brain's lock, then the map read and its scan (held here in its first git call).
  let arrive;
  const arrived = new Promise((res) => {
    arrive = res;
  });
  let open;
  const gate = new Promise((res) => {
    open = res;
  });
  const held = (argv, o) => (arrive(), gate.then(() => capture(argv, o)));
  const release = await tryRepoLock(brain, { who: 'upkeep' });
  assert.ok(release, 'the brain is free');
  const up = M.updateMap({ dir: C.ws, projects: C.projects, run: held, manifests: false }).finally(release);
  await arrived;
  const forget = route('/api/workspace/forget');
  const pressed = forget({ body: { name: 'shop' }, headers: {} }).then((v) => ({ v }), (e) => ({ e }));
  await new Promise((res) => setTimeout(res, 100));
  open();
  await up;
  let r = await pressed;
  // Busy (the upkeep held the brain longer than the page waits) is a fair answer: then it is pressed again.
  if (r.e) {
    assert.equal(r.e.status, 409, String(r.e.stack));
    r = await forget({ body: { name: 'shop' }, headers: {} }).then((v) => ({ v }), (e) => ({ e }));
  }
  assert.equal(r.e, undefined, r.e && String(r.e.stack));
  assert.equal(r.v.forgotten, 'shop');
  assert.deepEqual(names(), ['alpha'], 'the upkeep added alpha, and shop stays forgotten');
  assert.deepEqual(M.readMap(C.ws).map.skip, ['shop'], 'the mark that keeps it out is kept');
});

test('the page writes the map only while the brain is free; a look writes nothing and needs no lock', async () => {
  w.clone(w.bare('beta'), path.join(C.projects, 'beta'));
  const map = route('/api/workspace/map');
  const release = await tryRepoLock(brain, { who: 'upkeep' });
  assert.ok(release, 'the brain is free');
  try {
    const r = await map({ body: {}, headers: {} }).then((v) => ({ v }), (e) => ({ e }));
    assert.equal(r.e && r.e.status, 409, 'busy while the upkeep holds the brain');
    assert.deepEqual(names(), ['alpha'], 'nothing was written');
    assert.equal((await map({ body: { dryRun: true }, headers: {} })).dryRun, true);
  } finally {
    release();
  }
  await map({ body: {}, headers: {} });
  assert.deepEqual(names(), ['alpha', 'beta']);
});

// A command run while the upkeep holds the brain: it waits, and writes once the brain is free (exit 0).
async function waits(args, what) {
  process.env.HOPRIG_WORKSPACE_DIR = C.ws;
  const { saveConfig } = await import('../../src/config.mjs');
  saveConfig({ projectsDir: C.projects });
  const { main } = await import('../../src/workspace/cli.mjs');
  const { ui } = await quietUi();
  const release = await tryRepoLock(brain, { who: 'upkeep' });
  assert.ok(release, 'the brain is free');
  let done = false;
  const cmd = main(args, { ui, write: () => {} }).then((code) => ((done = true), code), (e) => ((done = true), e));
  try {
    await new Promise((res) => setTimeout(res, 700));
    assert.equal(done, false, `${what} waits while the upkeep holds the brain`);
  } finally {
    release();
  }
  assert.equal(await cmd, 0);
}

test('the commands forget and map wait while the upkeep holds the brain, then write', async () => {
  await waits(['forget', 'beta', '--yes', '--json'], 'forget');
  assert.deepEqual(names(), ['alpha']);
  w.clone(w.bare('gamma'), path.join(C.projects, 'gamma'));
  await waits(['map', '--json'], 'map');
  assert.deepEqual(names(), ['alpha', 'gamma']);
});

test('the command group adds and removes a group only while the brain is free', async () => {
  const groups = () => (M.readMap(C.ws).map.groups || []).map((g) => g.dir);
  assert.deepEqual(groups(), []);
  await waits(['group', 'add', 'client-work', '--yes', '--json'], 'group add');
  assert.deepEqual(groups(), ['client-work']);
  await waits(['group', 'remove', 'client-work', '--json'], 'group remove');
  assert.deepEqual(groups(), []);
});
