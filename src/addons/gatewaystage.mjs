// The staged update of the shipped gateway's own copy and what it reads of a running gateway, in a module that
// imports nothing above the add-on itself (localgateway.mjs runs stagedUpdate; gatewayupdate.mjs holds the seams that
// the update plan, the doctor and Tia call). How the update goes is said at the head of gatewayupdate.mjs.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { stateDir, toolsDir } from '../paths.mjs';
import { capture, compareVersions } from '../setup/system.mjs';
import { patiently, replaceFile } from '../replacefile.mjs';
import { takeLock } from '../codetools/lock.mjs';
import { pruneFolders, readPointer, writePointer, pointerFile } from './owncopy.mjs';
import { workLimitMs } from './gatewaywork.mjs';
import { HOLD_MS, UPDATE_STALE_MS, inFlight, updateBegin, updateEnd, updateHeld } from './gatewaypress.mjs';

const GiB = 1024 ** 3;
const PROOF_MS = 60_000;
/** No request in flight for this long: the gateway's quiet moment (its ready route says it). */
export const QUIET_IDLE_MS = 20_000;
/**
 * How long the update waits before its stop for the requests of other computers that this process passes on to the
 * gateway (gateway/forward.mjs): a stream cut at the stop is lost to its session. Held requests wait as long as the
 * update's mark says it may take (holdMsFor): this, the stop, the start and the proof stay inside it.
 */
export const DRAIN_MS = 30_000;
/**
 * How long an update may take from its mark on, written into the mark (gatewaypress.mjs): the drain, the stop, the new
 * version's start sized by its database (`dbBytes`, workLimitMs) and the proof. Requests held meanwhile wait as long.
 */
export const holdMsFor = (dbBytes) => Math.min(UPDATE_STALE_MS - 60_000, Math.max(HOLD_MS, DRAIN_MS + 30_000 + workLimitMs(dbBytes) + PROOF_MS));
/** How long the way back waits, after the stop, for what still runs from the new version's folder to end by itself. */
const LEFT_MS = 10_000;

/** The database file in the shipped gateway's data folder. */
export const dbFile = (data) => path.join(data, 'storage.sqlite');
/** Where the snapshot of gateway `id` is kept (one at a time, replaced by the next update). */
export const snapshotFile = (id) => path.join(stateDir(), 'addons', `${id}-snapshot`, 'storage.sqlite');

/** Beside the snapshot once the update it was made for has passed its proof; its time is the proof's. */
const provenFile = (id) => path.join(path.dirname(snapshotFile(id)), 'proven');
/** The snapshot holds the gateway's keys: it goes this long after the update was proven. */
export const SNAPSHOT_KEEP_MS = 3 * 24 * 3600_000;

/**
 * Remove the snapshot of gateway `id` once its update has been proven for SNAPSHOT_KEEP_MS. A snapshot whose update was
 * not proven (it failed, its database could not be put back, or an older Hoprig made it) stays until the next update
 * replaces it. → true when it was removed.
 */
export function dropProvenSnapshot(id, { now = Date.now() } = {}) {
  let at;
  try {
    at = fs.statSync(provenFile(id)).mtimeMs;
  } catch {
    return false;
  }
  if (now - at < SNAPSHOT_KEEP_MS || updateHeld(id)) return false;
  fs.rmSync(path.dirname(snapshotFile(id)), { recursive: true, force: true });
  return true;
}

/** The bytes of the files under `dir` (links not followed); 0 when there is none. */
export function folderBytes(dir) {
  let n = 0;
  const walk = (d) => {
    let list = [];
    try {
      list = fs.readdirSync(d, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of list) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.isFile()) try { n += fs.statSync(p).size; } catch { /* gone meanwhile */ }
    }
  };
  walk(dir);
  return n;
}

/** The free bytes for this user on the disk of `dir` (its nearest folder that is there), or null when it cannot be told. */
export function freeBytes(dir) {
  for (let d = path.resolve(dir); ; d = path.dirname(d)) {
    try {
      const s = fs.statfsSync(d);
      return { free: Number(s.bavail) * Number(s.bsize), dev: fs.statSync(d).dev };
    } catch {
      if (path.dirname(d) === d) return null;
    }
  }
}

const mb = (n) => `${Math.ceil(n / 1024 ** 2)} MB`;

/**
 * Is there room for an update: a new copy as large as the one there is, plus 1 GiB, on the tools' disk; the database's
 * snapshot on the state folder's disk; and on the disk of the gateway's data folder the copy of the database the new
 * version makes there before it changes it (the shipped one from its 1.2.0 on: about the size of the database)? Each
 * counts on its own disk, together where disks are one; a disk that cannot be read counts with the tools' one. → null,
 * or the sentence that says what is missing. `free(dir)`: freeBytes, for tests.
 */
export function roomFor({ copyBytes, dbBytes, tools = toolsDir(), state = stateDir(), data = null, free = freeBytes }) {
  const t = free(tools);
  const s = free(state);
  if (!t || !s) return null; // not known: the install itself says a full disk (updateWhy)
  const d = (data && free(data)) || t;
  // Per disk: { free, bytes (with 1 GiB to spare on the tools' disk, 64 MiB on another), what, where }.
  const disks = new Map();
  const put = (disk, bytes, what, where) => {
    const e = disks.get(disk.dev) || { free: disk.free, bytes: disks.size ? 64 * 1024 ** 2 : GiB, what: [], where: [] };
    e.bytes += bytes;
    e.what.push(what);
    if (where && !e.where.includes(where)) e.where.push(where);
    disks.set(disk.dev, e);
  };
  put(t, copyBytes, 'the new copy', null);
  put(s, dbBytes, "Hoprig's snapshot of the database", "Hoprig's state folder");
  put(d, dbBytes, 'the copy of the database the new version makes before it changes it', "the gateway's data folder");
  const [first, ...more] = [...disks.values()];
  if (first.free < first.bytes) return `the disk has ${mb(first.free)} free and the update needs ${mb(first.bytes)} (${first.what.join(', ')} and 1 GB to spare)`;
  const short = more.find((e) => e.free < e.bytes);
  if (short) return `the disk of ${short.where.join(' and ')} has ${mb(short.free)} free and ${short.what.join(' and ')} ${short.what.length > 1 ? 'need' : 'needs'} ${mb(short.bytes - 64 * 1024 ** 2)}`;
  return null;
}

// The snapshot's program: Node's own SQLite, read-only on the gateway's database; VACUUM INTO writes a whole, consistent
// copy also while the gateway writes (what its -wal holds is in it).
const SNAP_JS = `const { DatabaseSync } = require('node:sqlite');
const [src, out] = process.argv.slice(1);
const db = new DatabaseSync(src, { readOnly: true });
db.exec("VACUUM INTO '" + out.replace(/'/g, "''") + "'");
db.close();`;

/** A snapshot of the database `db` into `out` (any old one there is replaced). → { ok, error }. */
export function snapshotDb(db, out, { timeoutMs = 10 * 60_000 } = {}) {
  fs.mkdirSync(path.dirname(out), { recursive: true, mode: 0o700 });
  fs.rmSync(out, { force: true });
  return new Promise((resolve) => {
    const child = spawn(process.execPath, ['--no-warnings', '-e', SNAP_JS, db, out], { stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true });
    let said = '';
    child.stderr.on('data', (d) => (said = (said + d).slice(-400)));
    const timer = setTimeout(() => child.kill('SIGKILL'), timeoutMs);
    child.on('error', (e) => {
      clearTimeout(timer);
      resolve({ ok: false, error: e.message });
    });
    child.on('exit', (code) => {
      clearTimeout(timer);
      if (code === 0 && fs.existsSync(out)) {
        fs.chmodSync(out, 0o600);
        resolve({ ok: true });
      } else resolve({ ok: false, error: said.trim().split('\n').pop() || `it ended with ${code}` });
    });
  });
}

/**
 * Put the snapshot back as the database (the gateway is stopped). The copy is made first, so a snapshot that cannot be
 * read changes nothing; then its -wal and -shm go (they belong to the newer version; on Windows tried again while
 * another program still holds one), then the copy takes the database's name.
 */
export function restoreDb(db, snap, { platform = process.platform } = {}) {
  const tmp = `${db}.hoprig-restore.tmp`;
  fs.copyFileSync(snap, tmp);
  try {
    for (const x of ['-wal', '-shm']) patiently(() => fs.rmSync(`${db}${x}`, { force: true }), platform);
  } catch (e) {
    fs.rmSync(tmp, { force: true });
    throw e;
  }
  replaceFile(tmp, db, { platform });
}

/**
 * What can be read about the process `pid` that listens on a gateway's port, without asking it anything: { pid, argv,
 * entry (the file Node runs, when its command line names one: a server that sets its own title names none), cwd (its
 * working folder: the shipped gateway works in its package's folder), mapped (the files under Hoprig's tools folder it
 * has open as code), deleted (it maps files whose names are gone, or its folder is gone), cgroup }. Linux: /proc;
 * macOS: ps and lsof; Windows: null (a running program's files cannot be replaced there).
 */
export async function runFacts(pid, { platform = process.platform, read = (f) => fs.readFileSync(f, 'utf8'), link = (f) => fs.readlinkSync(f), run = capture, tools = toolsDir() } = {}) {
  if (!Number.isInteger(pid) || pid <= 1 || platform === 'win32') return null;
  let argv = [];
  let deleted = false;
  let cgroup = null;
  let cwd = null;
  const mapped = new Set();
  const under = (f) => f === tools || f.startsWith(tools + path.sep);
  if (platform === 'linux') {
    try {
      argv = read(`/proc/${pid}/cmdline`).split('\0').filter(Boolean);
    } catch {
      return null;
    }
    try {
      cwd = link(`/proc/${pid}/cwd`);
      if (/ \(deleted\)$/.test(cwd)) {
        deleted = true;
        cwd = cwd.slice(0, -' (deleted)'.length);
      }
    } catch {
      /* not ours to read */
    }
    try {
      for (const l of read(`/proc/${pid}/maps`).split('\n')) {
        const m = / (\/\S.*?)( \(deleted\))?$/.exec(l);
        if (!m || !under(m[1])) continue;
        if (m[2]) deleted = true;
        else if (mapped.size < 64) mapped.add(m[1]);
      }
    } catch {
      /* not ours to read */
    }
    try {
      cgroup = (read(`/proc/${pid}/cgroup`).split('\n').find((l) => l.startsWith('0::')) || '').slice(3).trim() || null;
    } catch {
      /* none */
    }
  } else {
    const r = await run(['ps', '-o', 'command=', '-p', String(pid)], { timeout: 5000 }).catch(() => null);
    if (!r?.ok) return null;
    argv = String(r.stdout || '').trim().split(/\s+/);
    const l = await run(['lsof', '-a', '-p', String(pid), '-d', 'cwd,txt', '-Fn'], { timeout: 5000 }).catch(() => null);
    for (const n of String(l?.stdout || '').split('\n').filter((x) => x.startsWith('n')).map((x) => x.slice(1))) {
      if (!cwd) cwd = n;
      else if (under(n) && mapped.size < 64) mapped.add(n);
    }
  }
  const entry = argv.length > 1 && /\.[cm]?js$/.test(argv[1]) ? argv[1] : null;
  if (entry && !fs.existsSync(path.dirname(entry))) deleted = true;
  if (cwd && under(cwd) && !fs.existsSync(cwd)) deleted = true;
  return { pid, argv, entry, cwd, mapped: [...mapped], deleted, cgroup };
}

/**
 * The folder under Hoprig's tools folder that a process runs from, by what runFacts read: its entry file, else its
 * working folder, else the first file it maps from there; null when none is under the tools folder.
 */
export function runsFrom(f, tools = toolsDir()) {
  const under = (x) => typeof x === 'string' && (x === tools || x.startsWith(tools + path.sep));
  return [f?.entry, f?.cwd, ...(f?.mapped || [])].find(under) || null;
}

/** Does the process run only from files inside `dir` (its entry or working folder, and every file it maps from the tools folder)? */
export function runsInside(f, dir) {
  const from = runsFrom(f);
  if (!from) return null; // not known
  return [from, ...(f.mapped || [])].every((x) => x === dir || inside(x, dir));
}

/** Is `file` inside `dir`? */
const inside = (file, dir) => {
  const rel = path.relative(dir, file);
  return Boolean(rel) && !rel.startsWith('..') && !path.isAbsolute(rel);
};

/**
 * The processes of this user that run from `dir`: their program, the script it runs (its first word that is not an
 * option) or their working folder is inside it. Read without asking them anything: Linux from /proc, macOS from ps (the
 * command line only). → [pid], or null where it cannot be read (Windows).
 */
export async function runningFrom(dir, { platform = process.platform, proc = '/proc', run = capture, uid = process.getuid?.() } = {}) {
  const within = (x) => typeof x === 'string' && (x === dir || inside(x, dir));
  if (platform === 'linux') {
    let names = [];
    try {
      names = fs.readdirSync(proc).filter((n) => /^\d+$/.test(n) && Number(n) !== process.pid);
    } catch {
      return null;
    }
    const out = [];
    for (const n of names) {
      try {
        if (uid !== undefined && fs.statSync(`${proc}/${n}`).uid !== uid) continue;
        const [prog, ...rest] = fs.readFileSync(`${proc}/${n}/cmdline`, 'utf8').split('\0').filter(Boolean);
        let cwd = null;
        try {
          cwd = fs.readlinkSync(`${proc}/${n}/cwd`).replace(/ \(deleted\)$/, '');
        } catch {
          /* not readable */
        }
        if (within(prog) || within(rest.find((w) => !w.startsWith('-'))) || within(cwd)) out.push(Number(n));
      } catch {
        /* gone meanwhile */
      }
    }
    return out;
  }
  if (platform === 'darwin') {
    const r = await run(['ps', '-A', '-o', 'pid=,uid=,command='], { timeout: 5000 }).catch(() => null);
    if (!r?.ok) return null;
    const out = [];
    for (const l of String(r.stdout || '').split('\n')) {
      const m = /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(l);
      if (m && Number(m[1]) !== process.pid && (uid === undefined || Number(m[2]) === uid) && m[3].includes(dir + path.sep)) out.push(Number(m[1]));
    }
    return out;
  }
  return null;
}

/** Where a process runs, by its cgroup: 'own' (a gateway scope or service of its own), 'dashboard', 'chat', or 'other'. */
export function placeOf(cgroup) {
  const c = String(cgroup || '');
  if (/\/hoprig-gateway-[^/]+\.(scope|service)$/.test(c)) return 'own';
  if (/\/hoprig-chat-[^/]+\.scope$/.test(c)) return 'chat';
  if (/\/hoprig\.service$/.test(c)) return 'dashboard';
  return 'other';
}

/** The gateway's ready route: { status, body } or null when nothing answered (2 s). */
export async function readyOf(port, { fetchImpl = globalThis.fetch } = {}) {
  try {
    const res = await fetchImpl(`http://127.0.0.1:${port}/api/health/ready`, { signal: AbortSignal.timeout(2000), headers: { accept: 'application/json' } });
    let body = null;
    try {
      body = JSON.parse(await res.text());
    } catch {
      /* not JSON */
    }
    return { status: res.status, body };
  } catch {
    return null;
  }
}

/**
 * The staged update of the own copy, run by the add-on (localgateway.mjs update) with its own parts in `ctx`:
 *   { id, title, pin, own, copy(), runs(), stop(), start(), port(), listener(), service() → { plan, made },
 *     rewrite(plan), data(), missing(), healthy(), toolOptions() }.
 * `target`: the version (default the pin); `force`: install it again even when that version is there (a damaged copy).
 * `waits`: { startMs, stillMs, limitMs } of the new version's start (gatewaywork.mjs), shorter for tests.
 * `quiet`: async (o) → null to go on, or why not: asked once more after the install and before the snapshot (the
 * update plan's look at the cut; the install can take minutes), and with { last: true } right before the stop (only
 * the sessions here). Not quiet: the new folder goes, nothing was changed (`waited`).
 * → { ok, from, version, said | error, rolledBack, stopMs, nothing, busy?, waited? }.
 */
export async function stagedUpdate(ctx, opts = {}) {
  const { id, title } = ctx;
  const { target = ctx.pin, force = false, onLine = () => {} } = opts;
  const found = ctx.copy();
  const from = found?.version ?? null;
  // The version Hoprig was tested with is what Update brings by itself, never the newest. A copy at that version or
  // above is left alone, unless a part of its install is missing and it does not work: then it is installed again.
  const atTarget = from && (target === ctx.pin ? compareVersions(from, ctx.pin) >= 0 : from === target);
  if (!force && atTarget && !(ctx.missing() && !(await ctx.healthy()))) {
    onLine(target === ctx.pin ? `${title} ${from} is the version Hoprig was tested with (${ctx.pin}) or newer: it was left as it is.` : `${title} ${from} is installed already: it was left as it is.`);
    return { ok: true, nothing: true, from, version: from, said: target === ctx.pin ? `${title} ${from} is the version this Hoprig sets up${from === ctx.pin ? '' : ' or newer'}: there was nothing to update.` : `${title} ${from} is installed already: there was nothing to update.` };
  }
  // One update of a gateway at a time, also two in this process (the plan, Settings → Add-ons, Health, Tia, the
  // command): a second one would pick the same stage folder and write over the first one's database snapshot.
  const lock = path.join(toolsDir(), `.${id}-update.lock`);
  const release = await takeLock(lock, { staleMs: 30 * 60_000 });
  if (!release) return { ok: false, busy: true, from, error: `another update of ${title} is running right now. Wait a minute, then try again.` };
  // A lock untouched for 30 minutes counts as left by an update that died: kept fresh while this one runs (a wait for
  // the quiet moment can be longer).
  const beat = setInterval(() => {
    try {
      const t = new Date();
      fs.utimesSync(lock, t, t);
    } catch {
      /* gone: the next update takes it */
    }
  }, 60_000);
  beat.unref?.();
  try {
    return await stagedLocked(ctx, opts, { found, from });
  } finally {
    clearInterval(beat);
    release();
  }
}

async function stagedLocked(ctx, { target = ctx.pin, onLine = () => {}, room = roomFor, snapshot = snapshotDb, proofMs = PROOF_MS, quiet = null, drainMs = DRAIN_MS, waits = {} } = {}, { found, from }) {
  const { id, title, own } = ctx;
  if (updateHeld(id)) return { ok: false, busy: true, from, error: `another update of ${title} is running right now. Wait a minute, then try again.` };
  if (found?.kind === 'global') onLine(`There is no copy of ${title} in Hoprig's own folder yet: a copy of its own is put there and runs instead. The copy installed with npm is left as it was.`);

  // 1. Install beside the one that runs. An own folder with no version in it (the first install, or the folder of the
  // layout before version folders that was never filled) is filled in place: nothing runs from it.
  const curDir = own.dir();
  const inPlace = !own.version() && !fs.existsSync(path.join(curDir, 'node_modules'));
  const stage = inPlace ? { name: readPointer(id)?.current ?? null, dir: curDir, tool: own } : own.stage(target);
  const data = ctx.data();
  const db = dbFile(data);
  const dbBytes = fs.existsSync(db) ? fs.statSync(db).size : 0;
  const full = room({ copyBytes: inPlace ? 0 : folderBytes(curDir), dbBytes, data });
  if (full) return { ok: false, from, error: `${title} was not updated: ${full}. Free some space, then try again. Nothing was changed.` };
  const drop = () => fs.rmSync(stage.dir, { recursive: true, force: true });
  onLine(`Downloading and installing ${title} ${target}…`);
  const r = await stage.tool.install({ version: target, onLine, ...ctx.toolOptions() });
  if (!r.ok) {
    drop();
    return { ok: false, from, busy: r.busy || undefined, output: r.output || '', error: ctx.why(r, target) };
  }

  // 2. The plan's second look at the cut (the install can take minutes; Update now waits here), before the snapshot, so
  // the snapshot holds every write made while it waited.
  const why = quiet ? await quiet() : null;
  if (why) {
    drop();
    return { ok: false, from, waited: why, error: `${title} was not updated: ${why}. Nothing was changed.` };
  }

  // The snapshot of its database, while the old version runs on.
  let snap = null;
  if (dbBytes > 0) {
    onLine(`Keeping a copy of ${title}'s database for the way back…`);
    fs.rmSync(provenFile(id), { force: true }); // first: the new snapshot is not proven
    const s = await snapshot(db, snapshotFile(id));
    if (!s.ok) {
      drop();
      return { ok: false, from, error: `${title} was not updated: its database could not be copied for the way back (${s.error}). Nothing was changed.` };
    }
    snap = snapshotFile(id);
  }

  // 3. The mark, then the short stop and the switch.
  const mark = updateBegin(id, { port: ctx.port(), holdMs: holdMsFor(dbBytes) });
  if (!mark) {
    drop();
    return { ok: false, from, busy: updateHeld(id) || undefined, error: updateHeld(id) ? `another update of ${title} is running right now. Wait a minute, then try again.` : `${title} was not updated: Hoprig could not write its update mark into its state folder. Nothing was changed.` };
  }
  const before = readPointer(id);
  const switchTo = (p) => {
    if (inPlace) return;
    if (p === null) fs.rmSync(pointerFile(id), { force: true });
    else writePointer(id, p);
  };
  try {
    const now = await ctx.runs();
    const was = now.mine;
    const readyBefore = was ? (await readyOf(ctx.port()))?.status === 200 : false;
    // The requests of other computers this process passes on to it end first (DRAIN_MS at most); the forward holds new
    // ones from the mark on. Neither an older gateway (no count of its own) nor another process tells Hoprig more.
    const open = was ? inFlight(ctx.port()) : 0;
    if (open) {
      onLine(`Waiting for ${open === 1 ? 'the request' : `${open} requests`} of other computers that ${title} is answering (${Math.round(drainMs / 1000)} s at most)…`);
      for (const until = Date.now() + drainMs; inFlight(ctx.port()) > 0 && Date.now() < until; ) await new Promise((res) => setTimeout(res, 250));
    }
    // The plan's last look, right before the stop: a turn of a session here that began after the second look (while the
    // database was copied, or while the requests of other computers ended) would be cut by it. Only the sessions here
    // count now (quiet({ last: true })): the mark holds the new requests of other computers. One works: nothing was
    // changed, the step waits.
    const late = was && quiet ? await quiet({ last: true }) : null;
    if (late) {
      drop();
      return { ok: false, from, waited: late, error: `${title} was not updated: ${late}. Nothing was changed.` };
    }
    const t0 = Date.now();
    if (was) {
      onLine(`Stopping ${title}…`);
      const s = await ctx.stop();
      if (!s.ok) {
        drop();
        return { ok: false, from, error: `${title} was not updated: it could not be stopped (${s.error || 'no reason given'}). Nothing was changed.` };
      }
    }
    switchTo(inPlace ? null : { current: stage.name, previous: before?.current ?? null, retired: before?.retired || {} });
    const svc = await ctx.service();
    if (svc.made) await ctx.rewrite();
    let proof = { ok: own.version() === r.version, why: `the copy in its folder is not ${r.version}` };
    if (was) {
      onLine(`Starting ${title} ${r.version}…`);
      // A new version brings its database to its own schema before it listens: its start is waited for while it works
      // on it, up to an upper end sized by the database (gatewaywork.mjs). `waits`: shorter limits, for tests.
      const bytes = (f) => (fs.existsSync(f) ? fs.statSync(f).size : 0);
      const st = await ctx.start({ version: r.version, dbBytes: bytes(db) + bytes(`${db}-wal`), dbShown: bytes(db), onLine, ...waits });
      proof = st.ok ? await prove(ctx, { dir: stage.dir, version: r.version, readyBefore, ms: proofMs }) : { ok: false, why: st.error || 'it did not start' };
    }
    const stopMs = was ? Date.now() - t0 : 0;
    if (proof.ok) {
      // Proven only when the new version ran and passed: one that was not running proves nothing yet.
      if (was && snap) {
        try {
          fs.writeFileSync(provenFile(id), '', { mode: 0o600 });
        } catch {
          /* the snapshot stays until the next update */
        }
      }
      try {
        pruneFolders(id, { inUse: (dir) => dir === stage.dir });
      } catch {
        /* old folders stay for the next update */
      }
      onLine(was ? `${title} ${r.version} runs from its new folder (stopped for ${Math.round(stopMs / 100) / 10} s).` : `${title} ${r.version} is installed.`);
      return { ok: true, from, version: r.version, stopMs, said: was ? `${title} ${r.version} runs.` : `${title} ${r.version} is installed. It is not running: Start runs it.` };
    }

    // 5. The way back. The new version must be stopped first: one that still runs would write into a database
    // replaced under it. Then the database, and only once it is back, the pointer.
    // The stop also ends a start that never listened (localgateway.mjs endNotListening) and returns once what it
    // signalled has ended. What still runs from the new folder after it (a process that left the group Hoprig started,
    // one its service ran) is not Hoprig's to end: it is given LEFT_MS to end by itself, else nothing is put back.
    onLine(`${title} ${r.version} did not pass its check (${proof.why}): putting ${from || 'the copy before'} back…`);
    if (was) {
      const notBack = (why) => ({ ok: false, from, version: r.version, rolledBack: false, error: `${title} ${r.version} did not pass its check (${proof.why}) and ${why}, so ${from || 'the copy before'} was not put back: ${r.version} and its database are left as they are.` });
      const s = await ctx.stop();
      if (!s.ok) return notBack(`could not be stopped (${s.error || 'no reason given'})`);
      let left = (await runningFrom(stage.dir)) || [];
      for (const until = Date.now() + LEFT_MS; left.length && Date.now() < until; ) {
        await new Promise((res) => setTimeout(res, 250));
        left = (await runningFrom(stage.dir)) || [];
      }
      if (left.length) return notBack(`${left.length === 1 ? `its process ${left[0]} still runs` : `its processes ${left.join(', ')} still run`} from ${stage.dir}`);
    }
    if (snap) {
      try {
        restoreDb(db, snap);
      } catch (e) {
        // The pointer still names the new version, which reads its own migrated database: it runs again.
        const st = was ? await ctx.start() : { ok: true };
        const state = !was ? 'It is not running.' : st.ok ? `${r.version} was started again on its own database.` : `${r.version} did not start again either (${st.error || 'no reason given'}).`;
        return { ok: false, from, version: r.version, rolledBack: false, error: `${title} ${r.version} did not pass its check (${proof.why}), and its database could not be put back (${e.code || e.message}): the copy is kept in ${snap}. ${state}` };
      }
    }
    switchTo(before);
    if (inPlace) drop();
    if (svc.made) await ctx.rewrite();
    if (!inPlace) drop();
    let back = { ok: true };
    if (was) {
      const st = await ctx.start();
      // A first own copy that was undone: the copy before was the global one, which has no folder or version of Hoprig's.
      back = st.ok ? await prove(ctx, { dir: inPlace ? null : own.dir(), version: inPlace ? null : from, readyBefore, ms: proofMs }) : { ok: false, why: st.error || 'it did not start' };
    }
    const tail = !was ? `${from || 'The copy before'} is in place again.` : back.ok ? `${from} and its database are back and ready.` : `${from} and its database are back, but it did not pass its check either (${back.why}).`;
    return { ok: false, from, version: from, rolledBack: true, error: `${title} ${r.version} did not pass its check: ${proof.why}. ${tail}` };
  } finally {
    updateEnd(id, mark);
  }
}

/** The proof of a start: it listens, is ready when it was before, runs from `dir`, in a place of its own, at `version`. */
async function prove(ctx, { dir, version, readyBefore, ms }) {
  const until = Date.now() + ms;
  const nap = () => new Promise((r) => setTimeout(r, 500));
  let pid = null;
  while (Date.now() < until && !(pid = await ctx.listener())) await nap();
  if (!pid && !(await ctx.runs()).up) return { ok: false, why: `it does not listen on port ${ctx.port()}` };
  if (readyBefore) {
    let ok = false;
    let last = null;
    while (Date.now() < until && !(ok = (last = await readyOf(ctx.port()))?.status === 200)) await nap();
    if (!ok) return { ok: false, why: `it was ready before and is not now${last?.body?.reason ? ` (its ready route says ${last.body.reason})` : ''}` };
  }
  const f = pid ? await runFacts(pid) : null;
  if (f) {
    if (dir && runsInside(f, dir) === false) return { ok: false, why: `it runs from ${runsFrom(f)}, not from its new folder ${dir}` };
    if (f.deleted) return { ok: false, why: 'it runs from files that were replaced' };
    const place = placeOf(f.cgroup);
    if (place === 'dashboard' || place === 'chat') return { ok: false, why: `it runs inside the ${place === 'chat' ? "chat's scope" : "dashboard's service"}, not in a scope or service of its own` };
  }
  const v = ctx.own.version();
  if (version && v !== version) return { ok: false, why: `its folder holds ${v || 'no version'}, not ${version}` };
  return { ok: true };
}

const UNIT_RE = /^[A-Za-z0-9][A-Za-z0-9@._-]{0,80}\.service$/;

/**
 * The units or agents of this user, other than Hoprig's own, that start gateway `id`'s program at login or boot (a unit
 * made by hand before Hoprig managed the gateway): [{ unit, file, enabled }]. Read from the files only. Linux: systemd user units; macOS:
 * LaunchAgents; elsewhere none.
 */
export function otherStarters(id, { platform = process.platform, env = process.env, home = os.homedir(), own = [] } = {}) {
  const out = [];
  const mentions = (text) => new RegExp(`(^|[\\s/"'=])${id}(\\.mjs|\\.js)?([\\s"']|$)|/${id}/bin/`, 'm').test(text);
  if (platform === 'linux') {
    const dir = path.join(env.XDG_CONFIG_HOME || path.join(home, '.config'), 'systemd', 'user');
    let names = [];
    try {
      names = fs.readdirSync(dir).filter((n) => UNIT_RE.test(n) && !own.includes(n) && !n.startsWith('hoprig'));
    } catch {
      return out;
    }
    for (const n of names) {
      let text = '';
      try {
        text = fs.readFileSync(path.join(dir, n), 'utf8');
      } catch {
        continue;
      }
      const exec = text.split('\n').filter((l) => /^\s*ExecStart\s*=/.test(l)).join('\n');
      if (!mentions(exec)) continue;
      const enabled = ['default.target.wants', 'multi-user.target.wants', 'graphical-session.target.wants'].some((w) => fs.existsSync(path.join(dir, w, n)));
      out.push({ unit: n, file: path.join(dir, n), enabled });
    }
  } else if (platform === 'darwin') {
    const dir = path.join(home, 'Library', 'LaunchAgents');
    let names = [];
    try {
      names = fs.readdirSync(dir).filter((n) => n.endsWith('.plist') && !n.startsWith('local.hoprig.'));
    } catch {
      return out;
    }
    for (const n of names) {
      let text = '';
      try {
        text = fs.readFileSync(path.join(dir, n), 'utf8');
      } catch {
        continue;
      }
      if (!/<key>ProgramArguments<\/key>/.test(text) || !mentions(text.replace(/<\/?string>/g, ' '))) continue;
      out.push({ unit: n.slice(0, -'.plist'.length), file: path.join(dir, n), enabled: /<key>RunAtLoad<\/key>\s*<true\/>/.test(text) });
    }
  }
  return out;
}

