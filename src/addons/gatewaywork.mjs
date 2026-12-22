// How the update's start of a new version of the shipped gateway waits for it (gatewaystage.mjs step 4, through the
// add-on's start in localgateway.mjs). A new version brings its database to its own schema before it opens its port:
// the shipped gateway (from its 1.2.0 on) writes a copy of the database into its data folder, then runs its
// migrations, and listens only after that (measured on a large database: 20 seconds on a fast server, more than 30 on
// a slower computer; its second start took 2 seconds). Such a start is waited for past the 30 seconds of every start
// while its process lives and shows
// life: CPU time of it and of its child processes (Linux, macOS), a new line in its log, or a change of its database files.
// The wait ends at once when the process has ended, after STILL_MS without any sign of life, and at an upper end sized
// by the database (workLimitMs). Every other start, and the start of the way back, keeps its 30 seconds.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

/** The wait of every start for its port (30 seconds), after which the update's start waits on only while it works. */
export const START_MS = 30_000;
/**
 * No sign of life for this long: the gateway stands still. A large database showed a sign at least every 3 seconds in
 * its files and used CPU without a pause; its log was silent for 13 seconds before its migrations.
 */
export const STILL_MS = 20_000;

/**
 * The upper end of the wait for a database of `bytes` (its file and the -wal): one minute and a quarter of a second
 * per MB, in whole minutes, two at least and ten at most (the update's mark is stale after 15). The measured starts
 * took 0.02 to 0.04 s per MB: this is about seven times the slowest of them.
 */
export const workLimitMs = (bytes) => 60_000 * Math.min(10, Math.max(2, Math.ceil((60 + Math.ceil((Number(bytes) || 0) / 1024 ** 2) / 4) / 60)));

/** macOS: every process as `pid ppid time`, one line each (null where ps does not answer within 2 seconds). */
const psList = () => {
  const r = spawnSync('ps', ['-A', '-o', 'pid=,ppid=,time='], { encoding: 'utf8', timeout: 2000, windowsHide: true });
  return r.status === 0 ? r.stdout : null;
};
/** [[dd-]hh:]mm:ss.cc in milliseconds, or null. */
const psTimeMs = (t) => {
  const m = /^(?:(\d+)-)?(?:(\d+):)?(\d+):(\d+(?:\.\d+)?)$/.exec(t || '');
  return m ? Math.round((((Number(m[1] || 0) * 24 + Number(m[2] || 0)) * 60 + Number(m[3])) * 60 + Number(m[4])) * 1000) : null;
};
/** The CPU time of `pid` and its descendants in a ps list (psList), in milliseconds; null when `pid` is not in it. */
export function cpuOfPs(pid, list) {
  const rows = new Map();
  const kids = new Map();
  for (const line of String(list || '').split('\n')) {
    const [p, pp, t] = line.trim().split(/\s+/);
    const ms = psTimeMs(t);
    if (!/^\d+$/.test(p || '') || !/^\d+$/.test(pp || '') || ms === null) continue;
    rows.set(Number(p), ms);
    if (!kids.has(Number(pp))) kids.set(Number(pp), []);
    kids.get(Number(pp)).push(Number(p));
  }
  if (!rows.has(pid)) return null;
  let ms = 0;
  const seen = new Set();
  const walk = (p) => {
    if (seen.has(p) || seen.size > 64) return;
    seen.add(p);
    ms += rows.get(p) || 0;
    for (const k of kids.get(p) || []) walk(k);
  };
  walk(pid);
  return ms;
}

/**
 * The CPU time in milliseconds of process `pid` and of its descendants (each one's own and that of its children that
 * ended), from /proc on Linux; a descendant is found through the children file of its parent's main thread. On macOS
 * from one ps list (each living one's own time). null where it cannot be read (Windows: starting PowerShell twice a
 * second is too slow, so its files and log are the signs there; or the process is gone).
 */
export function treeCpuMs(pid, { proc = '/proc', platform = process.platform, ps = psList } = {}) {
  if (!Number.isInteger(pid) || pid <= 0) return null;
  if (platform === 'darwin') return cpuOfPs(pid, ps());
  if (platform !== 'linux') return null;
  let ticks = 0;
  let found = false;
  const seen = new Set();
  const walk = (p) => {
    if (seen.has(p) || seen.size > 64) return;
    seen.add(p);
    let stat;
    try {
      stat = fs.readFileSync(`${proc}/${p}/stat`, 'utf8');
    } catch {
      return;
    }
    // After the name in parentheses: the state is field 3, utime, stime, cutime and cstime are fields 14 to 17.
    const f = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
    ticks += Number(f[11]) + Number(f[12]) + Number(f[13]) + Number(f[14]);
    found = true;
    let kids = '';
    try {
      kids = fs.readFileSync(`${proc}/${p}/task/${p}/children`, 'utf8');
    } catch {
      /* no children file on this kernel: the process alone */
    }
    for (const k of kids.split(/\s+/).filter(Boolean)) walk(Number(k));
  };
  walk(pid);
  return found ? ticks * 10 : null; // USER_HZ is 100 on Linux
}

/**
 * The files whose change shows the shipped gateway at work: its log, its database in data folder `data` with the
 * -wal, and the copies of the database it writes into db_backups there before it changes it. → one string of their
 * sizes and times (a missing file is "-").
 */
export function filesLook(data, log) {
  const db = path.join(data, 'storage.sqlite');
  let copies = [];
  try {
    copies = fs.readdirSync(path.join(data, 'db_backups')).map((n) => path.join(data, 'db_backups', n));
  } catch {
    /* none yet */
  }
  return [log, db, `${db}-wal`, ...copies].map((f) => {
    try {
      const s = fs.statSync(f);
      return `${s.size}:${s.mtimeMs}`;
    } catch {
      return '-';
    }
  }).join(' ');
}

/**
 * The watch of a start at work, asked at every look of its wait (twice a second): → the milliseconds since its last
 * sign of life. A sign: its files changed (`look()`), or its CPU time (`cpu(pid())`) grew by a tenth of the time since
 * the look before (an idle program that only keeps its timers uses far less).
 */
export function workWatch({ pid, look, cpu = (p) => treeCpuMs(p), now = Date.now }) {
  let t = now();
  let c = cpu(pid());
  let f = look();
  let last = t;
  return () => {
    const t2 = now();
    const c2 = cpu(pid());
    const f2 = look();
    if (f2 !== f || (c !== null && c2 !== null && c2 - c >= (t2 - t) / 10)) last = t2;
    [t, c, f] = [t2, c2, f2];
    return t2 - last;
  };
}

const mb = (n) => `${Math.ceil((Number(n) || 0) / 1024 ** 2)} MB`;
const span = (ms) => (ms % 60_000 ? `${Math.round(ms / 1000)} seconds` : `${ms / 60_000} minutes`);

/**
 * The update's wait for the start of a new version on its port. `work`: { version, dbBytes, dbShown?, onLine,
 * startMs?, stillMs?, limitMs? } (the last three: shorter for tests). As every start for START_MS; after that only while
 * the process lives (`ended()` false) and shows life (`watch()`: the ms since its last sign), up to the upper end, and
 * said once in the update's lines. A process that ended is given up at once, also within the first START_MS; one that
 * stands still at the end of START_MS is given up then, in the words of every start.
 * → { ok: true } | { ok: false, why: 'ended' | 'still' | 'limit', ms, words }.
 */
export async function waitForPort({ answers, work, ended, watch, title, nap = (ms) => new Promise((r) => setTimeout(r, ms)), now = Date.now }) {
  const t0 = now();
  const startMs = work.startMs ?? START_MS;
  const stillMs = work.stillMs ?? STILL_MS;
  const limitMs = work.limitMs ?? workLimitMs(work.dbBytes);
  let told = false;
  for (;;) {
    await nap(500);
    if (await answers()) return { ok: true };
    const ms = now() - t0;
    const quiet = watch();
    if (ended()) return { ok: false, why: 'ended', ms, words: `: its process ended after ${Math.round(ms / 1000)} seconds` };
    if (ms < startMs) continue;
    // Still at the end of the short wait: given up then, in the words of every start; later, with the reason.
    if (quiet >= stillMs) return { ok: false, why: 'still', ms, words: told ? ` within ${Math.round(ms / 1000)} seconds, and it showed no sign of work for ${Math.round(stillMs / 1000)} seconds (no CPU time, no new line in its log, no change of its database)` : ` within ${Math.round(startMs / 1000)} seconds` };
    if (ms >= limitMs) return { ok: false, why: 'limit', ms, words: ` within ${span(limitMs)}, the most the update waits for a database of ${mb(work.dbBytes)}, although it was still at work` };
    if (!told) {
      told = true;
      work.onLine?.(`${title} is bringing its database to ${work.version} (${mb(work.dbShown ?? work.dbBytes)}): this can take a few minutes. Hoprig waits while it works (${span(limitMs)} at most)…`);
    }
  }
}
