// The server object a program connector gets on Windows (src/connectors/runfile.mjs serverOf): the .cmd a name stands
// for with its arguments as they are, since Claude Code wraps a .cmd in cmd.exe and escapes each argument itself;
// what the .cmd reads a second time gets its carets (test/connectors/cmdshim.test.mjs).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hoprig-runfile-win-'));
process.env.HOPRIG_CONFIG_DIR = path.join(tmp, 'config');
process.env.HOPRIG_STATE_DIR = path.join(tmp, 'state');
const { serverOf } = await import('../../src/connectors/runfile.mjs');
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

const bin = path.join(tmp, 'bin dir');
fs.mkdirSync(bin);
fs.writeFileSync(path.join(bin, 'npx.cmd'), '');
const env = { PATHEXT: '.COM;.EXE;.BAT;.CMD' };
// A full path, so resolveWindowsBin checks it as given on any system (a PATH search joins with backslashes).
const npx = path.join(bin, 'npx');
const def = (args) => ({ name: 'tool', kind: 'program', command: npx, args, vars: { A: '1' }, secrets: [] });
const hard = ['-y', 'two words', '100%', '%PATH%', 'x&y', 'c^d', 'bang!', 'a|b', '<in>', '(p)', 'semi;comma,', 'tail\\'];

test('on Windows: the .cmd a name stands for and the arguments exactly as given, no cmd.exe line of its own', () => {
  assert.deepEqual(serverOf(def(hard), { platform: 'win32', env }), { type: 'stdio', command: `${npx}.cmd`, args: hard, env: { A: '1' } });
});

test('on Windows: a .cmd with a double quote in an argument runs, with the carets the .cmd reading takes off', () => {
  assert.deepEqual(serverOf(def(['q"uote', 'x&y']), { platform: 'win32', env }).args, ['q"uote', 'x^&y']);
});

test('on Windows: a .cmd with a line break in an argument is left out, never started with a broken line', () => {
  assert.equal(serverOf(def(['two\nlines']), { platform: 'win32', env }), null);
});

test('elsewhere, and for a name Windows cannot find: the command as given', () => {
  assert.deepEqual(serverOf(def(['q"uote']), { platform: 'linux', env }), { type: 'stdio', command: npx, args: ['q"uote'], env: { A: '1' } });
  assert.deepEqual(serverOf({ ...def(['a']), command: 'nothere' }, { platform: 'win32', env }).command, 'nothere');
});
