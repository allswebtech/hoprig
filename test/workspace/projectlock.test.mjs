// `hoprig project add|new` and `hoprig get` (= project clone) bring the workspace map up to date at their end (mapNote)
// holding the AI brain's lock, as the dashboard's upkeep holds it for a whole round: the command waits while the upkeep
// holds the brain, then writes (a write between the upkeep's read of the map and its write was lost). Only the map's
// own step waits: the clone before it is done already. The world of dryrun-fixture.mjs: a stand-in gh, local
// repositories, made-up names; no network.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { SHELL_STANDINS } from '../seal.mjs';
import { dryWorld, runCli } from '../pcsetup/dryrun-fixture.mjs';

const { projectMain } = await import('../../src/pcsetup/project.mjs');
const { getMain } = await import('../../src/pcsetup/getproject.mjs');
const { tryRepoLock } = await import('../../src/work/lock.mjs');
const mapText = (w) => fs.readFileSync(path.join(w.ws, 'ai_brain', 'workspace.json'), 'utf8');
const entry = (w, name) => JSON.parse(mapText(w)).projects.find((p) => p.name === name);

// `ready()`: the work before the map step is done (true once it is). Then the command has 3 s more to finish: it may not.
async function waitsForTheBrain(w, run, what, ready) {
  w.use();
  const before = mapText(w);
  const release = await tryRepoLock(path.join(w.ws, 'ai_brain'), { who: 'upkeep' });
  assert.ok(release, 'the brain is free');
  let done = false;
  const cmd = runCli(run, what).then((r) => ((done = true), r), (e) => ((done = true), e));
  try {
    for (let i = 0; i < 200 && !ready() && !done; i++) await new Promise((res) => setTimeout(res, 100));
    assert.ok(ready(), `${what.join(' ')}: its work before the map step is done`);
    await new Promise((res) => setTimeout(res, 3000));
    assert.equal(done, false, `${what.join(' ')} waits while the upkeep holds the brain`);
    assert.equal(mapText(w), before, 'the map was not written meanwhile');
  } finally {
    release();
  }
  const r = await cmd;
  assert.equal(r.code, 0, r.text);
  return r;
}

test('project add waits for the upkeep to let go of the brain before it writes the map, then writes it', SHELL_STANDINS, async (tc) => {
  const w = await dryWorld(tc, 'projlock');
  assert.ok(!entry(w, 'shop').repos.some((x) => x.dir === 'code/shop-admin'));
  await waitsForTheBrain(w, (a, o) => projectMain(a, o), ['add', 'shop', 'admin'], () => fs.existsSync(path.join(w.shop, 'code', 'shop-admin', '.git')));
  assert.ok(entry(w, 'shop').repos.some((x) => x.dir === 'code/shop-admin'), mapText(w));
});

test('get waits for the upkeep to let go of the brain before it writes the map; a dry run takes no lock', SHELL_STANDINS, async (tc) => {
  const w = await dryWorld(tc, 'getlock2');
  const before = mapText(w);
  const release = await tryRepoLock(path.join(w.ws, 'ai_brain'), { who: 'upkeep' });
  try {
    const dry = await runCli((a, o) => getMain(a, o), ['blog', '--dry-run']);
    assert.equal(dry.code, 0, dry.text);
  } finally {
    release();
  }
  assert.equal(mapText(w), before);
  await waitsForTheBrain(w, (a, o) => getMain(a, o), ['blog'], () => fs.existsSync(path.join(w.ws, 'projects', 'blog', 'code', 'blog-app', '.git')));
});
