// `hoprig check` over small real git repositories: each row fails on a made change and passes on a clean one; a row that
// could not run is not checked and never counts as passed; the exit code tells which; the test command runs only through
// a box. Text that looks like a fault is built from two parts, so that no line here is one.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

const { main, runCheck, format, exitOf, summary, parseArgs, testsRow, lookRow, USAGE, LINES_MAX } = await import('../../src/check/index.mjs');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'l6a-check-'));
test.after(() => fs.rmSync(root, { recursive: true, force: true }));
const LOG = 'console' + '.log';
const MARK = 'TO' + 'DO';
const KEY = 'sk-' + 'q9w8e7r6t5y4u3i2o1p0';

/** A repository with a base commit on main and a branch `work` that adds `files`; the working tree is left on it. */
function repo(name, files, { commit = true } = {}) {
  const dir = fs.mkdtempSync(path.join(root, `${name}-`));
  const git = (...a) => execFileSync('git', ['-C', dir, ...a], { encoding: 'utf8' });
  execFileSync('git', ['init', '-q', '-b', 'main', dir]);
  git('config', 'user.email', 'a@b.c');
  git('config', 'user.name', 'a');
  fs.writeFileSync(path.join(dir, 'seed.txt'), 'seed\n');
  git('add', '-A');
  git('commit', '-qm', 'base');
  git('checkout', '-qb', 'work');
  for (const [f, c] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
    fs.writeFileSync(path.join(dir, f), c);
  }
  if (commit) {
    git('add', '-A');
    git('commit', '-qm', 'change');
  }
  return dir;
}
const sink = () => {
  let t = '';
  return { write: (s) => { t += s; }, get text() { return t; } };
};
const rowOf = (rows, id) => rows.find((r) => r.id === id);
const noBox = { check: () => ({ ok: false, why: 'no box here' }), run: () => assert.fail('nothing may run without a box') };
const okBox = (code = 0, out = '') => ({ calls: [], check: () => ({ ok: true }), run(argv) { this.calls.push(argv); return { ok: true, code, out }; } });

test('a clean change: every row that reads files passes, tests are not checked without a box, exit 3', async () => {
  const dir = repo('clean', { 'a.js': 'export const a = 1;\n' });
  const o = sink();
  const code = await main(['--base', 'main', '--', 'npm', 'test'], { out: o, cwd: dir, box: noBox, look: () => assert.fail('no preview given'), settings: () => ({ projects: {} }) });
  assert.equal(code, 3, 'nothing failed, but the tests could not run');
  const lines = o.text.trim().split('\n');
  assert.match(lines[0], /^tests: not checked: no box on this computer/);
  for (const id of ['leftovers', 'secrets', 'copies', 'dependencies']) assert.ok(lines.includes(`${id}: passed`), `${id}: ${o.text}`);
  assert.match(lines.find((l) => l.startsWith('look:')), /not checked: no preview is running/);
  assert.ok(lines.includes('lint and types: not checked: no lint or type tool known for this kind of project'), o.text);
  assert.ok(lines.includes('dead code: not checked: no dead-code tool known for this kind of project'), o.text);
  assert.ok(!lines.some((l) => l.startsWith('site')), 'not a public website: no site lines');
  assert.match(lines.at(-1), /^Check: 4 passed, 4 not checked \(tests, lint and types, dead code, look\)$/);
});

test('leftovers and secrets fail with the place, and the value is never printed', async () => {
  const dir = repo('bad', { 'src/a.js': `const a = 1;\n// ${MARK} later\n${LOG}(a);\nconst k = "${KEY}";\n` });
  const rows = await runCheck({ dir, base: 'main', test: null, box: noBox, look: null, address: null });
  assert.equal(rowOf(rows, 'leftovers').state, 'failed');
  assert.deepEqual(rowOf(rows, 'leftovers').places.map((p) => p.split(' ')[0]), ['src/a.js:2', 'src/a.js:3']);
  assert.deepEqual(rowOf(rows, 'secrets').places, ['src/a.js:4 a key or token']);
  assert.ok(!format(rows).join('\n').includes(KEY), 'the value is not in the output');
  assert.equal(exitOf(rows), 1);
});

test('files git does not know yet are read, and work not yet committed is read', async () => {
  const dir = repo('wip', { 'old.js': 'export const o = 1;\n' }, { commit: false });
  fs.writeFileSync(path.join(dir, 'new.js'), `export function f() {\n  ${LOG}('x');\n}\n`);
  const rows = await runCheck({ dir, base: 'main', test: null, box: noBox, look: null, address: null, only: ['leftovers'] });
  assert.deepEqual(rows.map((r) => `${r.id}:${r.state}`), ['leftovers:failed']);
  assert.match(rows[0].places[0], /^new\.js:2 /);
});

test('copies: a block added that stands elsewhere in the project fails and names both places', async () => {
  const block = Array.from({ length: 9 }, (_, i) => `  total += price(item${i}) * quantity(item${i}) - discount;`).join('\n');
  const dir = repo('copy', {}, { commit: false });
  fs.writeFileSync(path.join(dir, 'a.js'), `function a() {\n${block}\n}\n`);
  execFileSync('git', ['-C', dir, 'add', '-A']);
  execFileSync('git', ['-C', dir, 'commit', '-qm', 'a']);
  fs.writeFileSync(path.join(dir, 'b.js'), `function b() {\n${block}\n}\n`);
  execFileSync('git', ['-C', dir, 'add', '-A']);
  execFileSync('git', ['-C', dir, 'commit', '-qm', 'b']);
  const rows = await runCheck({ dir, base: 'main', test: null, box: noBox, look: null, address: null, only: ['copies'] });
  assert.equal(rows[0].state, 'failed');
  assert.deepEqual(rows[0].places.map((p) => p.replace(/ also in .*/, '')).sort(), ['a.js:2', 'b.js:2']);
  assert.match(rows[0].places[0], /also in [ab]\.js:2/);
});

test('dependencies: the change is named for review and does not fail', async () => {
  const dir = repo('dep', { 'package.json': JSON.stringify({ name: 'x', dependencies: { left: '^1.0.0' } }) });
  const rows = await runCheck({ dir, base: 'main', test: null, box: noBox, look: null, address: null, only: ['dependencies'] });
  assert.equal(rows[0].state, 'passed');
  assert.match(rows[0].note, /^new or changed: left \^1\.0\.0/);
  assert.match(format(rows)[0], /^dependencies: passed, new or changed: left/);
});

test('tests run only through a box, as an array, and a failing exit is a failed row with its last lines', async () => {
  const none = await testsRow({ dir: root, test: ['npm', 'test'], box: noBox });
  assert.equal(none.state, 'notchecked');
  assert.match(none.why, /no box/);
  assert.equal((await testsRow({ dir: root, test: null, box: okBox() })).state, 'notchecked', 'no command: not checked');
  const dir = repo('boxed', { 'a.js': 'x\n' });
  const pass = okBox(0);
  assert.equal((await testsRow({ dir, test: ['npm', 'test'], box: pass })).state, 'passed');
  assert.deepEqual(pass.calls, [['npm', 'test']], 'the command went through the box as the words it was given');
  const fail = await testsRow({ dir, test: ['npm', 'test'], box: okBox(1, 'one\nnot ok 3 - the thing\ntwo') });
  assert.equal(fail.state, 'failed');
  assert.match(fail.places[0], /npm test exited with code 1/);
  assert.deepEqual(fail.tail, ['one', 'not ok 3 - the thing', 'two']);
});

test('a project file never decides the command: with no words after "--" and no setting, no test runs', async () => {
  const dir = repo('pkg', { 'package.json': JSON.stringify({ scripts: { test: 'echo from the project file' } }) });
  const box = okBox(0);
  const o = sink();
  await main(['--base', 'main'], { out: o, cwd: dir, box, settings: () => ({ projects: {} }) });
  assert.deepEqual(box.calls, []);
  assert.match(o.text, /tests: not checked: no test command is set/);
  const set = okBox(0);
  await main(['--base', 'main'], { out: sink(), cwd: dir, box: set, settings: () => ({ projects: { [path.basename(dir)]: { test: ['make', 'check'] } } }) });
  assert.deepEqual(set.calls, [['make', 'check']], 'the owner\'s own setting for the project is the other source');
});

test('look: only for a preview already running on this computer; nothing is started', async () => {
  assert.equal((await lookRow({ address: null, look: () => assert.fail('no') })).state, 'notchecked');
  assert.match((await lookRow({ address: 'http://example.com/', look: () => assert.fail('no') })).why, /only a preview on this computer/);
  const down = await lookRow({ address: 'http://127.0.0.1:8861/', look: async () => ({ reached: false, problems: [] }) });
  assert.deepEqual([down.state, down.why], ['notchecked', 'nothing answers at that address']);
  const bad = await lookRow({ address: 'http://127.0.0.1:8861/', look: async () => ({ reached: true, browser: true, sizes: ['phone'], problems: [{ kind: 'sideways', text: 'Scrolls sideways on a phone.' }] }) });
  assert.deepEqual([bad.state, bad.places], ['failed', ['Scrolls sideways on a phone.']]);
  const good = await lookRow({ address: 'http://localhost:8861/', look: async (a) => ({ reached: true, browser: true, sizes: ['phone'], problems: [], a }) });
  assert.equal(good.state, 'passed');
  const nob = await lookRow({ address: 'http://127.0.0.1:8861/', look: async () => ({ reached: true, browser: false, problems: [] }) });
  assert.equal(nob.state, 'notchecked', 'a page seen without a browser is not counted as looked at');
  const part = await lookRow({ address: 'http://127.0.0.1:8861/', look: async () => ({ reached: true, browser: true, partial: true, problems: [] }) });
  assert.equal(part.state, 'notchecked');
});

test('exit codes, the summary line and the length of the output', () => {
  const p = { id: 'a', state: 'passed' };
  const f = { id: 'b', state: 'failed', places: ['x:1 y'] };
  const n = { id: 'c', state: 'notchecked', why: 'because' };
  assert.equal(exitOf([p]), 0);
  assert.equal(exitOf([p, n]), 3);
  assert.equal(exitOf([p, n, f]), 1, 'a failed row outranks a row not checked');
  assert.equal(summary([p, f, n]), 'Check: 1 passed, 1 failed (b), 1 not checked (because)');
  const many = Array.from({ length: 80 }, (_, i) => ({ id: `r${i}`, state: 'passed' }));
  const lines = format(many);
  assert.equal(lines.length, LINES_MAX);
  assert.match(lines.at(-1), /^Check: /);
  assert.match(lines.at(-2), /^and \d+ more lines$/);
  assert.match(lineFailed(), /^b: failed: a:1 w; a:2 w; a:3 w and 2 more$/);
  function lineFailed() {
    return format([{ id: 'b', state: 'failed', places: [1, 2, 3, 4, 5].map((i) => `a:${i} w`) }])[0];
  }
});

test('options: a wrong one is refused with exit 2 and runs nothing', async () => {
  assert.deepEqual(parseArgs(['--base', 'main', '--look', 'http://127.0.0.1:1/', '--', 'npm', 'test']), { base: 'main', look: 'http://127.0.0.1:1/', test: ['npm', 'test'], confirm: false });
  assert.match(parseArgs(['--what']).why, /unknown option/);
  assert.match(parseArgs(['--base']).why, /needs a value/);
  assert.match(parseArgs(['--base', '-x']).why, /needs a value/);
  assert.match(parseArgs(['--base', 'a b']).why, /commit, branch or tag/);
  assert.match(parseArgs(['--']).why, /comes after/);
  const e = sink();
  assert.equal(await main(['--what'], { err: e, out: sink(), cwd: root, box: noBox }), 2);
  assert.match(e.text, /unknown option/);
  assert.match(USAGE, /hoprig-check-ok/);
  const notGit = fs.mkdtempSync(path.join(root, 'plain-'));
  const e2 = sink();
  assert.equal(await main([], { err: e2, out: sink(), cwd: notGit, box: noBox }), 2);
});

test('dependencies: an address with a token in it is named, never printed', async () => {
  const TOKEN = 'gh' + 'p_' + 'a1B2c3D4e5F6g7H8i9J0k1L2m3N4';
  const dir = repo('depsecret', {
    'package.json': JSON.stringify({ name: 'x', dependencies: { priv: `git+https://user:${TOKEN}@example.com/o/r.git`, other: `git+https://${'q'.repeat(12)}@example.com/o/s.git` } }),
  });
  const rows = await runCheck({ dir, base: 'main', test: null, box: noBox, look: null, address: null, only: ['dependencies'] });
  const text = JSON.stringify(rows) + format(rows).join('\n');
  assert.ok(!text.includes(TOKEN), 'the token is not in the output');
  assert.ok(!text.includes('q'.repeat(12)), 'a user name in an address is not shown either');
  assert.match(rows[0].note, /priv \(an address, not shown\)/);
});

test('new files that were not read make leftovers and secrets not checked, never passed', async () => {
  const dir = repo('unread', {}, { commit: false });
  fs.writeFileSync(path.join(dir, 'big.js'), `// ${MARK}\n` + 'x'.repeat(310_000));
  fs.writeFileSync(path.join(dir, 'café.js'), `${LOG}('x');\n`);
  fs.writeFileSync(path.join(dir, 'pic.bin'), Buffer.from([0, 1, 2, 3]));
  const rows = await runCheck({ dir, base: 'main', test: null, box: noBox, look: null, address: null, only: ['leftovers', 'secrets'] });
  assert.equal(rowOf(rows, 'leftovers').state, 'failed', 'the file with a quoted name is read, so its debug line is found');
  assert.match(rowOf(rows, 'leftovers').places.join('\n'), /café\.js:1/);
  const sec = rowOf(rows, 'secrets');
  assert.equal(sec.state, 'notchecked');
  assert.match(sec.why, /^1 new file not read \(e\.g\. big\.js\)$/, 'the big file is named, the binary one is no fault');
});

test('a manifest that cannot be read makes dependencies not checked; a big lock file is read whole', async () => {
  const bad = repo('badmanifest', { 'package.json': '{ not json' });
  const rows = await runCheck({ dir: bad, base: 'main', test: null, box: noBox, look: null, address: null, only: ['dependencies'] });
  assert.equal(rows[0].state, 'notchecked');
  assert.match(rows[0].why, /package\.json could not be read/);
  const packages = { '': {} };
  for (let i = 0; i < 4000; i++) packages[`node_modules/p${i}`] = { version: '1.0.0', resolved: 'https://example.com/' + 'x'.repeat(40) };
  const big = repo('biglock', { 'package-lock.json': JSON.stringify({ lockfileVersion: 3, packages }) }, { commit: false });
  assert.ok(fs.statSync(path.join(big, 'package-lock.json')).size > 300_000);
  const r2 = await runCheck({ dir: big, base: 'main', test: null, box: noBox, look: null, address: null, only: ['dependencies'] });
  assert.equal(r2[0].state, 'passed');
  assert.match(r2[0].note, /^new or changed: p0 1\.0\.0/, 'the lock file over 300 KB is compared, not taken as empty');
});
