// What Home → Needs you says about this computer's health (src/operator/detect/machine.mjs): the fixes that wait for
// the owner's yes, what only he can do, the fixes Hoprig gave up making by itself (each with what it said when it
// failed: src/server/doctorroutes.mjs), and an update that was undone. The first three come from the last look of the
// doctor here (Health's, or the dashboard's own look every few hours: src/server/doctorroutes.mjs), kept in a small
// file of Hoprig's state folder; the undone update from the update's own job file (src/automation/updater.mjs). The
// Operator reads them once a minute and never looks itself.
import fs from 'node:fs';
import path from 'node:path';
import { stateDir } from '../paths.mjs';
import { writeAtomic } from '../automation/store.mjs';
import { PRODUCTS } from '../setup/fixes.mjs';

/** A look older than this says nothing any more: what it saw may have changed. */
export const NOTE_MAX_AGE_MS = 24 * 3600_000;
/** An undone update is said for a week, or until the next update runs. */
export const UNDONE_MAX_AGE_MS = 7 * 24 * 3600_000;
const LABELS_MAX = 10;
const FAILED_MAX = 5;
const TITLES = { ...PRODUCTS, cloudflared: 'The link helper', opencode: 'OpenCode', codex: 'Codex' };

export const noteFile = (state = stateDir()) => path.join(state, 'doctor-note.json');
const jobFile = (state) => path.join(state, 'automation', 'update-job.json');
const strs = (a) => (Array.isArray(a) ? a.filter((x) => typeof x === 'string' && x).slice(0, LABELS_MAX).map((x) => x.slice(0, 120)) : []);
const readJson = (file) => {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
};

/** The given-up fixes as kept: [{ check, label, said }] of strings, cut to size. */
const cleanFailed = (a) => (Array.isArray(a) ? a : []).filter((x) => x && typeof x.check === 'string' && typeof x.label === 'string')
  .slice(0, FAILED_MAX).map((x) => ({ check: x.check.slice(0, 200), label: x.label.slice(0, 120), said: typeof x.said === 'string' ? x.said.slice(0, 200) : '' }));

/**
 * Keep what a look found (`plan` of src/machines/health.mjs doctorPlan, `checks` the lines it named): only the labels
 * of the asks-once and only-you fixes, never a detail or a fix line. A look without a plan (none of its checks carry
 * a repair) keeps nothing. `failed`: the *by itself* fixes the dashboard gave up ([{ check, label, said }]); without
 * it (Health's own look) the ones kept before stay, as long as their check still asks for that fix.
 */
export function writeDoctorNote({ plan, checks = [], failed, state = stateDir(), now = Date.now } = {}) {
  if (!plan) return false;
  const label = (id) => checks.find((c) => c.id === id)?.label || id;
  const kept = failed === undefined ? cleanFailed(readJson(noteFile(state))?.failed).filter((x) => plan.self.includes(x.check)) : cleanFailed(failed);
  writeAtomic(noteFile(state), { at: now(), ask: plan.ask.map(label).slice(0, LABELS_MAX), owner: plan.owner.map(label).slice(0, LABELS_MAX), failed: kept });
  return true;
}

/** Only the given-up fixes change (a start of the dashboard tries every fix again: none is kept then). */
export function writeFailedFixes(failed, { state = stateDir() } = {}) {
  const n = readJson(noteFile(state));
  if (!n || typeof n !== 'object') return false;
  writeAtomic(noteFile(state), { ...n, failed: cleanFailed(failed) });
  return true;
}

/** The last update that was put back, from the update's job: { id, title, from, to, at } | null. */
function undoneUpdate(state, now) {
  const j = readJson(jobFile(state));
  if (!j || j.running || !j.results || typeof j.results !== 'object') return null;
  for (const id of Array.isArray(j.ids) ? j.ids : []) {
    const r = j.results[id];
    if (!r || r.rolledBack !== true || !Number.isFinite(r.at) || now - r.at > UNDONE_MAX_AGE_MS) continue;
    const v = (x) => (typeof x === 'string' && /^[\w.+-]{1,40}$/.test(x) ? x : null);
    return { id: String(id).slice(0, 40), title: TITLES[id] || String(id).slice(0, 40), from: v(r.from), to: v(r.to), at: r.at };
  }
  return null;
}

/**
 * What Needs you may say now: { at, ask: [label], owner: [label], failed: [{ label, said }], undone } or null when
 * there is nothing to say. A look older than a day, or from a clock ahead of this one, counts as no look.
 */
export function readDoctorNote({ state = stateDir(), now = Date.now } = {}) {
  const t = now();
  const n = readJson(noteFile(state));
  const fresh = !!n && Number.isFinite(n.at) && t - n.at < NOTE_MAX_AGE_MS && n.at <= t + 60_000;
  const undone = undoneUpdate(state, t);
  const ask = fresh ? strs(n.ask) : [];
  const owner = fresh ? strs(n.owner) : [];
  const failed = fresh ? cleanFailed(n.failed).map(({ label, said }) => ({ label, said })) : [];
  if (!ask.length && !owner.length && !failed.length && !undone) return null;
  return { at: fresh ? n.at : null, ask, owner, failed, undone };
}
