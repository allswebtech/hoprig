// The launcher a .cmd or .bat connector starts through on Windows (src/connectors/cmdlaunch.mjs). Claude Code starts an
// .exe without cmd.exe, so the words reach the launcher exactly. Here: how it reads and finds them (pure, on any
// system), what its cmd.exe line delivers (cmd.exe's two readings and the program's own reading played, on any
// system), that it is a pipe that ends with its program (a real child, on every system; on Windows by its tree, with
// the system's answers played), and on Windows a real .cmd started through it the way Claude Code starts it.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { GRACE_MS, escapesTwice, handsOnAll, launchPlan, programEnd } from '../../src/connectors/cmdlaunch.mjs';
import { endTree } from '../../src/cmdtree.mjs';
import { resolveWindowsBin, windowsSpawnPlan } from '../../src/winspawn.mjs';

const LAUNCHER = fileURLToPath(new URL('../../src/connectors/cmdlaunch.mjs', import.meta.url));
const WIN = { Path: 'C:\\tools;C:\\Windows\\system32', PATHEXT: '.COM;.EXE;.BAT;.CMD', ComSpec: 'C:\\Windows\\system32\\cmd.exe' }; // seal: a made-up Windows PATH handed to a pure function, nothing is started with it
const CHAT = 'C:\\work\\acme';
const holds = (...files) => (p) => files.includes(p);
const onPath = holds('C:\\tools\\npx.cmd', 'C:\\tools\\uvx.exe');
// npm's own npx.cmd (npm 10) and a file npm makes for a package (cmd-shim): only %~dp0 and %*, read as they are.
const NPX_CMD = [':: Created by npm, please don\'t edit manually.', '@ECHO OFF', '', 'SETLOCAL', '', 'SET "NODE_EXE=%~dp0\\node.exe"', 'IF NOT EXIST "%NODE_EXE%" (', '  SET "NODE_EXE=node"', ')', '',
  'SET "NPM_PREFIX_JS=%~dp0\\node_modules\\npm\\bin\\npm-prefix.js"', 'SET "NPX_CLI_JS=%~dp0\\node_modules\\npm\\bin\\npx-cli.js"', 'FOR /F "delims=" %%F IN (\'CALL "%NODE_EXE%" "%NPM_PREFIX_JS%"\') DO (',
  '  SET "NPM_PREFIX_NPX_CLI_JS=%%F\\node_modules\\npm\\bin\\npx-cli.js"', ')', 'IF EXIST "%NPM_PREFIX_NPX_CLI_JS%" (', '  SET "NPX_CLI_JS=%NPM_PREFIX_NPX_CLI_JS%"', ')', '', '"%NODE_EXE%" "%NPX_CLI_JS%" %*', ''].join('\r\n');
const CMD_SHIM = ['@ECHO off', 'GOTO start', ':find_dp0', 'SET dp0=%~dp0', 'EXIT /b', ':start', 'SETLOCAL', 'CALL :find_dp0', '', 'IF EXIST "%dp0%\\node.exe" (', '  SET "_prog=%dp0%\\node.exe"', ') ELSE (', '  SET "_prog=node"',
  '  SET PATHEXT=%PATHEXT:;.JS;=;%', ')', '', 'endLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & "%_prog%"  "%dp0%\\..\\mcp-server\\dist\\index.js" %*', ''].join('\r\n');
// A batch file written by hand that reads its own parameters, the usual batch way.
const START_CMD = ['@echo off', 'if /i "%~1"=="--stdio" set "MODE=stdio"', 'set "ROOT=%~2"', 'node "%~dp0server.js" "%~1" "%ROOT%" "%~3" "%~4" "%~5" "%~6" "%~7" "%~8" "%~9"', ''].join('\r\n');
const texts = (p) => {
  if (/[\\/]npx\.cmd$/i.test(p)) return NPX_CMD;
  if (/[\\/]mcp-server\.cmd$/i.test(p)) return CMD_SHIM;
  if (/[\\/]start\.cmd$/i.test(p)) return START_CMD;
  throw Object.assign(new Error(`ENOENT: ${p}`), { code: 'ENOENT' });
};
const plan = (words, o = {}) => launchPlan(words, { platform: 'win32', cwd: CHAT, env: WIN, exists: onPath, read: texts, ...o });

test('launcher: the first word is the command, the rest are its arguments, each as given', () => {
  assert.deepEqual(plan(['npx', '-y', 'a b', '', 'q"&']), windowsSpawnPlan('C:\\tools\\npx.cmd', ['-y', 'a b', '', 'q"&'], WIN));
  assert.deepEqual(plan(['uvx', 'say "hi" & x', 'two\nlines', '']), { command: 'C:\\tools\\uvx.exe', args: ['say "hi" & x', 'two\nlines', ''], options: {} }, 'an .exe gets its words as they are, a line break too');
  assert.deepEqual(plan(['nothere', 'a']), { command: 'nothere', args: ['a'], options: {} }, 'a name not found is started as given (the start then says it is missing)');
  assert.deepEqual(launchPlan(['npx', 'a\\\\"b', '%PATH%'], { platform: 'linux', cwd: '/w', env: {} }), { command: 'npx', args: ['a\\\\"b', '%PATH%'], options: {} }, 'elsewhere as given');
  assert.deepEqual(plan([]), { error: 'no command was given' });
});

test('launcher: the command is found as Claude Code finds it: in the chat folder first, a relative path from there, then PATH', () => {
  const both = holds('C:\\work\\acme\\npx.cmd', 'C:\\tools\\npx.cmd', 'C:\\work\\acme\\node_modules\\.bin\\mcp-server.cmd');
  assert.deepEqual(plan(['npx', 'x'], { exists: both }), windowsSpawnPlan('C:\\work\\acme\\npx.cmd', ['x'], WIN), 'the chat folder before PATH');
  const shim = windowsSpawnPlan('C:\\work\\acme\\node_modules\\.bin\\mcp-server.cmd', ['--root', 'C:\\data\\\\'], WIN);
  assert.deepEqual(plan(['node_modules\\.bin\\mcp-server', '--root', 'C:\\data\\\\'], { exists: both }), shim);
  assert.deepEqual(plan(['node_modules/.bin/mcp-server', '--root', 'C:\\data\\\\'], { exists: both }), shim, 'with forward slashes too');
  assert.deepEqual(plan(['npx', 'x'], { env: { ...WIN, Path: 'D:\\own' }, exists: holds('D:\\own\\npx.cmd') }), windowsSpawnPlan('D:\\own\\npx.cmd', ['x'], WIN), 'the PATH the launcher itself got'); // seal: a made-up Windows PATH handed to a pure function, nothing is started with it
  // The same search for the run file (runfile.mjs serverOf) and the launcher; without a folder, as before.
  assert.equal(resolveWindowsBin('npx', WIN, both, CHAT), 'C:\\work\\acme\\npx.cmd');
  assert.equal(resolveWindowsBin('npx', WIN, both), 'C:\\tools\\npx.cmd');
  assert.equal(resolveWindowsBin('C:\\tools\\npx', WIN, both, CHAT), 'C:\\tools\\npx.cmd', 'a full path stays as it is');
  assert.equal(resolveWindowsBin('node_modules\\.bin\\mcp-server', WIN, both), null, 'a relative path without a folder: not found in the dashboard\'s own');
});

// Windows reads a '/' in a path as a '\': the file a played `exists` holds is found by either.
const winHolds = (...files) => (p) => files.includes(p.replace(/\//g, '\\'));

test('launcher: a .cmd named by its full path starts the same whichever slashes it is written with, a network path too', () => {
  const at = winHolds('C:\\tools\\npx.cmd', '\\\\host\\share\\bin\\npx.cmd');
  const words = ['-y', 'https://example.com/a/b', 'C:/data/x'];
  const local = windowsSpawnPlan('C:\\tools\\npx.cmd', words, WIN);
  for (const command of ['C:\\tools\\npx', 'C:/tools/npx', 'C:/tools\\npx', 'C:\\tools/npx.cmd']) assert.deepEqual(plan([command, ...words], { exists: at }), local, command);
  const share = windowsSpawnPlan('\\\\host\\share\\bin\\npx.cmd', words, WIN);
  for (const command of ['\\\\host\\share\\bin\\npx', '//host/share/bin/npx', '\\\\host/share\\bin/npx']) assert.deepEqual(plan([command, ...words], { exists: at }), share, command);
  // cmd.exe ends a command word at a '/' (`ipconfig/all`): the line names the file with '\' only, its arguments as given.
  assert.equal(local.args[3], '"C:\\tools\\npx.cmd ^^^"-y^^^" ^^^"https://example.com/a/b^^^" ^^^"C:/data/x^^^""');
  assert.equal(windowsSpawnPlan('node_modules/.bin/x.cmd', [], WIN).args[3], '"node_modules\\.bin\\x.cmd"', 'a relative one too');
  assert.deepEqual(windowsSpawnPlan('C:/tools/uvx.exe', ['a/b'], WIN), { command: 'C:/tools/uvx.exe', args: ['a/b'], options: {} }, 'an .exe starts without cmd.exe: as written');
});

test('launcher: a .cmd argument with a line break is refused, never started with a changed line', () => {
  assert.deepEqual(plan(['npx', 'ok', 'two\nlines']), { error: 'an argument holds a line break, which cmd.exe cannot pass on' });
  assert.deepEqual(plan(['npx', 'a\r']), { error: 'an argument holds a line break, which cmd.exe cannot pass on' });
});

// One cmd.exe reading: carets off outside quotes; a bare & | < > there would end or redirect the command.
function cmdRead(line) {
  let out = '';
  let inside = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') inside = !inside;
    else if (!inside && ch === '^') {
      out += line[++i];
      continue;
    } else if (!inside && /[&|<>]/.test(ch)) throw new Error(`breaks out at ${i}: ${line}`);
    out += ch;
  }
  return out;
}

// The program's reading of its command line (MSVC rules, as Node and most programs read it).
function msvcSplit(line) {
  const out = [];
  let i = 0;
  while (i < line.length) {
    while (line[i] === ' ' || line[i] === '\t') i++;
    if (i >= line.length) break;
    let a = '';
    let q = false;
    for (; i < line.length; i++) {
      const ch = line[i];
      if (!q && (ch === ' ' || ch === '\t')) break;
      if (ch === '\\') {
        let n = 0;
        while (line[i] === '\\') n++, i++;
        if (line[i] === '"') {
          a += '\\'.repeat(n >> 1);
          if (n % 2) a += '"';
          else q = !q;
        } else {
          a += '\\'.repeat(n);
          i--;
        }
      } else if (ch === '"') q = !q;
      else a += ch;
    }
    out.push(a);
  }
  return out;
}

// What the program of the .cmd gets from the launcher's start: cmd.exe /s /c takes the outer quotes off and reads the
// line once (the file is its first word), the .cmd reads its %* once more, and the program splits what is left.
function arrives(args) {
  const p = plan(['npx', ...args]);
  assert.deepEqual([p.command, ...p.args.slice(0, 3)], [WIN.ComSpec, '/d', '/s', '/c']);
  const once = cmdRead(p.args[3].slice(1, -1));
  assert.ok(once.startsWith('C:\\tools\\npx.cmd '), once);
  return msvcSplit(cmdRead(once.slice('C:\\tools\\npx.cmd '.length)));
}

const hard = ['&', '|', '<', '>', '^', '%', '!', '(', ')', 'two words', 'tail\\', '', '"', 'x&y', '%PATH%', 'c^d', 'a|b', '<in>',
  '(p)', 'bang!', 'semi;comma,', 'star*?', 'back`tick', 'q"uote & calc', '"&"', '\\"&', 'a\\"b|c', 'one\\', '""&&""', 'end"'];
// Backslash runs before a double quote or at the end: what cross-spawn 7.0 (the escaping Claude Code 2.1.341 has) does
// not hand on exactly, and what 7.1 escapes in another way again.
const runs = ['a\\\\"b', 'x\\\\\\"&', '\\\\"', 'tail\\\\', 'end\\\\\\', '{"p":"C:\\\\t\\\\"}', 'C:\\\\a\\\\\\b', '\\\\\\', '100%"\\\\', '\\\\"start'];

test('launcher: every hard argument arrives exactly through the .cmd, alone and all in one line, and runs nothing', () => {
  for (const a of [...hard, ...runs]) assert.deepEqual(arrives([a, 'next']), [a, 'next'], JSON.stringify(a));
  for (const a of [...hard, ...runs]) assert.deepEqual(arrives(['first', a]), ['first', a], `${JSON.stringify(a)}, as the last argument`);
  assert.deepEqual(arrives([...hard, ...runs]), [...hard, ...runs]);
  assert.deepEqual(arrives([...runs, ...hard].reverse()), [...runs, ...hard].reverse());
});

test('launcher: random argument lists, backslash runs and quotes among them, arrive exactly', () => {
  let seed = 12345;
  const rnd = (n) => ((seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) >>> 16) % n;
  const chars = ['a', 'b', ' ', '"', '"', '\\', '\\', '\\', '&', '|', '<', '>', '^', '%', '!', '(', ')', ';', ',', '*', '?', '`', '=', '\t'];
  for (let k = 0; k < 4000; k++) {
    const args = Array.from({ length: 1 + rnd(4) }, () => Array.from({ length: rnd(9) }, () => chars[rnd(chars.length)]).join(''));
    assert.deepEqual(arrives(args), args, JSON.stringify(args));
  }
});

test('launcher: a batch file is escaped twice only when it hands its arguments on with %* and reads none itself', () => {
  for (const [name, text] of [['npx.cmd', NPX_CMD], ['cmd-shim', CMD_SHIM]]) assert.equal(handsOnAll(text), true, name);
  for (const t of ['@node x.js %*', '@"%~dp0\\node.exe" "%~dp0\\cli.js" %*', 'echo 100%% %*', 'echo %%1 %*', 'set "A=%dp0%1" & node %*', 'echo 50% done %1 & node %*']) assert.equal(handsOnAll(t), true, t); // as cmd.exe reads them: %% is a percent sign, %dp0% and "% done %" variables
  for (const t of [START_CMD, 'node x.js %1', 'node x.js "%~1" %*', 'set "D=%~dp1" & node %*', 'set "W=%~$PATH:1"', 'shift & node "%~1" %*', 'node x.js %9 %*', '@echo off', '']) assert.equal(handsOnAll(t), false, t);
  assert.equal(escapesTwice('C:\\tools\\gone.cmd', texts), true, 'a file that cannot be read: as an npm shim, as before');
  assert.equal(escapesTwice('C:\\tools\\uvx.exe', () => assert.fail('an .exe is never read')), true);
  assert.deepEqual(windowsSpawnPlan('C:\\tools\\npx.cmd', ['a b'], WIN), windowsSpawnPlan('C:\\tools\\npx.cmd', ['a b'], WIN, true), 'the other callers keep the escaping of an npm shim');
});

// What a batch file that reads its own parameters gets from the launcher's start: cmd.exe /s /c takes the outer quotes
// off and reads the line once, and the file's %~n is its nth parameter (split at spaces, tabs, commas, semicolons and
// equals signs outside double quotes) with a surrounding pair of quotes taken off.
function batchParams(text) {
  const out = [];
  let cur = null;
  let q = false;
  for (const ch of text) {
    if (!q && /[ \t,;=]/.test(ch)) {
      if (cur !== null) out.push(cur);
      cur = null;
      continue;
    }
    if (ch === '"') q = !q;
    cur = (cur ?? '') + ch;
  }
  if (cur !== null) out.push(cur);
  return out;
}
const tilde = (p) => p.replace(/^"/, '').replace(/"$/, '');

test('launcher: a batch file written by hand that reads "%~1" gets each word itself, as from Claude Code before', () => {
  const at = holds('C:\\work\\acme\\tools\\mcp\\start.cmd');
  const words = ['--stdio', 'C:\\data', 'two words', 'C:\\Program Files\\x', 'a=b', 'x&y', 'semi;comma,', '(p)', 'a|b'];
  const p = plan(['tools\\mcp\\start.cmd', ...words], { exists: at });
  assert.deepEqual([p.command, ...p.args.slice(0, 3)], [WIN.ComSpec, '/d', '/s', '/c']);
  const once = cmdRead(p.args[3].slice(1, -1));
  const file = 'C:\\work\\acme\\tools\\mcp\\start.cmd ';
  assert.ok(once.startsWith(file), once);
  assert.deepEqual(batchParams(once.slice(file.length)).map(tilde), words, once);
  assert.deepEqual(p, windowsSpawnPlan('C:\\work\\acme\\tools\\mcp\\start.cmd', words, WIN, false), 'escaped once, as cross-spawn escapes a batch file outside node_modules\\.bin');
});

// The launcher as Claude Code starts it: an .exe (this Node) with no shell, the words as plain arguments.
const start = (words) => spawn(process.execPath, [LAUNCHER, ...words], { stdio: ['pipe', 'pipe', 'pipe'] });
const read = (stream) => new Promise((resolve) => {
  const parts = [];
  stream.on('data', (c) => parts.push(c));
  stream.on('end', () => resolve(Buffer.concat(parts)));
});
const ended = (p) => new Promise((resolve) => p.on('exit', (code, signal) => resolve({ code, signal })));
const firstLine = (stream) => new Promise((resolve) => {
  let buf = '';
  stream.on('data', (c) => {
    buf += c;
    if (buf.includes('\n')) resolve(buf.slice(0, buf.indexOf('\n')));
  });
});
function running(pid) {
  try {
    process.kill(pid, 0);
  } catch {
    return false;
  }
  try {
    return !/^\d+ \(.*\) Z/s.test(fs.readFileSync(`/proc/${pid}/stat`, 'utf8')); // an ended child its parent has not collected yet is ended
  } catch {
    return true;
  }
}
async function gone(pids, ms = 5000) {
  for (const t0 = Date.now(); Date.now() - t0 < ms; await new Promise((r) => setTimeout(r, 50))) if (!pids.some(running)) return true;
  return false;
}

test('launcher: a pipe: the input reaches the program byte for byte, its output comes back unchanged, its exit code is the launcher\'s', async () => {
  const echo = 'process.stdin.pipe(process.stdout); process.stdin.on("end", () => { process.exitCode = 7; });';
  const p = start([process.execPath, '-e', echo]);
  const [out, err] = [read(p.stdout), read(p.stderr)];
  const bytes = Buffer.concat([Buffer.from(Array.from({ length: 256 }, (_, i) => i)), crypto.randomBytes(64 * 1024), Buffer.from('\r\n\n\0{"jsonrpc":"2.0","id":1}\n')]);
  p.stdin.end(bytes);
  const [o, e, r] = await Promise.all([out, err, ended(p)]);
  assert.ok(o.equals(bytes), `${o.length} of ${bytes.length} bytes came back, the same: ${o.equals(bytes.subarray(0, o.length))}`);
  assert.deepEqual(r, { code: 7, signal: null });
  assert.equal(e.length, 0, `nothing of its own on stderr either: ${e}`);
});

test('launcher: a program that cannot start: one line on stderr without its words, exit code 1, nothing on stdout', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hoprig-cmdlaunch-'));
  try {
    const p = start([path.join(dir, 'no-such-program'), '--token=standin-launch-key']);
    const [out, err] = [read(p.stdout), read(p.stderr)];
    p.stdin.end();
    const [o, e, r] = await Promise.all([out, err, ended(p)]);
    assert.equal(o.length, 0);
    assert.equal(r.code, 1);
    assert.equal(String(e), 'hoprig: the connector could not be started: ENOENT\n');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// Ending a tree on Windows reads the processes through PowerShell, which the sealed runner does not start; the end
// of a tree itself is tested with a played process table in test/ship/wintree.test.mjs.
const ends = { skip: process.platform === 'win32' && 'the end of a tree on Windows reads processes through PowerShell' };

test('launcher: when its input closes, a program that does not end by itself is ended after GRACE_MS, with what it started', ends, async () => {
  const script = 'const c = require("node:child_process").spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" }); process.stdout.write(JSON.stringify([process.pid, c.pid]) + "\\n"); process.stdin.resume(); process.stdin.on("end", () => setInterval(() => {}, 1000));';
  const p = start([process.execPath, '-e', script]);
  const pids = JSON.parse(await firstLine(p.stdout));
  try {
    const t = Date.now();
    p.stdin.end();
    const r = await ended(p);
    const took = Date.now() - t;
    assert.ok(took >= GRACE_MS - 20, `ended after ${took} ms, not before its ${GRACE_MS} ms`);
    assert.equal(r.code, 128 + os.constants.signals.SIGKILL);
    assert.equal(await gone(pids), true, `${pids} ended`);
  } finally {
    for (const pid of pids) try { process.kill(pid, 'SIGKILL'); } catch { /* ended */ }
  }
});

test('launcher: a program that ends by itself when its input closes keeps its own exit code', ends, async () => {
  const p = start([process.execPath, '-e', 'process.stdin.resume(); process.stdin.on("end", () => process.exit(3));']);
  p.stdin.end();
  assert.deepEqual(await ended(p), { code: 3, signal: null });
});

test('launcher: ended by a signal, it ends its program and what that started first', ends, async () => {
  const script = 'const c = require("node:child_process").spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" }); process.stdout.write(JSON.stringify([process.pid, c.pid]) + "\\n"); setInterval(() => {}, 1000);';
  const p = start([process.execPath, '-e', script]);
  const pids = JSON.parse(await firstLine(p.stdout));
  try {
    p.kill('SIGTERM');
    await ended(p);
    assert.equal(await gone(pids), true, `${pids} ended`);
  } finally {
    for (const pid of pids) try { process.kill(pid, 'SIGKILL'); } catch { /* ended */ }
  }
});

test('launcher: ended outright, its program reads the end of its input', ends, async () => {
  const p = start([process.execPath, '-e', 'process.stdout.write(process.pid + "\\n"); process.stdin.resume(); process.stdin.on("end", () => process.exit(0));']);
  const pid = Number(await firstLine(p.stdout));
  try {
    p.kill('SIGKILL');
    await ended(p);
    assert.equal(await gone([pid]), true);
  } finally {
    try { process.kill(pid, 'SIGKILL'); } catch { /* ended */ }
  }
});

// The end on Windows with the system's answers played: cmd.exe (pid 100) started just after the launcher's moment t0.
// Windows gave pid 100 before to a process that ended long ago, and 103, an app that one started (or explorer.exe,
// which names its ended userinit.exe), still names it as its parent; 104 runs under 103.
test('launcher: ended on Windows, what its program started goes, an older process that names the same pid stays', async () => {
  const t0 = Date.now();
  const procs = new Map([
    [100, { ppid: 60, start: t0 + 300 }], // cmd.exe, the program
    [101, { ppid: 100, start: t0 + 400 }], // the .cmd's node
    [102, { ppid: 101, start: t0 + 500 }], // what that started
    [103, { ppid: 100, start: t0 - 3_600_000 }], // older than cmd.exe: it names an earlier holder of pid 100
    [104, { ppid: 103, start: t0 - 3_000_000 }],
  ]);
  const ended = [];
  const child = Object.assign(new EventEmitter(), { pid: 100, exitCode: null, signalCode: null });
  child.kill = (sig) => {
    ended.push(['its handle', sig]);
    child.signalCode = sig;
    setImmediate(() => child.emit('exit', null, sig));
    return true;
  };
  const end = programEnd(child, t0, { platform: 'win32', end: (root, sig, o) => endTree(root, sig, { ...o, table: async () => procs, kill: (pid, s) => ended.push([pid, s]) }) });
  assert.deepEqual(await end(), { whole: true });
  assert.deepEqual(ended, [['its handle', 'SIGKILL'], [101, 'SIGKILL'], [102, 'SIGKILL']], 'never 103 or 104');
});

// A real .cmd started the way Claude Code starts the run file's server: the Node by its full path, no shell, the
// launcher and the words as plain arguments. The launcher is reached through a folder with a space in its name.
test('Windows: a real .cmd that calls node -e gets every word through the launcher exactly', { skip: process.platform !== 'win32' && 'needs cmd.exe' }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hoprig-cmdlaunch-'));
  try {
    const bin = path.join(dir, 'tool dir');
    fs.mkdirSync(bin);
    fs.writeFileSync(path.join(bin, 'print args.cmd'), `@"${process.execPath}" -e "process.stdout.write(JSON.stringify(process.argv.slice(1)))" %*\r\n`);
    const linked = path.join(dir, 'hoprig copy');
    fs.symlinkSync(path.dirname(path.dirname(LAUNCHER)), linked, 'junction');
    const words = [...hard, ...runs, ' two  spaces ', '', 'next'];
    const env = { ...process.env, HOPRIG_SEAL_REAL: 'cmd' }; // seal: the real cmd.exe reads the launcher's line of the .cmd twice; it runs the test's own .cmd and Node only
    const p = spawn(process.execPath, [path.join(linked, 'connectors', 'cmdlaunch.mjs'), path.join(bin, 'print args'), ...words], { stdio: ['pipe', 'pipe', 'pipe'], env, cwd: dir, shell: false });
    // Its input stays open until it ended: the .cmd ends by itself, and the end of a tree is not what this proves.
    const [out, err, r] = await Promise.all([read(p.stdout), read(p.stderr), ended(p)]);
    p.stdin.destroy();
    assert.equal(r.code, 0, String(err));
    assert.deepEqual(JSON.parse(String(out)), words);
  } finally {
    try {
      fs.unlinkSync(path.join(dir, 'hoprig copy')); // the junction alone, never what it points to
    } catch {
      /* not made */
    }
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// A real batch file written by hand that reads its own parameters: it ends with 3 unless "%~1" is --stdio, and hands
// "%~1" to "%~9" to node -e, which prints what it got. After -e, Node reads a word that starts with - as an option of
// its own ("bad option: --stdio", exit 9) until a --: the file puts one before the words.
test('Windows: a real batch file that reads "%~1" gets each word itself through the launcher', { skip: process.platform !== 'win32' && 'needs cmd.exe' }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hoprig-cmdlaunch-'));
  try {
    const params = Array.from({ length: 9 }, (_, i) => `"%~${i + 1}"`).join(' ');
    fs.writeFileSync(path.join(dir, 'start.cmd'), `@if /i not "%~1"=="--stdio" exit /b 3\r\n@"${process.execPath}" -e "process.stdout.write(JSON.stringify(process.argv.slice(1)))" -- ${params}\r\n`);
    const words = ['--stdio', 'C:\\data', 'two words', 'tail\\', 'x&y', 'a|b', '(p)', 'semi;comma,', ''];
    const env = { ...process.env, HOPRIG_SEAL_REAL: 'cmd' }; // seal: the real cmd.exe reads the launcher's line of the test's own batch file once; it runs that file and Node only
    const p = spawn(process.execPath, [LAUNCHER, 'start.cmd', ...words], { stdio: ['pipe', 'pipe', 'pipe'], env, cwd: dir, shell: false });
    const [out, err, r] = await Promise.all([read(p.stdout), read(p.stderr), ended(p)]);
    p.stdin.destroy();
    assert.notEqual(r.code, 3, '"%~1" was not --stdio');
    assert.equal(r.code, 0, String(err));
    assert.deepEqual(JSON.parse(String(out)), words);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
