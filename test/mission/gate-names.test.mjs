// The file gate (src/mission/gate.mjs) reads the branch's changed files by their own names: a document whose name has a
// letter outside ASCII is documentation, and inside a folder the brief names, never git's quoted form of its name.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

const { gate } = await import('../../src/mission/gate.mjs');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'gate-names-'));
test.after(() => fs.rmSync(root, { recursive: true, force: true }));

/** A repo with a base commit, then a commit on `main` that adds `files`. → { top, tree, base, branch }. */
function repoWith(name, files) {
  const top = fs.mkdtempSync(path.join(root, `${name}-`));
  const git = (...a) => execFileSync('git', ['-C', top, ...a], { encoding: 'utf8' });
  execFileSync('git', ['init', '-q', '-b', 'main', top]);
  git('config', 'user.email', 'a@example.com');
  git('config', 'user.name', 'a');
  fs.writeFileSync(path.join(top, 'seed'), 'x\n');
  git('add', '-A');
  git('commit', '-qm', 'base');
  const base = git('rev-parse', 'HEAD').trim();
  for (const [f, c] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(top, f)), { recursive: true });
    fs.writeFileSync(path.join(top, f), c);
  }
  git('add', '-A');
  git('commit', '-qm', 'change');
  return { top, tree: top, base, branch: 'main' };
}

test('a file left changed and uncommitted is named whole in the gate\'s words, also when it is the first line', async () => {
  const r = repoWith('left', { 'lib/app.js': 'export const a = 1;\n' });
  fs.writeFileSync(path.join(r.top, 'lib/app.js'), 'export const a = 2;\n'); // " M lib/app.js": a line that starts with a space
  const g = await gate({ check: 'diff', ...r, brief: 'Files: lib/app.js' });
  assert.equal(g.ok, false);
  assert.ok(g.words.includes('files were left uncommitted: lib/app.js'), g.words.join('; '));
});

test('a tracked file the tests changed is named whole in the gate\'s words', async () => {
  const r = repoWith('wrote', { 'lib/app.js': 'export const a = 1;\n' });
  // A stand-in box: its "tests" change a tracked file of the worktree, and pass.
  const box = { check: async () => ({ ok: true }), run: async (argv, opts) => {
    fs.writeFileSync(path.join(opts.cwd, 'lib/app.js'), 'export const a = 3;\n');
    return { ok: true, code: 0, out: '', timedOut: false };
  } };
  const g = await gate({ check: 'tests', ...r, brief: 'Files: lib/app.js', test: [process.execPath, '-e', '0'], box });
  assert.equal(g.ok, false);
  assert.ok(g.words.includes('the tests left files in the worktree: lib/app.js'), g.words.join('; '));
});

test('a document with an accented name passes the file gate, with no file named and inside a named folder', async () => {
  const r = repoWith('accent', { 'docs/café.md': '# notes\n' });
  const none = await gate({ check: 'file', ...r, brief: 'write the docs' });
  assert.equal(none.ok, true, none.words.join('; '));
  const folder = await gate({ check: 'file', ...r, brief: 'Files: docs/' });
  assert.equal(folder.ok, true, folder.words.join('; '));
});
