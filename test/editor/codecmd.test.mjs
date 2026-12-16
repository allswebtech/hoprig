// `code` in a terminal Hoprig started (src/editor/codecmd.mjs, src/editor/codebin.mjs): its arguments (lines, relative
// paths, several files, a folder), what it says when nothing can be opened (no dashboard, no page, a refused path),
// that an option of VS Code's goes to a real code further on PATH, and the script Hoprig puts first on PATH.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { CODE_SCRIPT, codeBin, scriptText, withCodeBin } from '../../src/editor/codebin.mjs';
import { dashboardOf, lineOf, main, parseArgs, realCode } from '../../src/editor/codecmd.mjs';

const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'codecmd-')));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
const none = () => false;

test('arguments: a line and a column, a path relative to the shell, several files, a folder, the shell itself', { skip: process.platform === 'win32' && 'Hoprig\'s code is not put on Windows terminals' }, () => {
  assert.deepEqual(lineOf('src/a.js:12', '/w', none), { file: 'src/a.js', line: 12, col: 0 });
  assert.deepEqual(lineOf('src/a.js:12:5', '/w', none), { file: 'src/a.js', line: 12, col: 5 });
  assert.deepEqual(lineOf('a.js', '/w', none), { file: 'a.js', line: 0, col: 0 });
  assert.deepEqual(lineOf('notes:2024', '/w', () => true), { file: 'notes:2024', line: 0, col: 0 }, 'a name on the disk keeps its colon');
  const r = parseArgs(['src/a.js:3', '../b.md', '/abs/c.txt', '.'], '/w/p', { exists: none });
  assert.deepEqual(r.items.map((x) => [x.path, x.line]), [['/w/p/src/a.js', 3], ['/w/b.md', 0], ['/abs/c.txt', 0], ['/w/p', 0]]);
  assert.deepEqual(r.items.map((x) => x.said), ['src/a.js:3', '../b.md', '/abs/c.txt', '.']);
  assert.deepEqual(parseArgs([], '/w/p').items.map((x) => x.path), ['/w/p'], 'no argument: the shell\'s folder');
});

test('options: VS Code\'s -g, -r, -n are taken; --help; -- ends them; another goes to a real code; too many files', { skip: process.platform === 'win32' && 'Hoprig\'s code is not put on Windows terminals' }, () => {
  assert.deepEqual(parseArgs(['-g', 'a.js:4', '-r', '-n'], '/w', { exists: none }).items.map((x) => [x.path, x.line]), [['/w/a.js', 4]]);
  assert.deepEqual(parseArgs(['--help'], '/w'), { help: true });
  assert.deepEqual(parseArgs(['--wait', 'a.js'], '/w'), { pass: '--wait' });
  assert.deepEqual(parseArgs(['--', '-odd.js'], '/w', { exists: none }).items.map((x) => x.path), ['/w/-odd.js']);
  assert.match(parseArgs(Array.from({ length: 21 }, (_, i) => `f${i}`), '/w').error, /at most 20/);
});

/** A dashboard file in a state folder of its own. */
function stateWith(rec) {
  const st = fs.mkdtempSync(path.join(tmp, 'state-'));
  if (rec) fs.writeFileSync(path.join(st, 'dashboard.json'), JSON.stringify(rec));
  return st;
}
const said = () => {
  const lines = [];
  return { lines, err: (l) => lines.push(l), out: (l) => lines.push(l) };
};

test('the dashboard\'s address and key come from its file; a missing or broken file is no dashboard', () => {
  assert.deepEqual(dashboardOf(stateWith({ host: '0.0.0.0', port: 7, key: 'k' })), { url: 'http://127.0.0.1:7', key: 'k' });
  assert.deepEqual(dashboardOf(stateWith({ host: '::', port: 7, key: 'k' })), { url: 'http://[::1]:7', key: 'k' });
  assert.equal(dashboardOf(stateWith(null)), null);
  assert.equal(dashboardOf(stateWith({ port: 7 })), null);
});

test('it asks the dashboard with the key in a header, never on a line; what was refused and a missing page are said', { skip: process.platform === 'win32' && 'Hoprig\'s code is not put on Windows terminals' }, async () => {
  const state = stateWith({ host: '127.0.0.1', port: 9, key: 'the-key' });
  let asked = null;
  const answer = (body, status = 200) => async (url, init) => {
    asked = { url, init };
    return { status, ok: status < 400, json: async () => body };
  };
  const env = { HOPRIG_CODE_STATE: state, HOPRIG_TERM_ID: 'pty-1', PATH: '' }; // seal: a value no program is started with
  let s = said();
  assert.equal(await main(['a.js:7'], { env, cwd: '/w', fetchImpl: answer({ page: true, refused: [], shown: 1 }), ...s }), 0);
  assert.equal(asked.url, 'http://127.0.0.1:9/api/local/code-open');
  assert.equal(asked.init.headers['x-hoprig-local-key'], 'the-key');
  assert.deepEqual(JSON.parse(asked.init.body), { term: 'pty-1', cwd: '/w', items: [{ path: '/w/a.js', line: 7, col: 0 }] });
  assert.deepEqual(s.lines, [], 'nothing said when it opened');

  s = said();
  assert.equal(await main(['/etc/hosts', 'a.js'], { env, cwd: '/w', fetchImpl: answer({ page: true, refused: [{ i: 0, why: 'outside the folders Hoprig\'s editor may open' }], shown: 1 }), ...s }), 1);
  assert.deepEqual(s.lines, ['code: /etc/hosts: outside the folders Hoprig\'s editor may open']);

  s = said();
  assert.equal(await main(['a.js'], { env, cwd: '/w', fetchImpl: answer({ page: false, refused: [], shown: 0 }), ...s }), 1);
  assert.deepEqual(s.lines, ['code: no page shows this terminal now. Open it in Hoprig\'s dashboard, then run code again']);

  s = said();
  assert.equal(await main(['a.js'], { env, cwd: '/w', fetchImpl: answer({ term: false }), ...s }), 1);
  assert.match(s.lines[0], /not one of the running dashboard's/);

  s = said();
  assert.equal(await main(['a.js'], { env, cwd: '/w', fetchImpl: async () => { throw new Error('refused'); }, ...s }), 1);
  assert.match(s.lines[0], /did not answer/);

  s = said();
  assert.equal(await main(['a.js'], { env: { ...env, HOPRIG_CODE_STATE: stateWith(null) }, cwd: '/w', fetchImpl: answer({}), ...s }), 1);
  assert.equal(s.lines[0], 'code: Hoprig\'s dashboard is not running, so nothing was opened');
});

test('VS Code\'s own code takes what this one does not do: its options, and a shell outside Hoprig\'s terminals', { skip: process.platform === 'win32' && 'Hoprig\'s code is not put on Windows terminals' }, async () => {
  const state = stateWith({ host: '127.0.0.1', port: 9, key: 'k' });
  const own = codeBin({ state });
  const other = path.join(tmp, 'vscode-bin');
  fs.mkdirSync(other, { recursive: true });
  fs.writeFileSync(path.join(other, 'code'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  const PATH = [own, other].join(path.delimiter); // seal: a value no program is started with
  assert.equal(realCode({ PATH }, own), path.join(other, 'code'), 'the one after Hoprig\'s'); // seal: a value no program is started with
  assert.equal(realCode({ PATH: own }, own), null); // seal: a value no program is started with
  const runs = [];
  const run = (f, args, e) => (runs.push([f, args, e.HOPRIG_CODE_STATE]), 0);
  assert.equal(await main(['--wait', 'a.js'], { env: { HOPRIG_CODE_STATE: state, HOPRIG_TERM_ID: 'pty-1', PATH }, cwd: '/w', run, ...said() }), 0); // seal: a value no program is started with
  assert.equal(await main(['a.js'], { env: { HOPRIG_CODE_STATE: state, PATH }, cwd: '/w', run, ...said() }), 0); // seal: a value no program is started with
  assert.deepEqual(runs, [[path.join(other, 'code'), ['--wait', 'a.js'], undefined], [path.join(other, 'code'), ['a.js'], undefined]]);
  const s = said();
  assert.equal(await main(['--wait'], { env: { HOPRIG_CODE_STATE: state, HOPRIG_TERM_ID: 'pty-1', PATH: own }, cwd: '/w', ...s }), 2); // seal: a value no program is started with
  assert.match(s.lines[0], /does not know --wait/);
});

test('the script: written once, again when Node moved, first in the search path once; none on Windows', { skip: process.platform === 'win32' && 'a POSIX shell script' }, () => {
  const state = stateWith(null);
  const dir = codeBin({ state });
  assert.equal(dir, path.join(state, 'term-bin'));
  const file = path.join(dir, 'code');
  assert.equal(fs.statSync(file).mode & 0o777, 0o755);
  assert.equal(fs.readFileSync(file, 'utf8'), scriptText(process.execPath, CODE_SCRIPT, state));
  codeBin({ state, node: "/opt/it's node/bin/node" });
  assert.match(fs.readFileSync(file, 'utf8'), /exec '\/opt\/it'\\''s node\/bin\/node' /, 'a quote in a path stays one word');
  assert.equal(codeBin({ state, platform: 'win32' }), null);
  assert.equal(withCodeBin(`/usr/bin${path.delimiter}${dir}`, dir), `${dir}${path.delimiter}/usr/bin`);
  assert.equal(withCodeBin('/usr/bin', null), '/usr/bin');
  codeBin({ state }); // back to this Node
  // The script runs the command: its help, through sh, as a shell would.
  const r = spawnSync('sh', [file, '--help'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^Usage: code <file>/);
});
