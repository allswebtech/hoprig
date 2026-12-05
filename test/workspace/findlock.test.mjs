// `hoprig workspace find --in <place> --add` and `--place-it` write the map, as the page's "Add these to the map" does
// holding the AI brain's lock: the command waits while the upkeep holds the brain, then writes (a write between the
// upkeep's read of the map and its write was lost). The world of dryrun-fixture.mjs { find: true }: a stand-in gh,
// local repositories, made-up names; no network.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { SHELL_STANDINS } from '../seal.mjs';
import { dryWorld, runCli } from '../pcsetup/dryrun-fixture.mjs';

const ws = await import('../../src/workspace/cli.mjs');
const { tryRepoLock } = await import('../../src/work/lock.mjs');
const mapOf = (w) => JSON.parse(fs.readFileSync(path.join(w.ws, 'ai_brain', 'workspace.json'), 'utf8'));
const builds = (w) => mapOf(w).projects.filter((p) => p.in === 'kits/builds').map((p) => p.name).sort();

test('find --add and --place-it wait while the upkeep holds the brain, then write', SHELL_STANDINS, async (tc) => {
  const w = await dryWorld(tc, 'findlock', { find: true });
  const brain = path.join(w.ws, 'ai_brain');
  const waits = async (args, what) => {
    w.use();
    const before = JSON.stringify(mapOf(w));
    const release = await tryRepoLock(brain, { who: 'upkeep' });
    assert.ok(release, 'the brain is free');
    let done = false;
    const cmd = runCli((a, x) => ws.main(a, x), args).then((r) => ((done = true), r), (e) => ((done = true), e));
    try {
      await new Promise((res) => setTimeout(res, 5000));
      assert.equal(done, false, `${what} waits while the upkeep holds the brain`);
      assert.equal(JSON.stringify(mapOf(w)), before, 'nothing was written meanwhile');
    } finally {
      release();
    }
    const r = await cmd;
    assert.equal(r.code, 0, r.text);
  };
  assert.deepEqual(builds(w), ['widget']);
  await waits(['find', '--in', 'kits/builds', '--add', '--json'], 'find --add');
  assert.deepEqual(builds(w), ['alpha-shop', 'beta-blog', 'widget']);
  await waits(['find', '--in', 'kits/builds', '--place-it', 'alex/a-b-c-project', 'c-ab', '--json'], 'find --place-it');
  assert.deepEqual(builds(w), ['alpha-shop', 'beta-blog', 'c-ab', 'widget']);
});
