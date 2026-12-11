// How a connector that is a .cmd or .bat file (npx.cmd) starts on Windows. The run file (runfile.mjs serverOf) hands
// Claude Code an .exe, the Node Hoprig runs on, with this file and then the command and its arguments as plain
// words. Claude Code starts an .exe without cmd.exe, so each word arrives here exactly (libuv quotes it by the C
// runtime's rules and Node reads it back by the same rules). Here the command is found as Claude Code would find it,
// and a .cmd is started through cmd.exe with Hoprig's own escaping (winspawn.mjs windowsSpawnPlan), the one its own
// starts use: twice for a file that hands its arguments on with %* (npx.cmd), once for one that reads them itself
// (handsOnAll). How Claude Code's cross-spawn escapes for cmd.exe, which differs between its versions 7.0 and 7.1,
// plays no part then.
// A pipe and nothing more: the program's output and errors go to Claude Code directly (inherited), its input is handed
// on byte for byte, and its exit code is this one's. Nothing is ever written to the output from here. The program
// ends with this one: when the input closes (the first step of the end of a stdio server in the MCP standard) it has
// GRACE_MS to end by itself, then it and what it started are ended (cmdtree.mjs endTree); the same on a signal that can
// be caught. Ended outright on Windows, the system ends cmd.exe with it (Node puts each child it starts into a job that
// ends with it), and what cmd.exe started reads the end of its input. A run file of a chat names this file by
// the path of the Hoprig that wrote it, which an update keeps (the new version is renamed into the same folder), and
// Claude Code may start it again later from that file: its name and its words stay as they are.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import { endTree } from '../cmdtree.mjs';
import { resolveWindowsBin, windowsSpawnPlan } from '../winspawn.mjs';

/** How long the program has to end by itself after its input closed, before it is ended. */
export const GRACE_MS = 500;

// A percent sign of a batch file as cmd.exe expands it there: %% (a percent sign), %* (all the arguments), a parameter
// (%1, %~1, %~dp1, %~$PATH:1; %0 and %~dp0 are the file itself), a variable (%name%, %name:a=b%), or a lone one.
const PERCENT = /%(?:%|\*|~[a-z]*(?:\$[^:%\r\n]*:)?\d|\d|[^%\r\n]*%)?/gi;

/**
 * Whether batch file text hands its arguments to a program whole (%*) and reads none of them itself (%1 to %9 in any
 * form): what npm's npx.cmd and npm.cmd and the files npm makes for a package hold (only %~dp0 and %*). cmd.exe reads
 * the launcher's line, then the file's %* a second time, so their arguments are escaped twice. A batch file that reads
 * its own parameters gets them after the first reading only, so they are escaped once, as Claude Code's cross-spawn
 * does for a batch file outside node_modules\.bin: `"%~1"` is then the word itself.
 */
export function handsOnAll(text) {
  let all = false;
  for (const [m] of String(text).matchAll(PERCENT)) {
    if (m === '%*') all = true;
    else if (/[1-9]$/.test(m)) return false;
  }
  return all;
}

/**
 * Whether the .cmd or .bat `file` gets its arguments escaped twice (handsOnAll); one that cannot be read: twice, as
 * before. Any other file is never read (an .exe starts without cmd.exe).
 */
export function escapesTwice(file, read = (f) => fs.readFileSync(f, 'latin1')) {
  if (!/\.(cmd|bat)$/i.test(String(file))) return true;
  try {
    return handsOnAll(read(file));
  } catch {
    return true;
  }
}

/**
 * How to start the words [command, ...arguments]: { command, args, options } for child_process.spawn, or { error }.
 * Windows: the command is found in `cwd` (the chat's folder, where Claude Code starts this) and then on PATH with
 * PATHEXT, and a .cmd or .bat goes through cmd.exe, escaped for the way the file reads its arguments (escapesTwice);
 * an argument with a line break is refused there, since cmd.exe ends its command at one and no escape keeps it (an
 * .exe gets it as it is). Elsewhere the words start as they are. `read`: the file's text (a test hands in its own).
 */
export function launchPlan(words, { platform = process.platform, cwd = process.cwd(), env = process.env, exists = fs.existsSync, read } = {}) {
  const [command, ...args] = Array.isArray(words) ? words.map(String) : [];
  if (!command) return { error: 'no command was given' };
  if (platform !== 'win32') return { command, args, options: {} };
  const file = resolveWindowsBin(command, env, exists, cwd) || command;
  if (!/\.(cmd|bat)$/i.test(file)) return windowsSpawnPlan(file, args, env);
  if (args.some((a) => /[\r\n]/.test(a))) return { error: 'an argument holds a line break, which cmd.exe cannot pass on' };
  return windowsSpawnPlan(file, args, env, escapesTwice(file, read));
}

/**
 * The end of the program `child` and of what it started, made right after its start; `start` is the moment just
 * before that start (epoch ms). Through its own handle, and on Windows each process of its tree by parent and start
 * (cmdtree.mjs endTree), as a check's command is ended (src/ship/runcmd.mjs): Windows hands a pid on, and a process
 * keeps naming a parent that ended long ago, so one older than the program that names its pid is not of its tree and
 * is never ended. `end`: endTree, or what a test hands in for the system's answers. → () => Promise of { whole, why? }
 */
export function programEnd(child, start, { platform = process.platform, end = endTree } = {}) {
  let exitedAt = null;
  child.once('exit', () => (exitedAt = Date.now()));
  return () => end({ pid: child.pid, start, alive: () => child.exitCode === null && child.signalCode === null, killRoot: (s) => child.kill(s), endedAt: () => exitedAt }, 'SIGKILL', { platform }).whole;
}

/** Start `words` and be its pipe until it ends; the exit code is the program's. Said on stderr when it cannot start. */
export function runLauncher(words, platform = process.platform) {
  const plan = launchPlan(words, { platform });
  const fail = (why) => {
    process.stderr.write(`hoprig: the connector could not be started: ${why}\n`); // its words are never said: one can hold a key
    process.exitCode = 1;
  };
  if (plan.error) return fail(plan.error);
  // Linux and macOS: a process group of its own, which endTree ends whole. Windows has none: endTree reads the tree.
  const t0 = Date.now(); // what the program starts is younger than this
  const child = spawn(plan.command, plan.args, { ...plan.options, stdio: ['pipe', 'inherit', 'inherit'], windowsHide: true, detached: platform !== 'win32' });
  const alive = () => child.exitCode === null && child.signalCode === null;
  const endProgram = programEnd(child, t0, { platform });
  let ending = null;
  let timer = null;
  const end = () => {
    if (!ending && child.pid && alive()) ending = endProgram();
  };
  const closed = () => {
    if (timer || !child.pid) return;
    child.stdin.end();
    timer = setTimeout(end, GRACE_MS);
  };
  child.stdin.on('error', () => {}); // it ended before it read everything: the rest goes nowhere
  process.stdin.on('end', closed);
  process.stdin.on('error', closed);
  process.stdin.pipe(child.stdin); // no encoding is set: the same bytes, in the same order
  for (const s of platform === 'win32' ? ['SIGINT', 'SIGBREAK', 'SIGHUP'] : ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(s, end);
  child.on('error', (e) => {
    if (child.pid) return; // a kill of a program that had just ended
    process.stdin.unpipe(child.stdin);
    process.stdin.destroy();
    fail(e.code || 'it did not start');
  });
  child.on('exit', (code, signal) => {
    clearTimeout(timer);
    const done = () => process.exit(code ?? 128 + (os.constants.signals[signal] || 0));
    if (ending) ending.then(done, done); // what it started is ended first: an exit now would cut that short
    else done();
  });
  // Windows: what ending the tree loads later is loaded now, so an update of Hoprig in the meantime changes nothing here.
  if (platform === 'win32') Promise.all([import('../server/platform/win32.mjs'), import('../server/platform/common.mjs')]).catch(() => {});
  return child;
}

if (import.meta.main) runLauncher(process.argv.slice(2));
