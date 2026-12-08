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
//   - or, for a chat whose coding tool runs in a scope of its own (service/scopes.mjs), from the kernel's line itself:
//     its cgroup names the chat, also when the chat reached its own limit while the computer had memory to spare.
// Where a part cannot be read, only what is known is said: "a program was ended", without a name or a session.
// Linux only: macOS and Windows have no such killer to read (they page out and ask the person to quit programs).
//
// Once a minute the memory pressure (/proc/pressure/memory: the share of the last minute in which programs waited for
// memory) is kept in the state folder (PRESSURE_FILE, the last PRESSURE_KEEP samples), so that a slow hour can be
// explained afterwards; Health says it only when it was high (pressureHigh).
import fs from 'node:fs';
import path from 'node:path';
import { MEM_FREE_PCT } from '../operator/detect/machine.mjs';
import { stateDir } from '../paths.mjs';
import { replaceFile } from '../replacefile.mjs';

export const LOOK_MS = 10_000;
/** Below this much free memory (in %) the processes are read, so that a kill can be given to its session. */
export const READ_BELOW_PCT = 25;
/** How long an ended program is said, on its session and on Home. */
export const ENDED_SHOWN_MS = 3600_000;
export const PRESSURE_FILE = 'memory-pressure.jsonl';
export const PRESSURE_EVERY_MS = 60_000;
/** A week of samples, one a minute; the file is cut back to this when it holds a day more. */
export const PRESSURE_KEEP = 7 * 1440;
/** High: programs waited for memory at least this share (in %) of a minute. */
export const PRESSURE_HIGH = 10;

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
  const where = new Map(); // pid → { cgroup, own }: the "oom-kill:" line the kernel writes before "Killed process"
  for (const line of String(text || '').split('\n')) {
    const w = /oom-kill:constraint=(\w+),.*?(?:oom_memcg=([^,]*),)?task_memcg=([^,]*),task=.*?,pid=(\d+),/.exec(line);
    // own: the limit of the cgroup it ran in was reached (its own, or of a slice above it), not the computer's memory
    if (w) where.set(Number(w[4]), { cgroup: w[3], own: w[1] === 'CONSTRAINT_MEMCG' ? (w[2] === w[3] ? 'own' : 'above') : null });
    const m = /Killed process (\d+) \((.*?)\) total-vm:\d+kB, anon-rss:(\d+)kB, file-rss:(\d+)kB, shmem-rss:(\d+)kB/.exec(line);
    if (!m) continue;
    const t = /^(\d{9,}(?:\.\d+)?)\s/.exec(line);
    const k = { pid: Number(m[1]), name: m[2], size: (Number(m[3]) + Number(m[4]) + Number(m[5])) * 1024, at: t ? Math.floor(Number(t[1]) * 1000) : null };
    const at = where.get(k.pid);
    out.push(at ? { ...k, cgroup: at.cgroup, own: at.own } : k);
  }
  return out;
}

/** /proc/pressure/memory → { some, full } (the averages of the last minute, in %), or null. */
export function parsePressure(text) {
  const v = (k) => {
    const m = new RegExp(`^${k} avg10=[\\d.]+ avg60=([\\d.]+)`, 'm').exec(String(text || ''));
    return m ? Number(m[1]) : null;
  };
  const some = v('some');
  return some === null ? null : { some, full: v('full') ?? 0 };
}

/** The kept samples' text → the highest one of the last hour when it is high: { some, at }, else null. */
export function pressureHigh(text, now = Date.now()) {
  let top = null;
  for (const line of String(text || '').split('\n')) {
    let s;
    try {
      s = JSON.parse(line);
    } catch {
      continue;
    }
    if (!s || !Number.isFinite(s.at) || !Number.isFinite(s.some) || now - s.at > 3600_000 || s.at > now) continue;
    if (s.some >= PRESSURE_HIGH && (!top || s.some > top.some)) top = { some: s.some, at: s.at };
  }
  return top;
}

/** Add one sample to the kept file (mode 600); a file a day over PRESSURE_KEEP lines is cut back to the newest PRESSURE_KEEP. */
export function keepPressure(file, sample) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  fs.appendFileSync(file, `${JSON.stringify(sample)}\n`, { mode: 0o600 });
  // ~45 bytes a line: the size says when to count, so the file is read only about once a day.
  if (fs.statSync(file).size < (PRESSURE_KEEP + 1440) * 40) return;
  const lines = fs.readFileSync(file, 'utf8').split('\n').filter(Boolean);
  if (lines.length <= PRESSURE_KEEP + 1440) return;
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, `${lines.slice(-PRESSURE_KEEP).join('\n')}\n`, { mode: 0o600 });
  replaceFile(tmp, file);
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
 * `ownerOf(cgroup)` → the session whose scope a kernel line's cgroup is, or null. `run(cmd, args)` → { ok, stdout },
 * `readFile(path)` → text or null, `now()`, `pressureFile` (null: none kept): stand-ins in tests.
 * → { tick(), view(), notice(name), start(), close() }.
 */
export function memoryWatch({ platform = process.platform, readFile = readOrNull, run, now = Date.now, sessions = async () => [], ownerOf = () => null, pressureFile = path.join(stateDir(), PRESSURE_FILE) } = {}) {
  let seen = null; // the oom_kill count at the last look
  let lastLook = 0;
  let mem = null; // { available, total }
  let owners = new Map();
  let procs = [];
  let ended = []; // [{ name, size, at, session }]
  const told = new Set(); // "pid:at" of the kernel lines already counted
  let timer = null;
  let sampled = 0; // when the last pressure sample was kept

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
      if (lines.length) for (const k of lines.slice(-(count - seen))) ended.push({ name: k.name, size: k.size, at: k.at || t, session: ownerOf(k.cgroup) || owners.get(k.pid) || null, ...(k.own && ownerOf(k.cgroup) ? { limit: k.own === 'own' ? 'session' : 'all' } : {}) });
      else ended.push({ name: null, size: null, at: t, session: null });
    }
    if (count !== null) seen = count;
    lastLook = t;
    if (pressureFile && t - sampled >= PRESSURE_EVERY_MS) {
      sampled = t;
      const p = parsePressure(readFile('/proc/pressure/memory'));
      if (p) {
        try {
          keepPressure(pressureFile, { at: t, ...p });
        } catch {
          /* a state folder that cannot be written: no history, the watch goes on */
        }
      }
    }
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
    return e ? { name: e.name, size: e.size, at: e.at, ...(e.limit ? { limit: e.limit } : {}) } : null;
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
