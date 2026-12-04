// The session list's date groups, its pins and its folds (sidebar.js draws them), kept apart so each can be tested with
// a fixed clock and no page. Pins and folds are kept in this browser, as the list's other choices: the dashboard keeps
// no per-owner store of the page's own choices on the server.
import { prefs } from '../lib.js';

// What a browser that refuses storage (a private window) could not keep, kept for the life of the page instead: else
// a heading or Pin there would do nothing. A browser whose storage works never fills it.
const mem = {};
function keep(key, v) {
  prefs.set(key, v);
  if (JSON.stringify(prefs.get(key, null)) === JSON.stringify(v)) delete mem[key];
  else mem[key] = v;
}
const read = (key, dflt) => (key in mem ? mem[key] : prefs.get(key, dflt));

/** The date groups, newest first: the session's last activity in this browser's own time zone. */
export const DATE_GROUPS = [['today', 'Today'], ['yesterday', 'Yesterday'], ['week', 'Last 7 days'], ['older', 'Older']];

/**
 * The date group of a time `t` (epoch ms) on the day of `now`: from the start of today, of yesterday, of the day six days
 * before today (the last seven days, today counted), else older. A time not known is older; one after `now` (another
 * computer's clock a little ahead) is today.
 */
export function dateGroupOf(t, now = Date.now()) {
  const d = new Date(now);
  const day = (back) => new Date(d.getFullYear(), d.getMonth(), d.getDate() - back).getTime();
  const at = Number(t) || 0;
  if (!at) return 'older';
  if (at >= day(0)) return 'today';
  if (at >= day(1)) return 'yesterday';
  if (at >= day(6)) return 'week';
  return 'older';
}

// ---------- pins ----------

const PINS = 'chat.side.pins';
/** A session's key among the pins: its computer and its name (an App session's name holds its id). */
export const pinKey = (s) => `${s.machine ?? '~'}|${s.name}`;
/** The pinned keys, in the order they were pinned. */
export const getPins = () => {
  const p = read(PINS, []);
  return Array.isArray(p) ? p.filter((x) => typeof x === 'string') : [];
};
/** Pin `s` (on: true) or unpin it; → the pins now. */
export function setPin(s, on) {
  const k = pinKey(s);
  const p = getPins().filter((x) => x !== k);
  if (on) p.push(k);
  keep(PINS, p);
  return p;
}
/**
 * The pins whose session is still there; a pin of a session that is gone is dropped (and forgotten). Only a computer
 * that answered can say a session is gone: the pins of one that cannot be reached now are kept for when it is back.
 * machines: the store's (store.all).
 */
export function livePins(machines) {
  const pins = getPins();
  const online = (machines || []).filter((m) => m && m.status === 'online');
  const here = new Set(online.map((m) => String(m.machine ?? '~')));
  const keys = new Set(online.flatMap((m) => (m.sessions || []).map((s) => pinKey({ ...s, machine: s.machine ?? m.machine ?? null }))));
  const kept = pins.filter((k) => keys.has(k) || !here.has(k.slice(0, k.indexOf('|'))));
  if (kept.length !== pins.length) keep(PINS, kept);
  return kept;
}

// ---------- folds ----------

const FOLDS = 'chat.side.folds';
/** A group's key among the folds: the grouping and the group (Pinned is the same group in every grouping). */
export const foldKey = (grouping, g) => (g.key === 'pinned' ? 'pinned' : `${grouping}:${g.key}`);
/** The groups that start closed: Older (the list's long tail). */
const startsClosed = (key) => key === 'date:older';
/** The folds chosen in this browser: { key: true (open) | false (closed) }. */
export const getFolds = () => {
  const f = read(FOLDS, {});
  return f && typeof f === 'object' && !Array.isArray(f) ? f : {};
};
/** Is the group of `key` open (folds: getFolds())? */
export const isOpen = (folds, key) => (Object.prototype.hasOwnProperty.call(folds, key) ? !!folds[key] : !startsClosed(key));
/** Open (true) or close the group of `key`; → the folds now. */
export function setFold(key, open) {
  const f = { ...getFolds(), [key]: !!open };
  keep(FOLDS, f);
  return f;
}
/** Every group back to how it starts (Reset to defaults). */
export const resetFolds = () => keep(FOLDS, {});
