// When the computer runs out of memory, Linux ends one program (the out-of-memory killer). The dashboard keeps running
// (service/oomscore.mjs); this says what happened, in plain words, where a person looks: the session the program
// belonged to, and Home. And while memory is short, Home names the largest program of the sessions. Nothing here stops
// anything.
//
// What it can know without special rights, read every LOOK_MS:
//   - that a program was ended: the count "oom_kill" in /proc/vmstat (the whole computer's, readable by anyone);
//   - which one, and how large it was: the kernel's own line ("Killed process 4321 (java) … anon-rss:…"), from the
//     kernel log (journalctl -k, else dmesg), read only when the count went up, and only where this user may read it;
//   - which session it was of: the processes (ps) read while memory is low (below READ_BELOW_PCT free, or the
//     dashboard's own unit near its memory limit), each given to the session it runs below. A program that has ended
//     cannot be asked any more, so it is the last reading before its end that says whose it was.
// Where a part cannot be read, only what is known is said: "a program was ended", without a name or a session.
// Linux only: macOS and Windows have no such killer to read (they page out and ask the person to quit programs).
import fs from 'node:fs';
import { MEM_FREE_PCT } from '../operator/detect/machine.mjs';

export const LOOK_MS = 10_000;
/** Below this much free memory (in %) the processes are read, so that a kill can be given to its session. */
export const READ_BELOW_PCT = 25;
/** How long an ended program is said, on its session and on Home. */
export const ENDED_SHOWN_MS = 3600_000;

const readOrNull = (f) => {
  try {
    return fs.readFileSync(f, 'utf8');
  } catch {
    return null;
  }
};

/**
 * The kernel's lines of a kill → [{ pid, name, size (bytes: anon + file + shmem resident), at (ms, from a leading
 * epoch-seconds stamp as journalctl -o short-unix prints it, else null) }].
 */
export function parseKills(text) {
  const out = [];
  for (const line of String(text || '').split('\n')) {
    const m = /Killed process (\d+) \((.*?)\) total-vm:\d+kB, anon-rss:(\d+)kB, file-rss:(\d+)kB, shmem-rss:(\d+)kB/.exec(line);
    if (!m) continue;
    const t = /^(\d{9,}(?:\.\d+)?)\s/.exec(line);
    out.push({ pid: Number(m[1]), name: m[2], size: (Number(m[3]) + Number(m[4]) + Number(m[5])) * 1024, at: t ? Math.floor(Number(t[1]) * 1000) : null });
  }
  return out;
}

/** `ps -eo pid=,ppid=,rss=,comm=` → [{ pid, ppid, rss (bytes), name }]. */
export function parseProcs(text) {
  const out = [];
  for (const line of String(text || '').split('\n')) {
    const m = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(.+?)\s*$/.exec(line);
    if (m) out.push({ pid: Number(m[1]), ppid: Number(m[2]), rss: Number(m[3]) * 1024, name: m[4] });
  }
  return out;
}

/** pid → the name of the session it runs below (`roots`: [{ name, pid }], a session's own process included). */
export function ownersOf(procs, roots) {
  const rootOf = new Map(roots.filter((r) => Number.isInteger(r.pid) && r.pid > 0).map((r) => [r.pid, r.name]));
  const parent = new Map(procs.map((p) => [p.pid, p.ppid]));
  const owners = new Map();
  for (const p of procs) {
    // Up from the program to the first session's process: the nearest one is its own (a session inside another's).
    let at = p.pid;
    for (let i = 0; i < 200 && at > 1; i++) {
      if (rootOf.has(at)) {
        owners.set(p.pid, rootOf.get(at));
        break;
      }
      at = parent.get(at) ?? 0;
    }
  }
  return owners;
}

/** The dashboard's own unit's memory use and limit (cgroup v2), or null: no limit, or not readable. */
function ownLimit(readFile) {
  const line = String(readFile('/proc/self/cgroup') || '').split('\n').find((l) => l.startsWith('0::'));
  if (!line) return null;
  const dir = `/sys/fs/cgroup${line.slice(3).trim()}`;
  const max = Number(String(readFile(`${dir}/memory.max`) || '').trim());
  const cur = Number(String(readFile(`${dir}/memory.current`) || '').trim());
  return Number.isFinite(max) && max > 0 && Number.isFinite(cur) ? { cur, max } : null;
}

/**
 * The watch. `sessions()` → [{ name, pid }]: the sessions' own processes (a terminal's shell, a chat's coding tool).
 * `run(cmd, args)` → { ok, stdout }, `readFile(path)` → text or null, `now()`: stand-ins in tests.
 * → { tick(), view(), notice(name), start(), close() }.
 */
export function memoryWatch({ platform = process.platform, readFile = readOrNull, run, now = Date.now, sessions = async () => [] } = {}) {
  let seen = null; // the oom_kill count at the last look
  let lastLook = 0;
  let mem = null; // { available, total }
  let owners = new Map();
  let procs = [];
  let ended = []; // [{ name, size, at, session }]
  const told = new Set(); // "pid:at" of the kernel lines already counted
  let timer = null;

  const run_ = run || (async (cmd, args) => (await import('./platform/common.mjs')).run(cmd, args, { timeout: 5000 }));

  async function kernelLines(since) {
    const j = await run_('journalctl', ['-k', '-q', '-o', 'short-unix', '--no-pager', '--since', `@${Math.floor(since / 1000)}`]).catch(() => null);
    if (j && j.ok) return j.stdout;
    const d = await run_('dmesg', []).catch(() => null);
    return d && d.ok ? d.stdout : '';
  }

  async function tick() {
    if (platform !== 'linux') return;
    const t = now();
    const info = String(readFile('/proc/meminfo') || '');
    const kb = (k) => {
      const m = new RegExp(`^${k}:\\s+(\\d+)`, 'm').exec(info);
      return m ? Number(m[1]) * 1024 : null;
    };
    mem = kb('MemTotal') && kb('MemAvailable') !== null ? { total: kb('MemTotal'), available: kb('MemAvailable') } : null;
    const m = /^oom_kill (\d+)$/m.exec(String(readFile('/proc/vmstat') || ''));
    const count = m ? Number(m[1]) : null;
    if (count !== null && seen !== null && count > seen) {
      const lines = parseKills(await kernelLines(Math.max(0, (lastLook || t) - 60_000))).filter((k) => !told.has(`${k.pid}:${k.at}`));
      for (const k of lines) told.add(`${k.pid}:${k.at}`);
      if (lines.length) for (const k of lines.slice(-(count - seen))) ended.push({ name: k.name, size: k.size, at: k.at || t, session: owners.get(k.pid) || null });
      else ended.push({ name: null, size: null, at: t, session: null });
    }
    if (count !== null) seen = count;
    lastLook = t;
    ended = ended.filter((e) => t - e.at < ENDED_SHOWN_MS).slice(-10);
    // The processes, only while memory is low: the last reading before a kill says whose the program was.
    const lim = ownLimit(readFile);
    const low = (mem && (mem.available / mem.total) * 100 < READ_BELOW_PCT) || (lim && lim.cur / lim.max > 0.75);
    if (low) {
      const r = await run_('ps', ['-eo', 'pid=,ppid=,rss=,comm=']).catch(() => null);
      procs = r && r.ok ? parseProcs(r.stdout) : [];
      owners = ownersOf(procs, await sessions().catch(() => []));
    } else {
      procs = [];
      owners = new Map();
    }
  }

  function view() {
    const t = now();
    const shown = ended.filter((e) => t - e.at < ENDED_SHOWN_MS);
    const short = !!mem && (mem.available / mem.total) * 100 < MEM_FREE_PCT;
    if (!short && !shown.length) return null;
    let largest = null;
    if (short) for (const p of procs) if (owners.has(p.pid) && (!largest || p.rss > largest.size)) largest = { name: p.name, size: p.rss, session: owners.get(p.pid) };
    return { short, available: mem ? mem.available : null, total: mem ? mem.total : null, largest, ended: shown };
  }

  /** The newest program of session `name` ended for lack of memory, while it is said: { name, size, at } or null. */
  function notice(name) {
    const t = now();
    const e = [...ended].reverse().find((x) => x.session === name && t - x.at < ENDED_SHOWN_MS);
    return e ? { name: e.name, size: e.size, at: e.at } : null;
  }

  return {
    tick,
    view,
    notice,
    start() {
      if (platform !== 'linux' || timer) return;
      tick().catch(() => {});
      timer = setInterval(() => tick().catch(() => {}), LOOK_MS);
      timer.unref();
    },
    close() {
      clearInterval(timer);
      timer = null;
    },
  };
}
