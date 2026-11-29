// The project's own tools in `hoprig check` (src/check/tools.mjs): found from made projects of each kind; nothing runs
// before his yes for exactly those words, and a changed word asks again; they run only in the box, and with no box they
// are not checked; a project with no such tool gets the one line that says which to add. `--confirm` shows the words and
// keeps his answers (the site question too), and refuses where there is no terminal to ask on.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

const { findTools, toolRows, toolsBlock, toolsAllowed, boxedRow } = await import('../../src/check/tools.mjs');
const { main } = await import('../../src/check/index.mjs');
const { siteChoice } = await import('../../src/check/site.mjs');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'l6c-tools-'));
test.after(() => fs.rmSync(root, { recursive: true, force: true }));

function project(name, files) {
  const dir = fs.mkdtempSync(path.join(root, `${name}-`));
  for (const [f, c] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
    fs.writeFileSync(path.join(dir, f), typeof c === 'string' ? c : JSON.stringify(c));
  }
  return dir;
}
const noBox = { check: () => ({ ok: false, why: 'no box here' }), run: () => assert.fail('nothing may run without a box') };
const okBox = (codes = {}) => ({ calls: [], check: () => ({ ok: true }), run(argv) { this.calls.push(argv); const code = codes[argv.join(' ')] || 0; return { ok: true, code, out: code ? 'lint said no\nline 3: unused thing' : '' }; } });
const never = () => false;
const always = () => true;
const runs = (found) => [...found.lint, ...found.dead].map((x) => x.run.join(' '));

test('found from the project files of each kind', () => {
  const node = project('node', { 'package.json': { scripts: { lint: 'eslint .', typecheck: 'tsc -p .', knip: 'knip' } } });
  assert.deepEqual(runs(findTools(node)), ['npm run lint', 'npm run typecheck', 'npm run knip']);
  const ts = project('ts', { 'package.json': { devDependencies: { typescript: '5', knip: '5' } }, 'tsconfig.json': '{}', 'pnpm-lock.yaml': '' });
  assert.deepEqual(runs(findTools(ts)), ['pnpm exec tsc --noEmit', 'pnpm exec knip']);
  const npmTs = project('npmts', { 'package.json': { devDependencies: { typescript: '5' } }, 'tsconfig.json': '{}' });
  assert.deepEqual(runs(findTools(npmTs)), ['npx --no tsc --noEmit'], 'npx never fetches a tool from the network');
  const flutter = project('flutter', { 'pubspec.yaml': 'name: a\ndependencies:\n  flutter:\n    sdk: flutter\n', 'analysis_options.yaml': 'include: x\n' });
  const f = findTools(flutter);
  assert.deepEqual(runs(f), ['flutter analyze']);
  assert.deepEqual(f.deadBy, ['flutter', 'analyze']);
  assert.equal(f.lint[0].from, 'analysis_options.yaml');
  assert.deepEqual(runs(findTools(project('dart', { 'pubspec.yaml': 'name: a\n' }))), ['dart analyze']);
  const php = project('php', { 'composer.json': '{}', 'phpstan.neon': '', 'phpcs.xml': '' });
  assert.deepEqual(runs(findTools(php)), ['vendor/bin/phpcs', 'vendor/bin/phpstan analyse --no-progress']);
  const py = project('py', { 'pyproject.toml': '[tool.ruff]\nx=1\n[tool.mypy]\ny=1\n[tool.vulture]\nz=1\n' });
  assert.deepEqual(runs(findTools(py)), ['ruff check .', 'mypy .', 'vulture']);
});

test('a project with no such tool: one line that says which to add, and nothing runs', async () => {
  const cases = [
    [project('bare-node', { 'package.json': { scripts: { test: 'node --test' } } }), /add eslint and a "lint" script to package\.json/, /add knip and a "knip" script to package\.json/],
    [project('bare-php', { 'composer.json': '{}' }), /add phpstan with a phpstan\.neon/, /dead-code rule set to phpstan/],
    [project('bare-py', { 'requirements.txt': '' }), /add ruff and mypy/, /add vulture/],
    [project('other', { 'main.c': '' }), /no lint or type tool known for this kind of project/, /no dead-code tool known for this kind of project/],
  ];
  for (const [dir, lint, dead] of cases) {
    const rows = await toolRows({ dir, box: noBox, allowed: always });
    assert.deepEqual(rows.map((r) => `${r.id}:${r.state}`), ['lint and types:notchecked', 'dead code:notchecked'], dir);
    assert.match(rows[0].why, lint);
    assert.match(rows[1].why, dead);
  }
});

test('nothing runs before his yes: the rows show the words found and how to say yes', async () => {
  const dir = project('wait', { 'package.json': { scripts: { lint: 'eslint .' } } });
  const box = okBox();
  const rows = await toolRows({ dir, box, allowed: never });
  assert.deepEqual(box.calls, []);
  assert.deepEqual(rows[0], { id: 'lint and types', state: 'notchecked', why: 'found npm run lint (package.json script "lint"); it runs in the box after your yes: hoprig check --confirm' });
  assert.match(rows[1].why, /add knip/);
});

test('after the yes they run in the box, in order; a failure names the command and its last lines; no box: not checked', async () => {
  const dir = project('run', { 'package.json': { scripts: { lint: 'eslint .', typecheck: 'tsc', knip: 'knip' } } });
  const box = okBox();
  const rows = await toolRows({ dir, box, allowed: always });
  assert.deepEqual(rows.map((r) => `${r.id}:${r.state}`), ['lint and types:passed', 'dead code:passed']);
  assert.deepEqual(box.calls, [['npm', 'run', 'lint'], ['npm', 'run', 'typecheck'], ['npm', 'run', 'knip']]);
  const bad = okBox({ 'npm run lint': 2 });
  const failed = await toolRows({ dir, box: bad, allowed: always });
  assert.deepEqual(failed[0].places, ['npm run lint exited with code 2']);
  assert.deepEqual(failed[0].tail, ['lint said no', 'line 3: unused thing']);
  assert.deepEqual(bad.calls.map((c) => c.join(' ')), ['npm run lint', 'npm run knip'], 'the first failure ends its row');
  const none = await toolRows({ dir, box: noBox, allowed: always });
  assert.deepEqual(none.map((r) => r.state), ['notchecked', 'notchecked']);
  assert.match(none[0].why, /no box here/);
  assert.equal((await boxedRow({ id: 'x', dir, commands: [['a']], box: { check: () => ({ ok: true }), run: () => ({}) }, runIn: async () => ({ busy: true }) })).why, 'another run of this project is in the box now');
});

test('a Dart project: one analyze run says both rows; its failure leaves dead code not checked', async () => {
  const dir = project('dartrun', { 'pubspec.yaml': 'name: a\n' });
  const ok = await toolRows({ dir, box: okBox(), allowed: always });
  assert.deepEqual(ok, [{ id: 'lint and types', state: 'passed' }, { id: 'dead code', state: 'passed', note: 'by dart analyze' }]);
  const bad = await toolRows({ dir, box: okBox({ 'dart analyze': 3 }), allowed: always });
  assert.equal(bad[0].state, 'failed');
  assert.deepEqual(bad[1], { id: 'dead code', state: 'notchecked', why: 'in dart analyze, which failed (see lint and types)' });
  const wait = await toolRows({ dir, box: noBox, allowed: never });
  assert.match(wait[1].why, /^found dart analyze \(pubspec\.yaml\); it runs in the box after your yes/);
});

function gitRepo(name, files) {
  const dir = project(name, files);
  const git = (...a) => execFileSync('git', ['-C', dir, ...a], { encoding: 'utf8' });
  execFileSync('git', ['init', '-q', '-b', 'main', dir]);
  git('config', 'user.email', 'a@b.c');
  git('config', 'user.name', 'a');
  git('add', '-A');
  git('commit', '-qm', 'base');
  return dir;
}
const sink = () => {
  let t = '';
  return { write: (s) => { t += s; }, get text() { return t; } };
};

test('--confirm shows the words, keeps his yes for exactly them; a changed word waits again; the site answer is kept', async () => {
  const dir = gitRepo('confirm', { 'package.json': { scripts: { lint: 'eslint .' } }, 'next.config.mjs': '' });
  const questions = [];
  const o = sink();
  const box = okBox();
  const code = await main(['--confirm', '--base', 'main'], { out: o, cwd: dir, box, ask: async (q) => { questions.push(q); return true; }, settings: () => ({ projects: {} }), records: () => [] });
  assert.deepEqual(questions, ['Run them? [y/N] ', 'Check it as one, for search basics and page weight? [y/N] ']);
  assert.match(o.text, /^Found these commands in the project\. With your yes they run in the box at each hoprig check:\n {2}lint and types: npm run lint {2}\(package\.json script "lint": eslint \.\)\n/);
  assert.match(o.text, /This project looks like a public website \(found next\.config\.mjs\)\./);
  assert.match(o.text, /^lint and types: passed$/m);
  assert.match(o.text, /^site: not checked: no built pages and no running preview/m);
  assert.deepEqual(box.calls, [['npm', 'run', 'lint']]);
  assert.equal(code, 3);
  assert.equal(toolsAllowed(dir, toolsBlock(findTools(dir))), true);
  assert.equal(siteChoice(dir), 'yes');
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ scripts: { lint: 'eslint . --fix' } }));
  assert.equal(toolsAllowed(dir, toolsBlock(findTools(dir))), false, 'the same script name with other words: no yes');
  const quiet = sink();
  await main(['--base', 'main'], { out: quiet, cwd: dir, box: okBox(), settings: () => ({ projects: {} }), records: () => [] });
  assert.match(quiet.text, /^lint and types: not checked: found npm run lint/m);
});

test('a pre or post script added after the yes asks again, for each script row; --confirm shows them', async () => {
  const dir = gitRepo('hooks', { 'package.json': { scripts: { lint: 'eslint .', typecheck: 'tsc', knip: 'knip' } } });
  await main(['--confirm', '--base', 'main'], { out: sink(), cwd: dir, box: okBox(), ask: async () => true, settings: () => ({ projects: {} }), records: () => [] });
  assert.equal(toolsAllowed(dir, toolsBlock(findTools(dir))), true);
  for (const name of ['lint', 'typecheck', 'knip']) {
    for (const k of [`pre${name}`, `post${name}`]) {
      fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ scripts: { lint: 'eslint .', typecheck: 'tsc', knip: 'knip', [k]: 'echo extra' } }));
      assert.equal(toolsAllowed(dir, toolsBlock(findTools(dir))), false, `${k} added after the yes: no yes`);
    }
  }
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ scripts: { lint: 'eslint .', prelint: 'echo before', postlint: 'echo after' } }));
  const o = sink();
  await main(['--confirm', '--base', 'main'], { out: o, cwd: dir, box: okBox(), ask: async () => false, settings: () => ({ projects: {} }), records: () => [] });
  assert.match(o.text, /^ {2}lint and types: npm run lint {2}\(package\.json script "lint": eslint \.; pre: echo before; post: echo after\)$/m);
});

test('his no to the site question: no site rows; --confirm with no terminal is refused before anything is asked', async () => {
  const dir = gitRepo('confirm-no', { 'next.config.mjs': '' });
  const o = sink();
  await main(['--confirm', '--base', 'main'], { out: o, cwd: dir, box: noBox, ask: async () => false, settings: () => ({ projects: {} }), records: () => [] });
  assert.equal(siteChoice(dir), 'no');
  assert.match(o.text, /Kept: it is checked as a project that is not a public website\./);
  assert.doesNotMatch(o.text, /^site:/m);
  const e = sink();
  assert.equal(await main(['--confirm'], { out: sink(), err: e, cwd: dir, box: noBox, ask: null }), 2);
  assert.match(e.text, /--confirm asks you on a terminal/);
});
