// A watcher for a process of Hoprig that runs for hours (the dashboard, the router, a gateway's output filter, a
// session's launcher) and asks Node to exit. Node can hang inside process.exit() for ever (nodejs/node#67596, a
// duplicate of nodejs/node#64274): it joins V8's worker threads there while one of them waits for a garbage collection
// that only the main thread, now waiting for it, can run. No timer of the process fires then, so its own backstop
// cannot end it; only its service manager would, after its own long wait. The reports name Node 24 (24.21.0, 24.22.3)
// and Node 26 (26.4.0 to 26.13.1); the fix (nodejs/node#66171, merged on 20 Nov 2026) is in Node 27's second alpha
// (27.0.0-alpha.0.2.0) only: neither 24.23.0 nor 26.14.0 (30 Nov 2026) carries it.
//
// So, right before such a process exits, it starts this file as a small process of its own: the same Node, no shell,
// its arguments only numbers and the identity procid.mjs gives, detached, with a pipe from the exiting process as its
// input. When the exiting process ends, as it nearly always does at once, the system closes the pipe and the watcher
// ends with it. When the pipe is still open WAIT_MS later, the process is stuck: the watcher ends it (SIGTERM, then
// SIGKILL), but only when it is still the same process (its identity as procid.mjs reads it: the start in clock ticks
// on Linux, the system's start date on macOS and Windows), so a process number handed to another program is never
// hit; where the identity cannot be read it does nothing. On Windows it is ended by the held end call of winend.mjs.
// The watcher ends by itself, without process.exit(), writes nothing and leaves nothing behind. A command that ran a
// short while (every hook call, a status) starts none: it pays nothing.
import { execFile, spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { makeIdentity, sameProcess, startOf, system } from './procid.mjs';

export const WAIT_MS = 5000;
// A command that ran this long gets the watcher at its exit (bin/hoprig.mjs): a session's launcher, the long ones.
export const LONG_RUN_S = 60;
const WATCHER = fileURLToPath(import.meta.url);
const IDENTITY = /^(L:[0-9a-f-]*:\d+|T:\d+)$/;

/**
 * Whether process.exit() may hang on this Node: the lines 24 to 26, every release of which is without the fix so far
 * (24 is the lowest Hoprig runs on). Node 27 carries it. When a release of 24 or 26 carries it, its line is cut here.
 */
export function exitMayHang(version = process.versions.node) {
  const major = Number(String(version).replace(/^v/, '').split('.')[0]);
  return Number.isInteger(major) && major >= 24 && major <= 26;
}

/**
 * Start the watcher of this process's exit, where exitMayHang. → the watcher's pid, or null when none was started
 * (another Node, an identity that cannot be read, a start that failed). It must be the last thing before the exit.
 */
export function startExitWatch({ version = process.versions.node, waitMs = WAIT_MS, spawnImpl = spawn, self = () => system.self(), pid = process.pid } = {}) {
  if (!exitMayHang(version)) return null;
  const proc = self();
  if (!IDENTITY.test(proc || '')) return null;
  try {
    const child = spawnImpl(process.execPath, [WATCHER, String(pid), proc, String(waitMs)], { detached: true, stdio: ['pipe', 'ignore', 'ignore'], windowsHide: true });
    child.on?.('error', () => {});
    child.stdin?.on?.('error', () => {});
    child.stdin?.unref?.();
    child.unref?.();
    return child.pid ?? null;
  } catch {
    return null;
  }
}

/** process.exit(code), with the watcher started first. `exit` and the rest (startExitWatch's) only for tests. */
export function exitWatched(code, { exit = (c) => process.exit(c), ...opts } = {}) {
  startExitWatch(opts);
  exit(code);
}

/** A command's exit (bin/hoprig.mjs): watched only when it ran LONG_RUN_S or more. */
export function exitAfterRun(code, { uptime = process.uptime(), exit = (c) => process.exit(c), ...opts } = {}) {
  if (uptime >= LONG_RUN_S) startExitWatch(opts);
  exit(code);
}

const runPs = (cmd, args) => new Promise((resolve) => {
  execFile(cmd, args, { timeout: 30_000, windowsHide: true }, (err, stdout) => resolve({ ok: !err, out: String(stdout || '') }));
});

// After the polite signal: how long the watcher waits before it ends the process for good.
export const TERM_MS = 1000;

/** `input` ends (the process that holds its other end is gone): → a function `within(ms)` → a promise of whether it did. */
function endOf(input) {
  let done = false;
  const waiting = new Set();
  const finish = () => {
    done = true;
    for (const w of waiting) w();
    waiting.clear();
  };
  input.once('end', finish);
  input.once('close', finish);
  input.once('error', finish);
  input.resume();
  return (ms) => new Promise((resolve) => {
    if (done) return resolve(true);
    const w = () => {
      clearTimeout(t);
      resolve(true);
    };
    const t = setTimeout(() => {
      waiting.delete(w);
      resolve(false);
    }, ms);
    waiting.add(w);
  });
}

/**
 * The watcher's work: wait until `input` ends (the process is gone) or `waitMs` passed. Then, only while the process
 * `pid` is shown to be `proc`: SIGTERM, which ends a process stuck in its exit at once when it no longer listens for
 * it (a service manager counts that end as a clean one), and TERM_MS later SIGKILL. On Windows the held end call
 * (winend.mjs). → 'gone' (it ended by itself) | 'ended' (the watcher ended it) | 'other' (not shown to be that
 * process: left alone).
 */
export async function watch({ pid, proc, waitMs }, { input = process.stdin, ident = makeIdentity(), platform = process.platform, kill = (p, sig) => process.kill(p, sig), endWin = null, termMs = TERM_MS } = {}) {
  const within = endOf(input);
  if (await within(waitMs)) return 'gone';
  const same = () => {
    const now = ident.of([pid]).get(pid);
    return sameProcess(proc, now) === true ? now : null;
  };
  const now = same();
  if (!now) return 'other';
  if (platform === 'win32') {
    const end = endWin || (async (e) => (await import('./winend.mjs')).endHeld([e], runPs));
    const said = (await end({ pid, start: startOf(now), ppid: 0 })).get(pid);
    return said === 'ended' ? 'ended' : said === 'gone' ? 'gone' : 'other';
  }
  try {
    kill(pid, 'SIGTERM');
  } catch {
    return 'gone';
  }
  if (await within(termMs)) return 'ended';
  if (!same()) return 'other';
  try {
    kill(pid, 'SIGKILL');
    return 'ended';
  } catch {
    return 'gone';
  }
}

/** Run as a file: argv pid, identity, wait in ms. Anything else: nothing done. It ends without process.exit(). */
export async function main(argv, { input = process.stdin } = {}) {
  const [pid, proc, wait] = [Number(argv[0]), String(argv[1] || ''), Number(argv[2])];
  if (!Number.isInteger(pid) || pid <= 1 || pid === process.pid || !IDENTITY.test(proc) || !Number.isInteger(wait) || wait < 100 || wait > 60_000) {
    input.destroy();
    return 'refused';
  }
  try {
    return await watch({ pid, proc, waitMs: wait }, { input });
  } catch {
    return 'other';
  } finally {
    input.destroy();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main(process.argv.slice(2));
