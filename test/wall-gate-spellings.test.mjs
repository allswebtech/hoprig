// The PreToolUse shell gate of "Allow everything" (launch.mjs wallGate) starts the hook program only for a command line
// that may hold rm. Every command the floor (wall.mjs wipesWhole) reads as wiping a whole place must still start it,
// in every spelling bash joins back into rm; ordinary text with a line break after an r must not.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { wallGate } from '../src/launch.mjs';
import { wipesWhole } from '../src/wall.mjs';

const POSIX = { skip: process.platform === 'win32' && 'the gate is a POSIX shell test' };
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hoprig-gatespell-'));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
fs.mkdirSync(path.join(tmp, 'runs'));
fs.mkdirSync(path.join(tmp, 'hook-settings'));
fs.writeFileSync(path.join(tmp, 'hook-settings', 'r1.json.all'), '');
const out = path.join(tmp, 'started');
const gate = wallGate(`cat > '${out}'`, { floor: true, win: false });

function starts(input) {
  fs.rmSync(out, { force: true });
  const r = spawnSync('sh', ['-c', gate], { input: JSON.stringify(input), env: { ...process.env, HOPRIG_RUN_FILE: path.join(tmp, 'runs', 'r1.json') } });
  assert.equal(r.status, 0, String(r.stderr));
  return fs.existsSync(out);
}
const bash = (command) => ({ session_id: 's', hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command, description: 'x' } });

// rm as bash joins it again from pieces.
const RM = ['rm', "'rm'", '"rm"', "r'm'", 'r"m"', "'r'm", '"r"m', 'r\\m', '\\rm', "$'rm'", "$'\\x72m'", "$'\\162m'", "r''m", 'r""m', 'r\\\nm', '/bin/rm', 'command rm', 'sudo rm', '"$(echo)"rm'];
const AFTER = [' ', '\t', '\n', ' -- '];
const ARGS = ['-rf /', '-rf ~', '-rf "$HOME"', '-rf /*', '-rf ~/*', '--no-preserve-root -rf /', '-fr -- /'];
const BEFORE = ['', 'cd /tmp && ', 'true; ', 'echo a | ', '(', 'nice '];

test('every command the floor holds still starts the hook, in every generated spelling', POSIX, () => {
  let hits = 0;
  const missed = [];
  for (const b of BEFORE) for (const r of RM) for (const a of AFTER) for (const x of ARGS) {
    const command = `${b}${r}${a}${x}${b === '(' ? ')' : ''}`;
    if (!wipesWhole({ command })) continue;
    hits++;
    if (!starts(bash(command))) missed.push(command);
  }
  assert.ok(hits > 200, `the floor read ${hits} of the spellings as hits: too few to prove anything`);
  assert.deepEqual(missed, []);
});

test('the plain wipes the floor names start the hook', POSIX, () => {
  for (const command of ['rm -rf /', 'rm -rf ~', 'sudo rm -rf /', 'rm>x -rf /', 'rm<x -rf /', 'cd ~/Workspace && rm -rf projects']) {
    assert.ok(starts(bash(command)), command);
  }
});

test('an edit whose text only has line breaks after an r starts no hook', POSIX, () => {
  const edit = { session_id: 's', hook_event_name: 'PreToolUse', tool_name: 'Edit', tool_input: { file_path: '/tmp/a.txt', old_string: 'for\nuser\n', new_string: 'error\nfor\n' } };
  assert.equal(starts(edit), false);
});
