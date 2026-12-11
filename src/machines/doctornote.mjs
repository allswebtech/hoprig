// What Home → Needs you says about this computer's health (src/operator/detect/machine.mjs): the fixes that wait for
// the owner's yes, what only he can do, the fixes Hoprig gave up making by itself (each with what it said when it
// failed: src/server/doctorroutes.mjs), an update that was undone, and the gateway's automatic update that went only
// after waiting a day for a quiet moment. The first three come from the last look of the doctor here (Health's, or the
// dashboard's own look every few hours: src/server/doctorroutes.mjs), kept in a small file of Hoprig's state folder;
// the last two from the updater's notes (src/automation/updater.mjs notesFile; before there are any, an undone update
// from the update's own job file). The Operator reads them once a minute and never looks itself.
import fs from 'node:fs';
import path from 'node:path';
import { stateDir } from '../paths.mjs';
import { writeAtomic } from '../automation/store.mjs';
import { PRODUCTS } from '../setup/fixes.mjs';

/** A look older than this says nothing any more: what it saw may have changed. */
export const NOTE_MAX_AGE_MS = 24 * 3600_000;
/**
 * An undone update is said for a week, or until an update of that item works (or it runs another version); so is the
 * gateway's update that went after its long wait, or until a later one goes at a real quiet moment.
 */
export const UNDONE_MAX_AGE_MS = 7 * 24 * 3600_000;
const LABELS_MAX = 10;
const FAILED_MAX = 5;
const TITLES = { ...PRODUCTS, cloudflared: 'The link helper', opencode: 'OpenCode', codex: 'Codex' };

export const noteFile = (state = stateDir()) => path.join(state, 'doctor-note.json');
const jobFile = (state) => path.join(state, 'automation', 'update-job.json');
// The updater's notes (src/automation/updater.mjs NOTES_NAME beside its job file).
const notesFile = (state) => path.join(state, 'automation', 'update-notes.json');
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

const word = (x) => (typeof x === 'string' && /^[\w.+-]{1,40}$/.test(x) ? x : null);
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const titleOf = (id) => TITLES[id] || String(id).slice(0, 40);
/** The newest entry of an id-keyed record whose `at` is within the week: [id, entry] | null. */
const newest = (rec, now) => Object.entries(isObj(rec) ? rec : {}).filter(([, e]) => isObj(e) && Number.isFinite(e.at) && now - e.at <= UNDONE_MAX_AGE_MS && e.at <= now + 60_000).sort((a, b) => b[1].at - a[1].at)[0] || null;

/**
 * The last update that was put back: { id, title, from, to, at } | null. From the updater's notes, which keep it until
 * an update of that item works; on a computer that has none yet, from the update's job (as an older Hoprig left it).
 */
function undoneUpdate(state, now) {
  const notes = readJson(notesFile(state));
  if (isObj(notes)) {
    const e = newest(notes.undone, now);
    return e ? { id: String(e[0]).slice(0, 40), title: titleOf(e[0]), from: word(e[1].from), to: word(e[1].version), at: e[1].at } : null;
  }
  const j = readJson(jobFile(state));
  if (!j || j.running || !j.results || typeof j.results !== 'object') return null;
  for (const id of Array.isArray(j.ids) ? j.ids : []) {
    const r = j.results[id];
    if (!r || r.rolledBack !== true || !Number.isFinite(r.at) || now - r.at > UNDONE_MAX_AGE_MS) continue;
    return { id: String(id).slice(0, 40), title: titleOf(id), from: word(r.from), to: word(r.to), at: r.at };
  }
  return null;
}

/**
 * The gateway's automatic update that went after waiting a day for a quiet moment (its own count of requests never
 * fell to rest): { id, title, hours, why, to, ok, at } | null. `why`: the reason it waited, as the gateway said it.
 */
function overdueUpdate(state, now) {
  const e = newest(readJson(notesFile(state))?.overdue, now);
  if (!e || !Number.isFinite(e[1].since)) return null;
  const why = typeof e[1].why === 'string' ? e[1].why.replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, 80) : null;
  return { id: String(e[0]).slice(0, 40), title: titleOf(e[0]), hours: Math.max(1, Math.floor((e[1].at - e[1].since) / 3600_000)), why, to: word(e[1].to), ok: e[1].ok === true, at: e[1].at };
}

/**
 * What Needs you may say now: { at, ask: [label], owner: [label], failed: [{ label, said }], undone, overdue } or null
 * when there is nothing to say. A look older than a day, or from a clock ahead of this one, counts as no look.
 */
export function readDoctorNote({ state = stateDir(), now = Date.now } = {}) {
  const t = now();
  const n = readJson(noteFile(state));
  const fresh = !!n && Number.isFinite(n.at) && t - n.at < NOTE_MAX_AGE_MS && n.at <= t + 60_000;
  const undone = undoneUpdate(state, t);
  const overdue = overdueUpdate(state, t);
  const ask = fresh ? strs(n.ask) : [];
  const owner = fresh ? strs(n.owner) : [];
  const failed = fresh ? cleanFailed(n.failed).map(({ label, said }) => ({ label, said })) : [];
  if (!ask.length && !owner.length && !failed.length && !undone && !overdue) return null;
  return { at: fresh ? n.at : null, ask, owner, failed, undone, overdue };
}
