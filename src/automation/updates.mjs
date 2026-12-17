// Updates: look for new versions of everything Settings → Version and updates lists (./updateitems.mjs) every 6 hours (at a
// quiet tick, when no session is working; one a whole 6 hours late goes while they work, so that a computer whose
// sessions always work still looks), and
//   auto (the default)    install them in the plan's order (./updater.mjs ORDER), each step only at its quiet moment
//                         (its item says when: ./updateitems.mjs) and never one that is not installed or not used
//                         here. Hoprig, the gateway and Claude Code are updated by itself only 24 hours after this
//                         computer first saw a version newer than the installed one (NEW_WAIT_MS), then to the newest
//                         one known; "Update now" does not wait for that
//   manual                tell the owner once per new version when "notify" is on; nothing is ever installed by
//                         itself. With notify off nothing looks in the background: the page looks when it is opened
// An update that has to wait is tried again 10 minutes later, and the wait is written to the log once per version; the
// other steps of the plan do not wait for it (./updater.mjs). The gateway's step that has waited a day goes when no
// session here works through it (./updater.mjs QUIET_WAIT_MAX_MS). Automatic leaves out exactly the version whose
// update was undone here (./updater.mjs undone), said once per version: a newer one goes by itself, and Update now
// installs that one too.
//
// config.json "updates": { mode: 'manual' | 'auto', notify: true | false, itemModes?: { <id>: 'manual' | 'auto' },
//   fixes?: false }. fixes: the doctor's *by itself* fixes after each of the dashboard's looks (src/server/doctorroutes.mjs);
//   on unless the owner turned them off (only then is the key there), whatever else "updates" says.
// With no "updates" at all the mode is 'auto': the owner never chose. A choice he made (or the old Claude-only setting
// read below) is kept as it is. `itemModes` lets one item go its own way. It exists for the Claude-only automation
// setting this replaced (automation.updates.claude: off | notify | auto), read once into it (migrateUpdates): an owner
// who let Claude Code update itself keeps exactly that (itemModes.claude 'auto'), and nothing else starts installing
// by itself without a new choice.
//
// Stored (automation store "updates"): { lastCheckAt, retryAt, told: { id: version }, waiting: { id: version },
//   held: { id: version }, leftOut: { id: version }, seen: { id: { version, at, from } } } (seen: when this computer
//   first saw a version newer than `from`, the one installed then, for the 24-hour wait; `version`: the newest one seen
//   since. waiting, held, leftOut: what the log said once). What outlives a run (undone, the gateway's wait) is the
//   updater's own (./updater.mjs notesFile).
import { SHIPPED } from '../addons/gateways.mjs';
import { TOOL_IDS } from '../codetools/index.mjs';
import { busy } from './cards.mjs';

export const CHECK_EVERY_MS = 6 * 3600_000;
export const RETRY_MS = 10 * 60_000;
/**
 * A start of the dashboard looks for nothing at once: its first look comes this long after it started. A start (also
 * the one an update makes) runs no program of the computer by itself in its first minutes, and the sessions a restart
 * reopens have settled by then.
 */
export const FIRST_LOOK_MS = 10 * 60_000;
export const UPDATE_MODES = ['manual', 'auto'];
/** A new version of these is installed by itself only when it has been out this long (Update now does not wait). */
export const NEW_WAIT_MS = 24 * 3600_000;
/** The gateway Hoprig sets up in its own folder (src/addons/gateways.mjs): its id is its update item's id. */
export const GATEWAY_ID = SHIPPED.find((g) => g.own).id;
export const WAITS_FOR_NEW = Object.freeze(['hoprig', GATEWAY_ID, 'claude']);
/** What Settings → Version and updates lists (./updateitems.mjs realItems): the coding tools are the offered ones. */
export const UPDATE_ITEMS = Object.freeze([GATEWAY_ID, 'hoprig', ...TOOL_IDS, 'cloudflared']);
const LEGACY = ['off', 'notify', 'auto'];

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

function cleanItemModes(v) {
  const out = {};
  if (isObj(v)) for (const id of UPDATE_ITEMS) if (UPDATE_MODES.includes(v[id])) out[id] = v[id];
  return out;
}

/** The settings with `itemModes` only when an item goes its own way, `fixes` only when off (the plain shape otherwise). */
const shaped = (mode, notify, itemModes, fixes = true) => ({ mode, notify, ...(Object.keys(itemModes).length ? { itemModes } : {}), ...(fixes === false ? { fixes: false } : {}) });

/** Do the doctor's *by itself* fixes run after the dashboard's looks? On unless the owner turned them off. */
export const fixesOn = (s) => !s || s.fixes !== false;

/** The update settings from config.json; until they exist, from the old Claude-only setting. Never throws. */
export function readUpdateSettings(cfg) {
  const u = cfg && cfg.updates;
  if (isObj(u) && UPDATE_MODES.includes(u.mode)) return shaped(u.mode, u.notify === true, cleanItemModes(u.itemModes), u.fixes !== false);
  // An "updates" without a mode Hoprig knows was still written by someone: not a computer whose owner never chose.
  if (isObj(u)) return shaped('manual', u.notify === true, cleanItemModes(u.itemModes), u.fixes !== false);
  const legacy = cfg && isObj(cfg.automation) && isObj(cfg.automation.updates);
  // Never chosen: Automatic. Its safety is in the plan (quiet moments, a proof and a way back for each step).
  if (!legacy) return shaped('auto', false, {});
  const old = cfg.automation.updates.claude;
  // Old "auto" meant Claude Code updates itself, nothing more: only that item does.
  return shaped('manual', old === 'notify', old === 'auto' ? { claude: 'auto' } : {});
}

/** How `id` is updated: its own mode when it has one, else the one for everything. */
export const modeOf = (s, id) => (s.itemModes && s.itemModes[id]) || s.mode;

/** Does anything look by itself in the background? Only to install (Automatic, for all or one item) or to tell. */
export const looksInBackground = (s) => s.mode === 'auto' || s.notify || Object.values(s.itemModes || {}).includes('auto');

/**
 * A change from the page: { mode?, notify?, itemModes?, fixes? } (itemModes: { <id>: 'manual' | 'auto' | null }, null:
 * the item follows the mode for everything again; fixes: true or false). Unknown keys and values are refused with a
 * plain sentence.
 */
export function cleanUpdateSettings(patch, current) {
  if (!isObj(patch)) throw new Error('send the update settings as an object');
  let { mode, notify } = current;
  let fixes = fixesOn(current);
  const itemModes = { ...(current.itemModes || {}) };
  for (const [k, v] of Object.entries(patch)) {
    if (k === 'mode') {
      if (!UPDATE_MODES.includes(v)) throw new Error('updates are "manual" or "auto"');
      mode = v;
    } else if (k === 'notify') {
      if (typeof v !== 'boolean') throw new Error('notify must be on or off (true or false)');
      notify = v;
    } else if (k === 'fixes') {
      if (typeof v !== 'boolean') throw new Error('send "fixes" as on or off (true or false)');
      fixes = v;
    } else if (k === 'itemModes') {
      if (!isObj(v)) throw new Error('itemModes is an object of item and mode');
      for (const [id, m] of Object.entries(v)) {
        if (!UPDATE_ITEMS.includes(id)) throw new Error(`"${String(id).slice(0, 40)}" is not updated here`);
        if (m === null) delete itemModes[id];
        else if (UPDATE_MODES.includes(m)) itemModes[id] = m;
        else throw new Error('an item\'s updates are "manual", "auto" or null');
      }
    } else throw new Error(`"${String(k).slice(0, 40)}" is not an update setting`);
  }
  return shaped(mode, notify, itemModes, fixes);
}

/** The old setting's value from the new settings, for pages and helpers that still ask for it. */
export const legacyValue = (s) => (modeOf(s, 'claude') === 'auto' ? 'auto' : s.notify ? 'notify' : 'off');

/**
 * The old setting's value sent by an older page (or Tia), as a change of the new settings (`current`), such that
 * legacyValue() then reads back what was sent. It was about Claude Code only:
 *   auto           Claude Code updates itself (its own mode)
 *   notify / off   telling on / off; Claude Code no longer goes its own way, unless everything is Automatic, where it
 *                  must be held back by its own 'manual' (the old setting never installed anything in these two)
 * Throws for anything else.
 */
export function fromLegacy(v, current = { mode: 'manual' }) {
  if (!LEGACY.includes(v)) throw new Error(`Claude Code updates must be one of: ${LEGACY.join(', ')}`);
  if (v === 'auto') return { itemModes: { claude: 'auto' } };
  return { notify: v === 'notify', itemModes: { claude: current.mode === 'auto' ? 'manual' : null } };
}

/**
 * Read the old Claude-only setting into the new one, once: writes config.json "updates" and drops
 * automation.updates. Returns true when it wrote something.
 */
export function migrateUpdates(cfg, saveConfig) {
  const a = cfg && isObj(cfg.automation) ? cfg.automation : null;
  if (!a || !('updates' in a)) return false;
  const { updates, ...rest } = a;
  const has = isObj(cfg.updates) && UPDATE_MODES.includes(cfg.updates.mode);
  saveConfig({ ...(has ? {} : { updates: readUpdateSettings(cfg) }), automation: rest });
  return true;
}

/** Is it time to look? `startedAt`: when this dashboard started. → { actions: [{ type: 'check' }] | [], data } */
export function decide({ cards = [], data, now, startedAt = -Infinity }) {
  const d = { lastCheckAt: 0, ...(data || {}) };
  const due = Math.max(d.retryAt && d.retryAt < d.lastCheckAt + CHECK_EVERY_MS ? d.retryAt : d.lastCheckAt + CHECK_EVERY_MS, startedAt + FIRST_LOOK_MS);
  if (now < due || (cards.some(busy) && now < due + CHECK_EVERY_MS)) return { actions: [], data: d };
  return { actions: [{ type: 'check' }], data: { ...d, lastCheckAt: now, retryAt: 0 } };
}

/**
 * What to do with what the look found. Pure. rows: the updater's rows (./updater.mjs). → { actions, data } with
 * actions { type: 'tell' | 'update' | 'hold', id, title, current, latest, until? }. A new Hoprig, gateway or Claude Code
 * version is held until a version newer than the installed one has been known here for NEW_WAIT_MS (data.seen: the
 * clock starts at the first one and does not start again when a still newer one comes), or the newest one has been
 * out that long by its source (`releasedAt`); then the newest one known is installed.
 */
export function afterCheck({ rows, settings, data, now = Date.now() }) {
  const d = { ...data, told: { ...((data && data.told) || {}) }, seen: { ...((data && data.seen) || {}) } };
  const actions = [];
  for (const r of rows) {
    if (!r.installed || !r.updateAvailable || !r.latest || r.used === false) continue;
    const a = { id: r.id, title: r.title, current: r.installed, latest: r.latest };
    const auto = modeOf(settings, r.id) === 'auto';
    if (auto && r.canUpdate && r.auto && !r.notInAll) {
      if (WAITS_FOR_NEW.includes(r.id)) {
        // The clock belongs to the installed version: only an install (or a first look) starts it again.
        const s = d.seen[r.id];
        const same = s && Number.isFinite(s.at) && (s.from ? s.from === r.installed : s.version === r.latest);
        d.seen[r.id] = same ? { ...s, version: r.latest, from: r.installed } : { version: r.latest, at: now, from: r.installed };
        const out = Number.isFinite(r.releasedAt) ? Math.min(r.releasedAt, d.seen[r.id].at) : d.seen[r.id].at;
        if (now - out < NEW_WAIT_MS) {
          actions.push({ type: 'hold', ...a, until: out + NEW_WAIT_MS });
          continue;
        }
      }
      actions.push({ type: 'update', ...a });
    }
    // Told once per version: with notify on, and also in Automatic for what Automatic does not install itself
    // (a git checkout of Hoprig, Claude Code that updates itself), so the owner learns of it.
    else if ((settings.notify || auto) && d.told[r.id] !== r.latest) {
      actions.push({ type: 'tell', ...a });
      d.told[r.id] = r.latest;
    }
  }
  return { actions, data: d };
}

/**
 * ctx: { updater, settings, data, save(data), record(entry), notify(ev), now() }. The updates found are one plan
 * (updater.auto([...]): in its order, each step at its quiet moment, a step that fails or waits does not hold the
 * others); the updater writes each step to the activity log and sends the one notice of the run.
 */
export async function apply(actions, ctx) {
  if (!actions.some((a) => a.type === 'check')) return;
  let view;
  try {
    view = await ctx.updater.view({ fresh: true });
  } catch (e) {
    ctx.record({ automation: 'updates', did: 'could not look for new versions', outcome: `failed: ${e.message}` });
    return;
  }
  const found = afterCheck({ rows: view.items, settings: ctx.settings, data: ctx.data, now: ctx.now() });
  const was = (k) => ({ ...((found.data && found.data[k]) || {}) });
  const data = { ...found.data, waiting: was('waiting'), held: was('held'), leftOut: was('leftOut') };
  if (!found.actions.length) ctx.record({ automation: 'updates', did: 'looked for new versions', outcome: 'nothing new' });
  const plan = [];
  for (const a of found.actions) {
    if (a.type === 'tell') {
      ctx.record({ automation: 'updates', did: `${a.title} ${a.latest} is available (you have ${a.current})`, outcome: 'told the owner' });
      ctx.notify({ title: `${a.title} ${a.latest} is available`, message: `You have ${a.current}. Settings → Version and updates installs it.`, session: '' });
    } else if (a.type === 'hold') {
      if (data.held[a.id] !== a.latest) ctx.record({ automation: 'updates', did: `${a.title} ${a.latest} waits until a new version has been known here for 24 hours`, outcome: `postponed until ${new Date(a.until).toISOString().slice(0, 16).replace('T', ' ')} UTC (Update now does not wait)` });
      data.held[a.id] = a.latest;
      // Look again when the wait is over, not only at the next 6-hourly look.
      data.retryAt = data.retryAt ? Math.min(data.retryAt, a.until) : a.until;
    } else plan.push(a);
  }
  if (plan.length) {
    // Kept first: Hoprig's step ends this dashboard with its restart, and what was seen must outlive it.
    ctx.save(data);
    // Look again right before: a session may have started meanwhile (the updater asks each step with fresh cards).
    const r = await ctx.updater.auto(plan.map((a) => a.id));
    for (const a of plan) {
      // No result: the step comes after Hoprig's, which restarts this dashboard; the next one runs it (updater resume).
      const res = r.results[a.id];
      if (res && res.waited) {
        if (data.waiting[a.id] !== a.latest) ctx.record({ automation: 'updates', did: `${a.title} ${a.latest} waits`, outcome: `postponed: ${res.waited}` });
        data.waiting[a.id] = a.latest;
        data.retryAt = ctx.now() + RETRY_MS;
        continue;
      }
      delete data.waiting[a.id];
      delete data.held[a.id];
      if (res && res.undone) {
        if (data.leftOut[a.id] !== res.to) ctx.record({ automation: 'updates', did: `${a.title} ${res.to} is left out: its update was undone here`, outcome: 'not tried again by itself; Update now tries it, a newer version goes by itself' });
        data.leftOut[a.id] = res.to;
      } else delete data.leftOut[a.id];
    }
  }
  ctx.save(data);
}
