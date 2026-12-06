// The gate (src/mission/gate.mjs) reads a file the branch moved as both of its names: the name it left changed too (it
// is gone there). git finds renames by itself in a diff and then lists only the new name, so a branch that moved a
// file the brief did not name onto a name it did, or moved code to a ".md" name, would pass a rule it broke.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

const { gate } = await import('../../src/mission/gate.mjs');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'gate-renames-'));
test.after(() => fs.rmSync(root, { recursive: true, force: true }));

const BODY = Array.from({ length: 30 }, (_, i) => `export const v${i} = ${i};`).join('\n') + '\n';

/** A repo whose base holds `before`, then a commit on `main` that moves `from` to `to`. → { top, tree, base, branch }. */
function repoMoving(name, before, from, to) {
  const top = fs.mkdtempSync(path.join(root, `${name}-`));
  const git = (...a) => execFileSync('git', ['-C', top, ...a], { encoding: 'utf8' });
  execFileSync('git', ['init', '-q', '-b', 'main', top]);
  git('config', 'user.email', 'a@example.com');
  git('config', 'user.name', 'a');
  for (const [f, c] of Object.entries(before)) {
    fs.mkdirSync(path.dirname(path.join(top, f)), { recursive: true });
    fs.writeFileSync(path.join(top, f), c);
  }
  git('add', '-A');
  git('commit', '-qm', 'base');
  const base = git('rev-parse', 'HEAD').trim();
  fs.mkdirSync(path.dirname(path.join(top, to)), { recursive: true });
  git('mv', from, to);
  git('commit', '-qm', 'move');
  return { top, tree: top, base, branch: 'main' };
}

test('a branch that moves a file the brief did not name onto a name it did fails the gate', async () => {
  const r = repoMoving('named', { 'seed': 'x\n', 'lib/keep.js': BODY }, 'lib/keep.js', 'a.js');
  const g = await gate({ check: 'diff', ...r, brief: 'Files: a.js' });
  assert.equal(g.ok, false, `lib/keep.js is gone, and the brief named only a.js: ${g.words.join('; ')}`);
  assert.ok(g.words.some((w) => /did not name: lib\/keep\.js/.test(w)), g.words.join('; '));
});

test('a writer branch that moves code to a documentation name fails the file gate', async () => {
  const r = repoMoving('docs', { 'seed': 'x\n', 'src/app.js': BODY }, 'src/app.js', 'docs/app.md');
  const g = await gate({ check: 'file', ...r, brief: 'write the docs' });
  assert.equal(g.ok, false, `src/app.js is code and it is gone: ${g.words.join('; ')}`);
  assert.ok(g.words.some((w) => /only documentation may change, but it changed: src\/app\.js/.test(w)), g.words.join('; '));
});

test('a move the brief names on both sides still passes', async () => {
  const r = repoMoving('both', { 'seed': 'x\n', 'old.js': BODY }, 'old.js', 'new.js');
  const g = await gate({ check: 'diff', ...r, brief: 'Files: old.js, new.js' });
  assert.equal(g.ok, true, g.words.join('; '));
});
