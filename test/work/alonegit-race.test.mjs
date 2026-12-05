// Two runs that start or end at the same time each keep their own record of which worktree is theirs
// (src/work/alonegit.mjs, work-alone/trees.json): a run that makes its worktree while another makes, releases or drops
// its own never writes the other's record away (two runs of different projects at once, or Do it beside a run that
// ends by itself). A lost record leaves its worktree behind, and the next run of that task gets a branch "-2".
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { tempWork } from './helpers.mjs';

const t = tempWork('work-alonegit-race');
test.after(() => t.cleanup());
const { dropRunBranch, keptTree, releaseTree, treeFor } = await import('../../src/work/alonegit.mjs');

const trees = () => JSON.parse(fs.readFileSync(path.join(process.env.HOPRIG_STATE_DIR, 'work-alone', 'trees.json'), 'utf8'));
const rec = (top, branch) => trees()[`${top}\0${branch}`];
const project = (name) => {
  const dir = path.join(t.projects, name);
  t.repo(dir);
  return fs.realpathSync(dir);
};

test('two worktrees made at once both keep their record', async () => {
  const a = project('alpha');
  const b = project('beta');
  const [ta, tb] = await Promise.all([treeFor(a, 'work/fix'), treeFor(b, 'work/fix')]);
  assert.equal(keptTree(a, 'work/fix'), ta.dir);
  assert.equal(keptTree(b, 'work/fix'), tb.dir);
});

test('a worktree released while another is made: the released one keeps only its branch, the new one its record', async () => {
  const a = project('shop');
  const b = project('example');
  await treeFor(a, 'work/one');
  const [rel, tb] = await Promise.all([releaseTree(a, 'work/one'), treeFor(b, 'work/two')]);
  assert.equal(rel.removed, true);
  assert.deepEqual(rec(a, 'work/one'), { branch: 'work/one' });
  assert.equal(keptTree(b, 'work/two'), tb.dir);
});

test('a branch dropped while another worktree is made: the dropped record is gone, the new one stays', async () => {
  const a = project('gamma');
  const b = project('delta');
  await treeFor(a, 'work/look');
  const [drop, tb] = await Promise.all([dropRunBranch(a, 'work/look'), treeFor(b, 'work/next')]);
  assert.equal(drop.removed, true);
  assert.equal(rec(a, 'work/look'), undefined);
  assert.equal(keptTree(b, 'work/next'), tb.dir);
});
