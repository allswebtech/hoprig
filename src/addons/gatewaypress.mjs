// A gateway's stop or start while it runs (localgateway.mjs stop() and start(), whoever asked: the command, a page, a
// session's PRERUN, the Operator), per add-on in <state>/addons/<id>.press.json: { kind: 'stop' | 'start', pid, at }.
// It is on disk only while it runs and is removed when it ends, so nothing of it stays in the folder. The dashboard and
// the command share it: a restart that nobody pressed (the Operator's gateway rule, Tia's act) waits while one runs
// (operator/mends.mjs gatewayWait), and a stop or start waits for one that runs in another process. The minute after
// one ended is known in memory by the process that did it; another process sees the owner's stop mark (stopmark.mjs)
// and the gateway's own answer instead. A start that found it running, or a stop that found it stopped, changed nothing.
//
// And the mark of an update (gatewayupdate.mjs updateGateway): <state>/addons/<id>.update.json { pid, at, port }, written
// before the update stops the gateway and removed after the new version's proof (or after the way back). Every stop
// and start of another process waits for it, up to HOLD_MS, instead of starting a copy of its own (the 10 Dec race: a
// session's start ran the old files while npm replaced them); so do the router's PRERUN and the gateway's forward for
// other computers (which holds a new request from the moment the mark is on). A file of its own, not a kind of the
// press record: an older Hoprig that reads the press record would take an unknown kind for one of a process that died
// and remove it. Stale after UPDATE_STALE_MS, or when the process that wrote it has ended.
//
// And the mark of a restart that gave up (operator/mends.mjs restartWhole): <state>/addons/<id>.down.json { at, why },
// until a start brings it up. The Operator shows it as a card with Start; no rule acts on it again by itself.
import fs from 'node:fs';
import path from 'node:path';
import { stateDir } from '../paths.mjs';
import { alive } from '../procid.mjs';
import { replaceFile } from '../replacefile.mjs';

/** How long after a stop or start a restart that nobody pressed leaves the gateway alone. */
export const SETTLE_MS = 60_000;
/** A record older than this that never ended is of a process that died in the middle of it. */
const STALE_MS = 120_000;

const fileOf = (id, ext) => path.join(stateDir(), 'addons', `${id}.${ext}.json`);
function readOf(id, ext) {
  try {
    const d = JSON.parse(fs.readFileSync(fileOf(id, ext), 'utf8'));
    return d && typeof d === 'object' && !Array.isArray(d) ? d : null;
  } catch {
    return null;
  }
}
function writeOf(id, ext, d) {
  try {
    const f = fileOf(id, ext);
    fs.mkdirSync(path.dirname(f), { recursive: true, mode: 0o700 });
    if (d === null) return fs.rmSync(f, { force: true });
    const tmp = `${f}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(d), { mode: 0o600 });
    replaceFile(tmp, f);
  } catch {
    /* never in the way of the stop or the start itself */
  }
}

// The last stop or start this process ended that changed something: { kind, at } per add-on.
const ended = new Map();

export const readPress = (id) => readOf(id, 'press');
/** Forget the record and what this process remembers of it (`prev`: a record to put back, else none). */
export const restorePress = (id, prev) => {
  ended.delete(id);
  writeOf(id, 'press', prev || null);
};
export function pressBegin(id, kind, now = Date.now()) {
  const d = { kind, pid: process.pid, at: now };
  writeOf(id, 'press', d);
  return d;
}
/** It ended: the record goes; `changed` (default): it stopped or started something, remembered for SETTLE_MS. */
export function pressEnd(id, d, now = Date.now(), { changed = true } = {}) {
  const cur = readPress(id);
  if (cur && cur.at === d.at && cur.pid === d.pid) writeOf(id, 'press', null);
  if (changed) ended.set(id, { kind: d.kind, at: now });
}

/** The stop or start under way (any process), or null; a record of a process that ended in the middle of it goes. */
function pressRunning(id, now = Date.now()) {
  const p = readPress(id);
  if (p && (p.kind === 'stop' || p.kind === 'start') && Number.isFinite(p.at)) {
    if (now - p.at < STALE_MS && (p.pid === process.pid || alive(p.pid))) return p;
    if (p.pid !== process.pid) writeOf(id, 'press', null);
  }
  return null;
}

/**
 * { kind, running, recent } or null: `running` while one is under way (any process; kind 'update' while an update holds
 * its mark), `recent` within SETTLE_MS after one this process ended.
 */
export function pressState(id, now = Date.now()) {
  if (updateMark(id, now)) return { kind: 'update', running: true, recent: false };
  const p = pressRunning(id, now);
  if (p) return { kind: p.kind, running: true, recent: false };
  const e = ended.get(id);
  if (e && now >= e.at && now - e.at < SETTLE_MS) return { kind: e.kind, running: false, recent: true };
  return null;
}

/** How long a start or stop of another process waits for an update to end. */
export const HOLD_MS = 120_000;
/** An update mark older than this is of an update that never ended. */
export const UPDATE_STALE_MS = 15 * 60_000;

/** The update mark of gateway `id` when an update of it runs now (any process), else null (a stale one is removed). */
export function updateMark(id, now = Date.now()) {
  const d = readOf(id, 'update');
  if (!d || !Number.isInteger(d.pid) || !Number.isFinite(d.at)) return null;
  if (now - d.at < UPDATE_STALE_MS && (d.pid === process.pid || alive(d.pid))) return d;
  if (d.pid !== process.pid) writeOf(id, 'update', null);
  return null;
}
/**
 * The update begins: the mark is written, with `holdMs`, how long the update may take from now (gatewaystage.mjs
 * holdMsFor: its new version may work on a large database for minutes). → the mark, for updateEnd; null when another
 * update holds one, or it could not be written.
 */
export function updateBegin(id, { port = null, holdMs = null, now = Date.now() } = {}) {
  if (updateMark(id, now)) return null;
  const d = { pid: process.pid, at: now, ...(Number.isInteger(port) ? { port } : {}), ...(Number.isInteger(holdMs) && holdMs > 0 ? { holdMs } : {}) };
  writeOf(id, 'update', d);
  const back = readOf(id, 'update');
  return back && back.pid === d.pid && back.at === d.at ? d : null;
}
/** The update ended: its mark goes (only its own). */
export function updateEnd(id, d) {
  const cur = readOf(id, 'update');
  if (cur && cur.at === d.at && cur.pid === d.pid) writeOf(id, 'update', null);
}
/** Is an update of `id` held by another process right now? */
export const updateHeld = (id, now = Date.now()) => {
  const m = updateMark(id, now);
  return Boolean(m && m.pid !== process.pid);
};

/**
 * How long a wait for the update `m` (its mark) lasts from `now`: until the end the update gave in its mark (its new
 * version's work on a large database), HOLD_MS at least, never past the mark's own life (UPDATE_STALE_MS).
 */
const holdOf = (m, now) => Math.min(Math.max(HOLD_MS, Number.isInteger(m?.holdMs) ? m.at + m.holdMs - now : 0), m ? m.at + UPDATE_STALE_MS - now : HOLD_MS);

/**
 * Wait while another process updates gateway `id` (`any`: this process too: the forward and the router hold a request
 * whoever updates), `maxMs` at most (default: as long as the update said it may take, holdOf). → { waited, still }:
 * `waited` when there was an update to wait for, `still` when it has not ended within that (the caller then starts
 * nothing).
 */
export async function waitUpdate(id, { maxMs = null, any = false, nap = (ms) => new Promise((r) => setTimeout(r, ms)), now = Date.now } = {}) {
  const mark = () => (any ? updateMark(id, now()) : (updateHeld(id, now()) ? updateMark(id, now()) : null));
  const on = () => Boolean(mark());
  const first = mark();
  if (!first) return { waited: false, still: false };
  const until = now() + (maxMs ?? holdOf(first, now()));
  while (now() < until) {
    await nap(250);
    if (!on()) return { waited: true, still: false };
  }
  return { waited: true, still: on() };
}

/** The gateway whose update mark names `port` (a mark of any process, this one too), or null: for the forward's hold. */
export function updatingPort(port) {
  let names = [];
  try {
    names = fs.readdirSync(path.join(stateDir(), 'addons')).filter((n) => n.endsWith('.update.json'));
  } catch {
    return null;
  }
  for (const n of names) {
    const id = n.slice(0, -'.update.json'.length);
    const m = updateMark(id);
    if (m && m.port === port) return id;
  }
  return null;
}

/**
 * The forward's hold: when an update of a gateway on `port` holds its mark, wait until it ends (HOLD_MS at most). → true
 * when it waited and the update ended (the request may go again), false when there was none or it did not end.
 */
export async function holdForUpdate(port, opts = {}) {
  const id = updatingPort(port);
  if (!id) return false;
  const w = await waitUpdate(id, { ...opts, any: true });
  return !w.still;
}

// The forward's exchanges with a gateway on this computer, per port: the requests of other computers that this process
// passes on (gateway/forward.mjs: the share, the hub's relay of its providers, any other way through the dashboard),
// how many are open now and when the last one ended. In memory: an update in this process waits for them before its
// stop (gatewaystage.mjs), and the quiet look counts them (gatewayupdate.mjs gatewayQuiet); one of another process
// cannot see them.
const flights = new Map(); // port → { n, endedAt }
/** An exchange with the gateway on `port` begins. → its end (called once; a second call does nothing). */
export function flightBegin(port) {
  const key = Number(port);
  let f = flights.get(key);
  if (!f) flights.set(key, (f = { n: 0, endedAt: null }));
  f.n++;
  let open = true;
  return () => {
    if (!open) return;
    open = false;
    f.n--;
    f.endedAt = Date.now();
  };
}
/** How many exchanges this process has open with the gateway on `port`. */
export const inFlight = (port) => flights.get(Number(port))?.n || 0;
/** → { inFlight, idleMs } of the gateway on `port`: idleMs since the last exchange ended, Infinity when none has run. */
export function flightState(port, now = Date.now()) {
  const f = flights.get(Number(port));
  return { inFlight: f ? f.n : 0, idleMs: f && f.endedAt !== null ? Math.max(0, now - f.endedAt) : Infinity };
}

/** Wait while another process stops or starts this gateway (30 seconds at most). */
export async function waitOtherPress(id, { maxMs = 30_000, nap = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
  for (let t = 0; t < maxMs; t += 250) {
    const p = pressRunning(id);
    if (!p || p.pid === process.pid) return;
    await nap(250);
  }
}

export const gaveUp = (id) => readOf(id, 'down');
export const noteGaveUp = (id, why, at = Date.now()) => writeOf(id, 'down', { at, why: String(why || '').slice(0, 300) });
export const clearGaveUp = (id) => {
  if (gaveUp(id)) writeOf(id, 'down', null);
};
