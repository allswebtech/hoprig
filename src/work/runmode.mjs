// What a task's run by itself may do without asking (its permission mode), as the computer that runs it keeps it.
//
// Never in the Work file: that file is shared (a collaborator's push, a merge from another computer), so a mode in it
// would let anyone who can write there choose what a run on this computer may do (repeat.mjs checkRunAt). The choice is
// this computer's own, in its state folder (`work-alone/modes.json`, mode 600), set only on the computer that runs the
// task (its `work.at.computer`), from the Work page, `hoprig tasks add|edit --mode` or Tia's card.
//
//   ask     the default: a step that needs an OK is refused (nobody is there to allow it), and the result says which
//   bypass  every step is allowed. Kept with the project and a digest of the brief the run sends (model.mjs briefOf)
//           and of its provider, model, effort and time limit: when any changes in a way this computer did not make (a
//           merge brings another note or model), the run asks again until the owner chooses bypass once more. An edit on
//           this computer (page, command, Tia's card) keeps it. A choice kept by an older Hoprig (its digest of the
//           project and brief only, no `v`) still fits while those two do, and its first run takes the settings it has.
//
// By series (repeat.mjs seriesOf): the next occurrence of a repeating task keeps the choice.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { stateDir } from '../paths.mjs';
import { replaceFile } from '../replacefile.mjs';
import { briefOf } from './model.mjs';
import { seriesOf } from './repeat.mjs';
import { writerId } from './runs.mjs';

export const RUN_MODES = Object.freeze(['ask', 'bypass']);
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const file = () => path.join(stateDir(), 'work-alone', 'modes.json');
const bad = (message) => Object.assign(new Error(message), { status: 400, details: { code: 'run-mode' } });
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const briefDigest = (raw) => sha(`${raw.project || ''}\0${briefOf(raw)}`);
/** The provider, model, effort and time limit of its run (repeat.mjs checkRunAt), each empty when not chosen. */
const settingsOf = (raw) => {
  const a = isObj(raw.work) && isObj(raw.work.at) ? raw.work.at : {};
  return [a.provider, a.model, a.effort, a.minutes].map((x) => (x === undefined || x === null ? '' : String(x))).join('\0');
};
const digest = (raw) => sha(`${raw.project || ''}\0${briefOf(raw)}\0${settingsOf(raw)}`);
/** The kept bypass `e` fits the item as it is now. */
const fits = (e, raw) => e.project === (raw.project || null) && e.brief === (e.v === 2 ? digest(raw) : briefDigest(raw));

function readModes() {
  try {
    const d = JSON.parse(fs.readFileSync(file(), 'utf8'));
    return isObj(d) ? d : {};
  } catch {
    return {};
  }
}
function writeModes(d) {
  fs.mkdirSync(path.dirname(file()), { recursive: true, mode: 0o700 });
  const tmp = `${file()}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(d, null, 2)}\n`, { mode: 0o600 });
  replaceFile(tmp, file());
}

/** A mode as the page, the command and Tia give it, checked: 'ask' | 'bypass' (undefined: not given). */
export function checkRunMode(v) {
  if (v === undefined) return undefined;
  if (!RUN_MODES.includes(v)) throw bad('what a run may do without asking is "ask" (a step that needs an OK is refused) or "bypass" (everything)');
  return v;
}

/** Whether the item runs by itself on this computer (its run time names this computer). */
export function runsHere(raw) {
  const me = writerId({ make: false });
  return !!(me && isObj(raw) && isObj(raw.work) && isObj(raw.work.at) && raw.work.at.computer === me);
}

/** Refuse a mode for an item that does not run here (checked before the Work file is written). */
export function modeFits(raw, mode) {
  if (mode === undefined || mode === 'ask') return;
  if (!runsHere(raw)) throw bad('bypass is kept on the computer that runs the task: give it a run time on this computer first, or choose it there');
}

/**
 * After an add or an edit on this computer: `mode` given → kept (bypass) or taken off (ask); left out → a kept bypass
 * follows the edit only when it was `fresh` before it (still bound to the brief he chose it for: the owner changed the
 * task here); a stale one (the task changed elsewhere since) goes, so an edit of the date never turns bypass back on
 * for a note he did not choose it for. An item that no longer runs here keeps nothing here.
 */
export function afterEdit(raw, mode, { fresh = false } = {}) {
  if (!isObj(raw)) return;
  const key = seriesOf(raw);
  const d = readModes();
  const had = Object.hasOwn(d, key);
  if (!runsHere(raw) || mode === 'ask' || (mode === undefined && had && !fresh)) {
    if (had) {
      delete d[key];
      writeModes(d);
    }
    return;
  }
  if (mode !== 'bypass' && !had) return;
  d[key] = { mode: 'bypass', project: raw.project || null, brief: digest(raw), v: 2 };
  writeModes(d);
}

/**
 * The mode of the item's run, as this computer keeps it: { mode: 'ask' | 'bypass', stale } (stale: bypass was chosen,
 * then the task changed elsewhere, so it asks until chosen again).
 */
export function runModeOf(raw) {
  if (!isObj(raw) || !runsHere(raw)) return { mode: 'ask', stale: false };
  const d = readModes();
  const e = d[seriesOf(raw)];
  if (!isObj(e) || e.mode !== 'bypass') return { mode: 'ask', stale: false };
  if (!fits(e, raw)) return { mode: 'ask', stale: true };
  if (e.v !== 2) {
    // Kept by an older Hoprig: from now on bound to the run's settings too.
    d[seriesOf(raw)] = { ...e, brief: digest(raw), v: 2 };
    writeModes(d);
  }
  return { mode: 'bypass', stale: false };
}

/** The permission mode a run of the item starts with (alone.mjs): bypass only as runModeOf says, else the one that asks. */
export const permissionOf = (raw) => (runModeOf(raw).mode === 'bypass' ? 'bypassPermissions' : 'manual');

/**
 * For views of many items at once (one read of the file): raw → {} when its run asks (the default, or an item that
 * does not run here), { runMode: 'bypass' }, or { runMode: 'ask', runModeStale: true } when bypass was chosen and the
 * task changed elsewhere since.
 */
export function modeViewer() {
  const me = writerId({ make: false });
  let modes = null;
  return (raw) => {
    if (!me || !isObj(raw) || !isObj(raw.work) || !isObj(raw.work.at) || raw.work.at.computer !== me) return {};
    modes ??= readModes();
    const e = modes[seriesOf(raw)];
    if (!isObj(e) || e.mode !== 'bypass') return {}; // asks: the default, said by nothing
    return fits(e, raw) ? { runMode: 'bypass' } : { runMode: 'ask', runModeStale: true };
  };
}
