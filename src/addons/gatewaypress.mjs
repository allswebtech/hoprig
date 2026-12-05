// A gateway's stop or start while it runs (localgateway.mjs stop() and start(), whoever asked: the command, a page, a
// session's PRERUN, the Operator), per add-on in <state>/addons/<id>.press.json: { kind: 'stop' | 'start', pid, at }.
// It is on disk only while it runs and is removed when it ends, so nothing of it stays in the folder. The dashboard and
// the command share it: a restart that nobody pressed (the Operator's gateway rule, Tia's act) waits while one runs
// (operator/mends.mjs gatewayWait), and a stop or start waits for one that runs in another process. The minute after
// one ended is known in memory by the process that did it; another process sees the owner's stop mark (stopmark.mjs)
// and the gateway's own answer instead. A start that found it running, or a stop that found it stopped, changed nothing.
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

/** { kind, running, recent } or null: `running` while one is under way (any process), `recent` within SETTLE_MS after one this process ended. */
export function pressState(id, now = Date.now()) {
  const p = readPress(id);
  if (p && (p.kind === 'stop' || p.kind === 'start') && Number.isFinite(p.at)) {
    if (now - p.at < STALE_MS && (p.pid === process.pid || alive(p.pid))) return { kind: p.kind, running: true, recent: false };
    if (p.pid !== process.pid) writeOf(id, 'press', null); // of a process that ended in the middle of it
  }
  const e = ended.get(id);
  if (e && now >= e.at && now - e.at < SETTLE_MS) return { kind: e.kind, running: false, recent: true };
  return null;
}

/** Wait while another process stops or starts this gateway (30 seconds at most). */
export async function waitOtherPress(id, { maxMs = 30_000, nap = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
  for (let t = 0; t < maxMs; t += 250) {
    const p = readPress(id);
    if (!p || p.pid === process.pid || !pressState(id)?.running) return;
    await nap(250);
  }
}

export const gaveUp = (id) => readOf(id, 'down');
export const noteGaveUp = (id, why, at = Date.now()) => writeOf(id, 'down', { at, why: String(why || '').slice(0, 300) });
export const clearGaveUp = (id) => {
  if (gaveUp(id)) writeOf(id, 'down', null);
};
