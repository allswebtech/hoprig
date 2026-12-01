// The Work gate calls the check: a task of a code kind that left a to-do mark, a debug line, a key or a copied block does
// not pass, whatever its tests said, and one that did not fail any row says so in one line. A file task is not read by it.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

const { gate } = await import('../../src/mission/gate.mjs');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'l6a-gate-'));
test.after(() => fs.rmSync(root, { recursive: true, force: true }));
const LOG = 'console' + '.log';

function repoWith(name, files) {
  const top = fs.mkdtempSync(path.join(root, `${name}-`));
  const git = (...a) => execFileSync('git', ['-C', top, ...a], { encoding: 'utf8' });
  execFileSync('git', ['init', '-q', '-b', 'main', top]);
  git('config', 'user.email', 'a@b.c');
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
const goodBox = { check: () => ({ ok: true }), run: () => ({ ok: true, code: 0 }) };
const TEST = [process.execPath, '-e', 'process.exit(0)'];

test('the gate holds a task with a failed row even when its tests passed, and names the place', async () => {
  const r = repoWith('bad', { 'src/a.js': `export const a = 1;\n${LOG}(a);\n` });
  const g = await gate({ check: 'tests', ...r, brief: 'Files: src/a.js', test: TEST, box: goodBox });
  assert.equal(g.ok, false);
  assert.ok(g.words.some((w) => /^check leftovers failed: src\/a\.js:2 /.test(w)), g.words.join('; '));
  assert.ok(g.words.some((w) => /^Check: .*1 failed \(leftovers\)/.test(w)), g.words.join('; '));
  assert.equal(g.check.rows.find((x) => x.id === 'leftovers').state, 'failed');
});

test('the gate holds it when the tests could not run too: a failed row is not hidden behind "yours to check"', async () => {
  const r = repoWith('bad-nobox', { 'src/a.js': `${LOG}(1);\n` });
  const g = await gate({ check: 'tests', ...r, brief: 'Files: src/a.js', test: TEST, box: null });
  assert.equal(g.ok, false);
  assert.equal(g.testsNotRun, undefined);
  assert.ok(g.words.some((w) => /check leftovers failed/.test(w)), g.words.join('; '));
});

test('a clean change passes with one Check line, and the rows are on the result', async () => {
  const r = repoWith('clean', { 'src/a.js': 'export const a = 1;\n' });
  const g = await gate({ check: 'tests', ...r, brief: 'Files: src/a.js', test: TEST, box: goodBox });
  assert.equal(g.ok, true, g.words.join('; '));
  assert.ok(g.words.some((w) => /^Check: 4 passed$/.test(w)), g.words.join('; '));
  assert.deepEqual(g.check.rows.map((x) => `${x.id}:${x.state}`), ['leftovers:passed', 'secrets:passed', 'copies:passed', 'dependencies:passed']);
  const nobox = await gate({ check: 'tests', ...r, brief: 'Files: src/a.js', test: TEST, box: null });
  assert.equal(nobox.testsNotRun, true, 'the tests not run stays a wait for the owner, with the check line beside it');
  assert.ok(nobox.words.some((w) => /^Check: 4 passed$/.test(w)), nobox.words.join('; '));
});

test('a new dependency is named on the result and does not fail the gate', async () => {
  const r = repoWith('dep', { 'package.json': JSON.stringify({ dependencies: { left: '^1.0.0' } }) });
  const g = await gate({ check: 'tests', ...r, brief: 'Files: package.json', test: TEST, box: goodBox });
  assert.equal(g.ok, true, g.words.join('; '));
  assert.match(g.check.rows.find((x) => x.id === 'dependencies').note, /left \^1\.0\.0/);
});

test('a file task (documentation) is not read by the code rows', async () => {
  const r = repoWith('docs', { 'docs/guide.md': `${LOG}(1) in a sentence\n` });
  const g = await gate({ check: 'file', ...r, brief: 'write the docs' });
  assert.equal(g.ok, true, g.words.join('; '));
  assert.equal(g.check, undefined);
});
