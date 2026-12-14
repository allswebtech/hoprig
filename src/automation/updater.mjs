// The one place an update runs. Settings → Version and updates ("Check now", "Update now", "Update all"), the command line
// (`hoprig update`, through the running dashboard when there is one: src/setup/selfupdate.mjs), Tia and the automatic
// rule (./updates.mjs) all go through it: one update at a time, one output log, and every result in the activity log.
//
// The plan (start('all'), auto([...])): only items that are used here and have a newer target, in ORDER: the gateway
// first (to the pin of the Hoprig that runs after the update), then Hoprig, then the link helper, then Claude Code
// (only when Hoprig is its updater), then OpenCode and Codex. Each step waits for its quiet moment (its item's
// quiet()), proves itself in its own update(), and has a way back there. No step depends on another one's outcome, so
// a step that fails, waits or may not go is said and the plan goes on with the next: a Hoprig whose gateway stayed
// older runs with it (as when the pins could not be read) and brings it to its pin at its own next look; the link helper
// goes to the pin of the Hoprig that runs it; Claude Code, OpenCode and Codex need neither. The order stays because
// it saves a second restart of the gateway. Only a stop asked for (cancel, Ctrl+C) ends the plan. Hoprig's
// step ends with the restart of the dashboard: the job is kept in `jobFile`, and the dashboard that starts after it
// reads it again (resume()), says whether the new version came up, and goes on with the rest.
//
// What outlives a run (`notesFile`, beside the job; the command and the dashboard share it; src/machines/doctornote.mjs
// reads it for Home → Needs you): { undone, waiting, overdue }
//   undone[id]  { version, from, at }: an update to `version` that was undone (put back) while `from` ran. Automatic
//               leaves a step out whose target is exactly that version, for as long as `from` is installed; Update now
//               and Health's Update run it. A newer target goes by itself; any update of it that works ends the record.
//   waiting[id] { since, at, why }: an automatic step of an item whose quiet moment also counts what others do
//               (`elsewhere`: the gateway's own count of requests, which anyone who reaches it can keep up) that waits
//               for it: since when, the last try, the reason. Tries more than CHECK_EVERY_MS apart start it again.
//               After QUIET_WAIT_MAX_MS the step asks only for the work of this computer and of the computers that
//               use it through this dashboard (quiet(cards, { overdue })).
//   overdue[id] { since, at, why, to, ok }: such a step that went after that long, for Needs you to say why it waited.
//
//   view({ fresh, id })   → { mode, notify, running, items: [row] }; the facts of each item are kept 10 minutes
//                           (1 minute when a server could not be reached) unless `fresh` (Check now) or after an
//                           update of that item
//   start(ids | id | 'all', { wait, now })
//                         → { started, ids, skipped: [{ id, why }], cuts } and the work goes on in the background;
//                           throws (status 409) while another update runs or when the one item asked for cannot go.
//                           wait (the default): a step that is not at its quiet moment waits for it and says who works;
//                           now: it does not wait (the caller asked the owner first: `cuts` says what it cuts)
//                           now while an Update now of the same items only waits for a quiet moment: that job goes
//                           now instead ({ joined: true }); while a step runs it is refused, as every other start
//   auto(id | [ids])      → the automatic rule's update: an id gives { waited } | { ok, version, error }; a list runs as a
//                           plan that never waits: { results, waited: { id, why } | null }; a step that waits has
//                           { waited: why } in its result, one left out as undone { skipped, undone, to }
//   pendingUpdates()      → [{ id, title, from, to, when: 'auto' | 'manual', why?, undone? }] in the plan's order
//   preview(which, { now, fresh }) → what start(which) would do: { ids, skipped, items: [{ id, title, from, to }], cuts, unknown }
//   cancel()              → a waiting update stops before its next step (Ctrl+C of `hoprig update`)
//   resume()              → after a restart: the kept job goes on
//   log(from)             → { running, runId, id, ids, lines, next, results, waiting }
//
// A row: { id, title, whenRunning, installed, latest, method, updateAvailable, canUpdate, why, note, error,
//          action: 'update' | 'install' | null, blocked, auto, used, checkedAt, last, running, undone? }
//          (undone: the version whose update was undone while the installed one ran, see undone[id] above)
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { tildeText } from '../pcsetup/feature.mjs';
import { writeAtomic } from './store.mjs';
import { CHECK_EVERY_MS, GATEWAY_ID, cleanUpdateSettings, modeOf, readUpdateSettings } from './updates.mjs';

/** An automatic step of an `elsewhere` item (the gateway) that has waited this long goes when the work of this computer (and of the computers that use it through this dashboard) allows it. */
export const QUIET_WAIT_MAX_MS = 24 * 3600_000;
/** The file of what outlives a run, in the folder of the job file (`notesFile`). */
export const NOTES_NAME = 'update-notes.json';
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const notesShape = (n) => ({ undone: isObj(n?.undone) ? n.undone : {}, waiting: isObj(n?.waiting) ? n.waiting : {}, overdue: isObj(n?.overdue) ? n.overdue : {} });
/** The version undone[id] holds while `installed` is the version it was undone on, else null. */
const undoneFor = (notes, id, installed) => {
  const u = notes.undone[id];
  return u && typeof u.version === 'string' && installed && (!u.from || u.from === installed) ? u.version : null;
};

export const INFO_TTL_MS = 10 * 60_000;
// A look that could not reach a server (no newest version, or an error) is tried again sooner.
export const MISS_TTL_MS = 60_000;
/** The order of a plan (section 5 of the design of 10 Dec 2026). An id not named here goes last. */
export const ORDER = Object.freeze([GATEWAY_ID, 'hoprig', 'cloudflared', 'claude', 'opencode', 'codex']);
/** How often a waiting "Update now" looks again for its quiet moment. */
export const WAIT_STEP_MS = 5_000;
/** How long the dashboard after a restart waits for the keeper's start check before it goes on. */
export const RESUME_WAIT_MS = 90_000;
const LINES_MAX = 3000;
const fail = (status, message) => Object.assign(new Error(message), { status });
const ERROR_MAX = 300;
const rank = (id) => (ORDER.includes(id) ? ORDER.indexOf(id) : ORDER.length);
/** `ids` in the plan's order (a stable sort: ids not in ORDER keep their own order, last). */
export const inOrder = (ids) => [...ids].sort((a, b) => rank(a) - rank(b));
const defaultSleep = (ms) => new Promise((r) => setTimeout(r, ms).unref?.());

/**
 * A git step that failed, in a sentence a person understands, with what to do and git's own words (its last "fatal:"
 * or "error:" line, else its first line): `said`, the lines git wrote. The cases git's words tell apart: commits of the
 * checkout's own (no fast-forward), no branch that follows the server, a changed file in the way, no server reached.
 */
export function gitFailure(said) {
  // The keeper's own line (the old version put back) follows git's: it is not git's words.
  const own = said.map((l) => l.trim()).filter((l) => l && !/^(hint:|From |The update did not work)/.test(l));
  const last = [...own].reverse().find((l) => /^(fatal|error):/.test(l)) || own[0] || '';
  const all = said.join('\n');
  const file = /would be overwritten[^\n]*\n\s+(\S[^\n]*)/.exec(all)?.[1]?.trim();
  const cause = /not possible to fast-forward|diverg/i.test(all) ? 'This checkout holds commits of its own that are not on the branch it follows, so it cannot take the new ones by itself: update it with git yourself'
    : /not currently on a branch|no tracking information/i.test(all) ? 'This checkout is not on a branch that follows the server: update it with git yourself'
      : /would be overwritten|untracked working tree files/i.test(all) ? `A changed file is in the way${file ? ` (${file.slice(0, 80)})` : ''}: commit it or put it aside, then update it with git yourself`
        : /could not resolve host|unable to access|could not read from remote|connection (refused|timed out)|network is unreachable/i.test(all) ? 'Hoprig could not reach the git server: check the network and try again'
          : 'git stopped the update';
  const words = last ? `${cause} (git said: ${last.replace(/\.$/, '')})` : cause;
  return words.length > ERROR_MAX ? `${words.slice(0, ERROR_MAX - 2)}…)` : words;
}

/** The version of the Hoprig this process runs (its package.json, read once at the first ask). */
let versionRead;
export const ownVersion = () => {
  if (versionRead === undefined) {
    try {
      versionRead = JSON.parse(fs.readFileSync(new URL('../../package.json', import.meta.url), 'utf8')).version || null;
    } catch {
      versionRead = null;
    }
  }
  return versionRead;
};

const readJob = (file) => {
  try {
    const j = JSON.parse(fs.readFileSync(file, 'utf8'));
    return j && typeof j.runId === 'string' && Array.isArray(j.lines) ? j : null;
  } catch {
    return null;
  }
};

/** The last update run kept on disk (`hoprig update --last`), or null. */
export const lastJob = (file) => (file ? readJob(file) : null);

/**
 * ctx: { items (./updateitems.mjs), cards() → the session cards, config(), saveConfig(patch), record(entry), notify(ev),
 *        now(), restarter { installed(), run({ switch }), kind }, backend { capabilities: { persistent } },
 *        jobFile (where the running job is kept across a restart; none: not kept), version() (this Hoprig's version),
 *        keeper { readUpdate(), dropStaged() } (the record of the switch; a staged copy given up), sleep(ms),
 *        notesFile (what outlives a run, see the head; default: NOTES_NAME beside jobFile. Written only by an updater
 *        that keeps its job; one without either keeps it in memory),
 *        afterSwitch() → a line or null: run by the new version once its switch held (Hoprig's own skill) }
 */
export function createUpdater({
  items, cards, config, saveConfig, record = () => {}, notify = () => {}, now = Date.now, restarter = { installed: () => false, run: () => {} },
  backend = null, jobFile = null, version = ownVersion, keeper = null, sleep = defaultSleep, waitStepMs = WAIT_STEP_MS, resumeWaitMs = RESUME_WAIT_MS,
  notesFile: notesAt = undefined, afterSwitch = null,
}) {
  const notesFile = notesAt !== undefined ? notesAt : jobFile ? path.join(path.dirname(jobFile), NOTES_NAME) : null;
  const notesWritable = !!jobFile || !notesFile;
  let notesHere = notesShape(null); // no file: kept in memory
  const readNotes = () => {
    if (!notesFile) return notesShape(notesHere);
    try {
      return notesShape(JSON.parse(fs.readFileSync(notesFile, 'utf8')));
    } catch {
      return notesShape(null);
    }
  };
  /** Read, change with fn(notes) → notes, write when something changed. A note that cannot be written never stops an update. */
  const changeNotes = (fn) => {
    if (!notesWritable) return;
    const before = readNotes();
    const next = notesShape(fn(notesShape(JSON.parse(JSON.stringify(before)))));
    if (JSON.stringify(next) === JSON.stringify(before)) return;
    if (!notesFile) {
      notesHere = next;
      return;
    }
    try {
      writeAtomic(notesFile, next);
    } catch {
      /* the next step or look writes it again */
    }
  };
  const facts = new Map(); // id → { at, info } | { at, error }
  const last = new Map(); // id → { ok, version, at, error }
  let job = null; // { runId, by, ids, id, running, lines, results, waiting, now }
  // Taken at once, before anything is awaited: two presses (a double click, two pages, the automatic rule) that
  // arrive together must not both start. Installs in other processes are kept apart by the tool's own lock.
  let claimed = false;
  const free = () => !claimed && !(job && job.running);
  // What a step's rules need of this process: whether its terminals outlive a restart, the system, and whether it runs as
  // a background service (only then can it restart itself; the command line's own updater is not a dashboard).
  const facts0 = () => ({ persistent: backend ? !!backend.capabilities?.persistent : true, platform: process.platform, service: restarter.kind === 'here' ? null : !!restarter.installed() });

  const byId = (id) => {
    const it = items.find((i) => i.id === id);
    if (!it) throw fail(404, `nothing called "${String(id).slice(0, 40)}" is updated here`);
    return it;
  };

  const looking = new Map(); // id → the look in progress: two pages asking at once share it

  function look(item, fresh) {
    if (looking.has(item.id)) return looking.get(item.id);
    const p = lookNow(item, fresh).finally(() => looking.delete(item.id));
    looking.set(item.id, p);
    return p;
  }

  async function lookNow(item, fresh) {
    const hit = facts.get(item.id);
    const ttl = hit && (hit.error || (hit.info && !hit.info.latest && hit.info.canUpdate)) ? MISS_TTL_MS : INFO_TTL_MS;
    if (!fresh && hit && now() - hit.at < ttl) return hit;
    let f;
    try {
      if (item.prepare) await item.prepare();
      f = { at: now(), info: await item.info({ fresh }) }; // fresh: Check now asks the servers again, past their caches
    } catch (e) {
      f = { at: now(), error: e.message };
    }
    facts.set(item.id, f);
    return f;
  }

  async function rowOf(item, f, list, notes = readNotes()) {
    const i = (f && f.info) || {};
    const undone = undoneFor(notes, item.id, i.installed);
    const known = !!(f && f.info);
    const action = !known ? null : !i.installed ? (item.installable ? 'install' : null) : i.canUpdate && (i.updateAvailable || !i.latest) ? 'update' : null;
    return {
      id: item.id,
      title: item.title,
      whenRunning: item.whenRunning,
      installed: i.installed ?? null,
      latest: i.latest ?? null,
      method: i.method || null,
      updateAvailable: !!i.updateAvailable,
      canUpdate: !!i.canUpdate,
      why: i.why || null,
      note: i.note || null,
      error: (f && f.error) || null,
      action,
      blocked: action ? (await item.blocked(list, facts0())) || null : null,
      notInAll: i.notInAll || null,
      auto: known && !!i.installed && !!item.autoOk(i),
      used: i.used !== false,
      ...(i.releasedAt ? { releasedAt: i.releasedAt } : {}),
      ...(i.pins ? { pins: i.pins } : {}),
      checkedAt: f ? f.at : null,
      last: last.get(item.id) || null,
      running: !!(job && job.running && job.id === item.id),
      ...(undone ? { undone } : {}),
    };
  }

  // known: only what was looked at already (the side bar's version chip), nothing asked of npm or the tools now.
  // only: the ids to look at (one item asked for by the command line: nothing else is asked).
  async function view({ fresh = false, id = null, known = false, only = null } = {}) {
    const list = await cards();
    if (id) byId(id);
    const these = only ? items.filter((it) => only.includes(it.id)) : items;
    const fs1 = known ? these.map((it) => facts.get(it.id) || null) : await Promise.all(these.map((it) => look(it, fresh && (!id || it.id === id))));
    const notes = readNotes();
    // An undone version whose item now runs another version (updated in another way, its add-on page): the record ends.
    const moved = these.filter((it, n) => notes.undone[it.id] && fs1[n]?.info?.installed && !undoneFor(notes, it.id, fs1[n].info.installed)).map((it) => it.id);
    if (moved.length) changeNotes((x) => (moved.forEach((id2) => delete x.undone[id2]), x));
    const rows = [];
    for (const [n, it] of these.entries()) {
      // An item this computer does not use at all (the gateway without a provider of it) has no row.
      if (it.hideUnused && fs1[n] && fs1[n].info && fs1[n].info.used === false) continue;
      rows.push(await rowOf(it, fs1[n], list, notes));
    }
    return { ...readUpdateSettings(config()), running: job && job.running ? job.id : null, items: rows };
  }

  /** Why a row is not part of a plan ("Update all", Automatic), or null. */
  const outOfPlan = (r) => (!r.used ? 'not used on this computer' : r.notInAll || r.blocked || null);

  // ---------- the job, kept across a restart ----------

  let saveTimer = null;
  function keep(j = job) {
    if (!jobFile || !j) return;
    clearTimeout(saveTimer);
    saveTimer = null;
    try {
      fs.mkdirSync(path.dirname(jobFile), { recursive: true, mode: 0o700 });
      writeAtomic(jobFile, { runId: j.runId, by: j.by, ids: j.ids, id: j.id, running: j.running, lines: j.lines, results: j.results, next: j.next || [], switching: j.switching || null, now: !!j.now, at: j.at });
    } catch {
      /* a log that cannot be kept never stops an update */
    }
  }
  const keepSoon = () => {
    if (!jobFile || saveTimer) return;
    saveTimer = setTimeout(() => keep(), 500);
    saveTimer.unref?.();
  };

  function newJob(ids, by, opts = {}) {
    job = { runId: crypto.randomBytes(6).toString('hex'), by, ids, id: ids[0], running: true, lines: [], results: {}, waiting: null, now: !!opts.now, at: now(), next: [], cancelled: false };
    return job;
  }

  const lineOf = (j) => (l) => {
    j.lines.push(tildeText(String(l)).slice(0, 500)); // the home folder as "~": no user name on the page
    if (j.lines.length > LINES_MAX) j.lines.splice(0, j.lines.length - LINES_MAX);
    keepSoon();
  };

  /** The words of a step that failed (a git step: its cause in a sentence). */
  function errorOf(j, from, r) {
    const mine = j.lines.slice(from);
    const at = mine.map((l) => l.startsWith('$ ')).lastIndexOf(true);
    const gitStep = !r.ok && at >= 0 && /^\$ git /.test(mine[at]);
    return r.ok ? null : gitStep ? gitFailure(mine.slice(at + 1)) : String(r.output || r.error || '').split('\n').filter(Boolean).pop() || 'see the output';
  }

  function recordStep(j, item, r, res) {
    if (r.unchanged) {
      record({ automation: 'updates', did: `${item.title} left as it is`, outcome: `already at ${res.version || 'its pin'}` });
      return;
    }
    if (j.by === 'owner') record({ automation: 'updates', did: `${r.installed ? 'installed' : 'updated'} ${item.title} (${r.installed ? 'Install' : 'Update now'})`, outcome: res.ok ? `ok: now ${res.version || 'installed'}` : `failed: ${res.error}` });
    else record({ automation: 'updates', did: `updated ${item.title}${res.from ? ` from ${res.from}` : ''}${res.to ? ` to ${res.to}` : ''}`, outcome: res.ok ? `ok: now ${res.version || res.to || 'updated'}` : `failed: ${res.error}` });
  }

  /**
   * One notice for an automatic run, at its end: what it updated, or the steps that failed and what is back, and then
   * what the other steps updated (a step that fails no longer stops the ones after it).
   */
  function tellRun(j) {
    if (j.by !== 'auto') return;
    const done = j.ids.map((id) => [id, j.results[id]]).filter(([, r]) => r && !r.skipped && !r.waited && !r.unchanged);
    if (!done.length) return;
    const title = (id) => items.find((i) => i.id === id)?.title || id;
    const bad = done.filter(([, r]) => !r.ok);
    const good = done.filter(([, r]) => r.ok).map(([id, r]) => `${title(id)} ${r.version || r.to || ''}`.trim());
    const sentence = (s) => (/[.!?]$/.test(s) ? s : `${s}.`);
    try {
      if (!bad.length) notify({ title: 'Updated by itself', message: good.join(', '), session: '' });
      else if (bad.length === 1 && !good.length) notify({ title: `${title(bad[0][0])} update failed`, message: bad[0][1].error || 'see Settings → Version and updates', session: '' });
      else notify({ title: bad.length === 1 ? `${title(bad[0][0])} update failed` : `${bad.length} updates failed`, message: [...bad.map(([, r]) => sentence(r.error || 'see Settings → Version and updates')), good.length ? `Updated: ${good.join(', ')}.` : null].filter(Boolean).join(' '), session: '' });
    } catch {
      /* a notice that fails never stops an update */
    }
  }

  /** Has this automatic step of an `elsewhere` item waited QUIET_WAIT_MAX_MS, with no break between its tries? */
  function waitedLong(id) {
    const w = readNotes().waiting[id];
    return !!w && Number.isFinite(w.since) && Number.isFinite(w.at) && now() - w.at <= CHECK_EVERY_MS && now() - w.since >= QUIET_WAIT_MAX_MS;
  }

  /**
   * What a step's result leaves in the notes (see the head): a wait of an `elsewhere` item in Automatic (its clock); a
   * step that ran ends its wait, and says so when it went after the long wait (`overdue`); an undone update is kept, an
   * update that worked ends the item's undone and overdue records. `planned`: the version the look named, when the
   * result names none.
   */
  function noteStep(j, id, item, res, { overdue = false, planned = null } = {}) {
    changeNotes((n) => {
      if (res.waited) {
        if (j.by === 'auto' && item && item.elsewhere) {
          const w = n.waiting[id];
          const goesOn = !!w && Number.isFinite(w.at) && Number.isFinite(w.since) && now() - w.at <= CHECK_EVERY_MS;
          // A wait for this computer's own work after the long one keeps the reason the long wait had.
          n.waiting[id] = { since: goesOn ? w.since : now(), at: now(), why: goesOn && overdue && w.why ? w.why : tildeText(String(res.waited)).slice(0, 200) };
        }
        return n;
      }
      if (res.skipped) return n;
      const w = n.waiting[id];
      delete n.waiting[id];
      const went = res.ok && !res.unchanged;
      if (overdue && w && !res.unchanged) n.overdue[id] = { since: w.since, at: now(), why: w.why || null, to: res.to || res.version || planned || null, ok: !!res.ok };
      else if (went) delete n.overdue[id];
      if (res.rolledBack) n.undone[id] = { version: res.to || planned || null, from: res.from || null, at: res.at || now() };
      else if (went) delete n.undone[id];
      return n;
    });
  }

  /**
   * Wait for the item's quiet moment (Update now) or say it is not there (Automatic: the step waits for the next try).
   * `overdue`: an automatic step of an `elsewhere` item that has waited QUIET_WAIT_MAX_MS: its quiet() is asked with
   * { overdue: true }, and then counts only the work of this computer and of the computers that use it through this
   * dashboard. `last`: the gateway's look right before its stop (gatewaystage.mjs): quiet(cards, { last: true }), asked
   * once and never waited for, since its mark holds the requests of other computers meanwhile. → null to go on, or
   * { stop: 'waited' | 'cancelled' | 'blocked', why }.
   */
  async function quietFor(j, item, line, { wait, overdue = false, last = false }) {
    let said = null;
    for (;;) {
      if (j.cancelled) return { stop: 'cancelled', why: 'stopped before this step' };
      const list = await cards();
      const hard = await item.blocked(list, facts0());
      // Automatic: a step that cannot go now waits for the next try, quietly (no failure, no notice).
      if (hard) return { stop: wait ? 'blocked' : 'waited', why: hard };
      const asked = overdue ? { ...facts0(), overdue: true } : facts0();
      const soft = item.quiet && !j.now ? await item.quiet(list, last ? { ...asked, last: true } : asked) : null;
      const auto = !wait && item.autoBlocked ? item.autoBlocked(list) : null;
      const why = (soft && soft.why) || auto || null;
      if (!why) {
        if (said) line('Quiet now: going on.');
        j.waiting = null;
        return null;
      }
      if (!wait) return { stop: 'waited', why };
      if (last) return { stop: 'blocked', why };
      if (why !== said) {
        line(`Waiting for a quiet moment: ${why}. Ctrl+C stops; --now does not wait.`);
        said = why;
      }
      j.waiting = why;
      keep(j);
      await sleep(waitStepMs);
    }
  }

  /** Run `ids` one after another in the plan's order; resolves when all are done or the plan was stopped. */
  function run(ids, by, opts = {}) {
    const j = opts.job || newJob(ids, by, opts);
    const line = lineOf(j);
    const wait = opts.wait !== false;
    const plan = { ids: j.ids };
    return (async () => {
      let cancelled = false;
      for (const [n, id] of ids.entries()) {
        const item = byId(id);
        j.id = id;
        // Only a stop asked for ends the plan: no step depends on another one's outcome (the head of this file).
        if (cancelled) {
          j.results[id] = { ok: false, skipped: true, version: null, at: now(), error: 'not run: the update was stopped' };
          continue;
        }
        const step = j.ids.length > 1 ? `${j.ids.indexOf(id) + 1}/${j.ids.length} ` : '';
        line(`--- ${step}${item.title} ---`);
        const overdue = !wait && j.by === 'auto' && !!item.elsewhere && waitedLong(id);
        const planned = facts.get(id)?.info?.latest || null;
        // A step that may not go (no quiet moment, cancelled, blocked): nothing of it changed; the next step goes on.
        const stopAt = (q) => {
          j.results[id] = { ok: false, version: null, at: now(), ...(q.stop === 'waited' ? { waited: q.why } : {}), error: q.why };
          if (q.stop === 'waited') {
            if (!j.waitedOn) j.waitedOn = { id, why: q.why };
            line(`${item.title} waits for a quiet moment: ${q.why}. Nothing changed; it is tried again later.`);
          } else line(`${item.title}: ${q.why}. Nothing changed.`);
          if (q.stop === 'cancelled') cancelled = true;
          if (q.stop === 'waited') noteStep(j, id, item, j.results[id], { overdue });
        };
        const q = await quietFor(j, item, line, { wait, overdue });
        if (q) {
          stopAt(q);
          continue;
        }
        const w = overdue ? readNotes().waiting[id] : null;
        if (w) line(`${item.title} has waited ${Math.floor((now() - w.since) / 3600_000)} h for a quiet moment${w.why ? ` (${w.why})` : ''}: it goes now, as no session here and no other computer through this dashboard is working through it.`);
        const from = j.lines.length;
        let r;
        // The second look, at the cut itself (an install can take minutes): the gateway's update asks it after its
        // install, before its database copy, and once more ({ last: true }) right before its stop (`quiet` → null to
        // go on, else why not); Hoprig's below, before its restart.
        let late = null;
        const quiet = async (o = {}) => ((late = await quietFor(j, item, line, { wait, overdue, last: o.last === true })) ? late.why : null);
        try {
          r = await item.update({ onLine: line, plan, restarter, now: j.now, quiet });
        } catch (e) {
          r = { ok: false, version: null, output: e.message };
          line(e.message);
        }
        if (r && r.waited && late) {
          stopAt(late);
          continue;
        }
        if (r && r.ok && r.switch) {
          const q2 = await quietFor(j, item, line, { wait });
          if (q2) {
            try {
              keeper?.dropStaged?.(); // the staged copy goes: no later restart switches to it
            } catch {
              /* a staging folder left behind is removed by the next update */
            }
            stopAt(q2);
            continue;
          }
        }
        const error = errorOf(j, from, r);
        const res = { ok: !!r.ok, version: r.version || null, at: now(), installed: !!r.installed, restart: !!r.restart, ...(r.unchanged ? { unchanged: true } : {}), ...(r.from ? { from: r.from } : {}), ...(r.to ? { to: r.to } : {}), ...(r.rolledBack ? { rolledBack: true } : {}), error: error && tildeText(error) };
        j.results[id] = res;
        last.set(id, res);
        facts.delete(id); // look again: the version changed
        // Hoprig was installed beside the old one: the switch is a restart of this dashboard, done by the detached
        // helper. The rest of the plan is kept and goes on in the dashboard that starts then (resume).
        if (r.ok && r.switch) {
          j.next = ids.slice(n + 1);
          j.switching = { id, from: r.from || null, to: r.to || r.version || null };
          line(`${item.title} ${j.switching.to}: the dashboard restarts now to switch to it`);
          keep(j);
          try {
            await restarter.run({ switch: true });
          } catch (e) {
            line(`The restart could not be started: ${e.message}`);
            try {
              keeper?.dropStaged?.(); // a later restart (the Restart button) must not switch to it
            } catch {
              /* a staging folder left behind is removed by the next update */
            }
            j.results[id] = { ...res, ok: false, error: `the restart could not be started: ${e.message}` };
            j.switching = null;
            j.next = [];
            noteStep(j, id, item, j.results[id], { overdue, planned });
            continue;
          }
          return j.results; // the process ends with the restart; the new one reads the job (resume)
        }
        recordStep(j, item, r, res);
        noteStep(j, id, item, res, { overdue, planned });
      }
      j.running = false;
      j.waiting = null;
      keep(j);
      tellRun(j);
      return j.results;
    })();
  }

  async function plannedIds(which, v) {
    const skipped = [];
    let ids;
    if (which === 'all' || Array.isArray(which)) {
      ids = [];
      const want = Array.isArray(which) ? new Set(which) : null;
      for (const r of v.items) {
        if (want && !want.has(r.id)) continue;
        if (r.action !== 'update' || !r.updateAvailable) continue;
        const why = outOfPlan(r);
        if (why) skipped.push({ id: r.id, why });
        else ids.push(r.id);
      }
    } else {
      const r = v.items.find((x) => x.id === which);
      if (!r) {
        byId(which);
        throw fail(409, `${which} is not used on this computer`);
      }
      if (!r.action) throw fail(409, r.why || (r.installed ? `${r.title} is up to date` : `${r.title} cannot be installed from here`));
      if (r.blocked) throw fail(409, r.blocked);
      ids = [which];
    }
    return { ids: inOrder(ids), skipped };
  }

  /** What the steps of `ids` would cut now, said once to the owner before --now: { turns, terminals, words }. */
  async function cutsOf(ids) {
    const list = await cards();
    let turns = 0;
    let terminals = 0;
    for (const id of ids) {
      const it = items.find((i) => i.id === id);
      const q = it && it.quiet ? await it.quiet(list, facts0()) : null;
      if (q) {
        turns = Math.max(turns, q.turns || 0);
        terminals = Math.max(terminals, q.terminals || 0);
      }
    }
    const parts = [turns ? `${turns} working turn${turns === 1 ? '' : 's'}` : null, terminals ? `${terminals} built-in terminal${terminals === 1 ? '' : 's'}` : null].filter(Boolean);
    const carried = turns ? `Hoprig carries ${turns === 1 ? 'it' : 'them'} on` : null;
    const ended = terminals ? `the conversation of a terminal can be continued` : null;
    return { turns, terminals, words: parts.length ? `This cuts ${parts.join(' and ')}; ${[carried, ended].filter(Boolean).join(', and ')}.` : null };
  }

  /** What start(which) would do, without starting: { ids, skipped, items: [{ id, title, from, to }], cuts }. */
  async function preview(which, opts = {}) {
    // fresh: the command asks the servers again (a look kept from before may be up to 10 minutes old).
    const single = typeof which === 'string' && which !== 'all';
    if (single) byId(which);
    const v = await view({ fresh: !!opts.fresh, ...(single ? { only: [which] } : {}) });
    const row = (id) => v.items.find((r) => r.id === id);
    let planned;
    const one = single ? row(which) : null;
    if (single && !one) return { ids: [], skipped: [{ id: which, title: byId(which).title, why: 'not used on this computer' }], items: [], cuts: null, unknown: [] };
    // One item asked for that cannot go now: said as left out, not thrown (the command line says it and ends).
    if (one && (!one.action || one.blocked)) planned = { ids: [], skipped: one.action || one.why ? [{ id: one.id, why: one.blocked || one.why }] : [] };
    else planned = await plannedIds(which, v);
    const { ids, skipped } = planned;
    const cuts = opts.now && ids.length ? (await cutsOf(ids)).words : null;
    // What could not be looked up (offline, a server that did not answer): said, never taken for "up to date".
    const asked = which === 'all' ? v.items : v.items.filter((r) => r.id === which || (Array.isArray(which) && which.includes(r.id)));
    const unknown = asked.filter((r) => r.used && (r.error || (r.installed && r.canUpdate && !r.latest))).map((r) => ({ id: r.id, title: r.title, why: r.error || r.note || 'the newest version could not be looked up' }));
    return { ids, skipped: skipped.map((k) => ({ ...k, title: row(k.id)?.title || k.id })), items: ids.map((id) => ({ id, title: row(id).title, from: row(id).installed, to: row(id).latest })), cuts, unknown };
  }

  /**
   * --now while an Update now of the same items only waits for a quiet moment (quietFor: `waiting` set, no step under
   * way): that job goes now instead, as if it had been started with --now; the caller asked the owner about the cuts
   * first, as for a new start. → its answer, or null when the job is not that (a step runs, other items are asked,
   * it is the automatic rule's, or it was stopped): then start() refuses as before.
   */
  async function goNow(which) {
    const waits = () => !claimed && job && job.running && job.by === 'owner' && job.waiting && !job.now && !job.cancelled;
    if (!waits()) return null;
    const single = typeof which === 'string' && which !== 'all';
    if (single && !job.ids.includes(which)) return null;
    let planned;
    try {
      planned = single ? { ids: [which], skipped: [] } : await plannedIds(which, await view({}));
    } catch {
      return null;
    }
    const { ids, skipped } = planned;
    if (!ids.length || !ids.every((id) => job.ids.includes(id)) || !waits()) return null;
    const cuts = await cutsOf(ids);
    if (!waits()) return null;
    job.now = true; // read by its quietFor at its next look (WAIT_STEP_MS) and by the steps after it
    lineOf(job)('--now: it goes now, without waiting for a quiet moment.');
    keep(job);
    return { started: true, joined: true, ids: job.ids, skipped, ...(cuts.words ? { cuts: cuts.words } : {}) };
  }

  async function start(which, opts = {}) {
    if (opts.now && !free()) {
      const joined = await goNow(which);
      if (joined) return joined;
    }
    if (!free()) throw fail(409, 'an update is already running; wait until it finishes');
    claimed = true;
    try {
      const single = typeof which === 'string' && which !== 'all';
      if (single) byId(which);
      const v = await view(single ? { only: [which] } : {});
      const { ids, skipped } = await plannedIds(which, v);
      if (!ids.length) return { started: false, ids, skipped };
      const cuts = opts.now ? await cutsOf(ids) : null;
      run(ids, 'owner', { wait: opts.wait !== false, now: !!opts.now });
      return { started: true, ids, skipped, ...(cuts && cuts.words ? { cuts: cuts.words } : {}) };
    } finally {
      claimed = false;
    }
  }

  /** The version an automatic step of `item` goes to in `plan`: its own target() (the gateway's pin), else the newest one the look found. */
  async function targetOf(item, plan) {
    if (item.target) return (await item.target({ plan })) || null;
    const f = facts.get(item.id) || (await look(item, false));
    return (f && f.info && f.info.latest) || null;
  }

  async function auto(which) {
    const many = Array.isArray(which);
    const busyNow = 'another update is running';
    // Each step waits for the next try (none of them ran).
    if (!free()) return many ? { results: Object.fromEntries(which.map((id) => [id, { ok: false, version: null, at: now(), waited: busyNow, error: busyNow }])), waited: { id: which[0] || null, why: busyNow } } : { waited: busyNow };
    claimed = true;
    let running;
    let ids;
    const left = {};
    try {
      ids = inOrder(many ? which : [which]);
      for (const id of ids) {
        const item = byId(id);
        if (item.prepare) await item.prepare();
      }
      // An update undone here is not tried again by itself: a step whose target is exactly that version is left out
      // (nothing is started for it, and the job of the last real run stays as it was). Update now still runs it.
      const notes = readNotes();
      const leaveOut = async (id, plan) => {
        const item = byId(id);
        const to = await targetOf(item, plan);
        const v = undoneFor(notes, id, (facts.get(id) || (await look(item, false)))?.info?.installed);
        if (to && v === to) left[id] = { ok: false, skipped: true, undone: true, version: null, to, at: now(), error: `${item.title} ${to} was undone here: Automatic leaves it out (Update now tries it again)` };
      };
      // A target that depends on the plan (the gateway's: the pin of the Hoprig after it) is asked of the plan that runs.
      for (const id of ids) if (notes.undone[id] && !byId(id).target) await leaveOut(id, { ids });
      const rest = ids.filter((id) => !left[id]);
      for (const id of rest) if (notes.undone[id] && byId(id).target) await leaveOut(id, { ids: rest });
      ids = ids.filter((id) => !left[id]);
      if (!ids.length) return many ? { results: left, waited: null } : left[which];
      if (!many) {
        // One item: it waits as a whole when it is not at its quiet moment (nothing is started).
        const item = byId(ids[0]);
        const list = await cards();
        const why = (await item.blocked(list, facts0())) || (item.quiet ? (await item.quiet(list, facts0()))?.why : null) || (item.autoBlocked ? item.autoBlocked(list) : null);
        if (why) return { waited: why };
      }
      running = run(ids, 'auto', { wait: false });
    } finally {
      claimed = false;
    }
    const results = await running;
    if (!many) return results[ids[0]];
    return { results: { ...left, ...results }, waited: job && job.waitedOn ? job.waitedOn : null };
  }

  /** After a restart: the job the dashboard before kept goes on here. */
  async function resume() {
    const j = readJob(jobFile);
    if (!j) return { resumed: false };
    if (!j.running) {
      job = { ...j, running: false, waiting: null };
      return { resumed: false };
    }
    if (!free()) return { resumed: false };
    claimed = true;
    job = { ...j, running: true, waiting: null, cancelled: false };
    const line = lineOf(job);
    const sw = job.switching;
    let ok = true;
    if (sw) {
      const item = items.find((i) => i.id === sw.id);
      const title = item ? item.title : sw.id;
      // The keeper's start check (src/keeper/keep.mjs) proves the new dashboard from outside; it puts the old one back
      // when the new one does not answer. Wait for its word, then say which version runs here.
      const until = now() + resumeWaitMs;
      while (keeper && now() < until) {
        const u = keeper.readUpdate();
        if (!u || u.checked || u.verified || u.rolledBack || !u.switched) break;
        await sleep(1000);
      }
      const runs = version();
      const u = keeper ? keeper.readUpdate() : null;
      ok = !!sw.to && runs === sw.to && !(u && u.rolledBack);
      // dropped: the switch was given up before it happened (the service did not stop): nothing was put back.
      const res = ok ? { ok: true, version: runs, from: sw.from, to: sw.to, at: now(), error: null }
        : u && u.dropped && !u.switched ? { ok: false, version: runs, from: sw.from, to: sw.to, at: now(), notSwitched: true, error: `${title} ${sw.to} was not switched: ${u.notSwitched || 'it was given up before its switch'}; ${runs || sw.from} goes on` }
        : { ok: false, version: runs, from: sw.from, to: sw.to, at: now(), rolledBack: true, error: `${title} ${sw.to} did not start; ${runs || sw.from} is back` };
      line(ok ? `${title} ${sw.to}: the dashboard restarted and runs ${runs} ✓` : `${res.error}. Nothing else was changed.`);
      // The new version's own step after its switch (Hoprig's skill): its one line, or nothing; it never fails the update.
      if (ok && afterSwitch) {
        try {
          const said = await afterSwitch();
          if (said) line(said);
        } catch {
          /* the doctor's own look says it later */
        }
      }
      job.results[sw.id] = res;
      last.set(sw.id, res);
      if (item) recordStep(job, item, { installed: false }, res);
      noteStep(job, sw.id, item, res);
      job.switching = null;
    }
    const next = job.next || [];
    job.next = [];
    keep(job);
    claimed = false;
    if (!next.length) {
      job.running = false;
      keep(job);
      tellRun(job);
      return { resumed: true, ok };
    }
    // The steps after Hoprig's depend on none of it: they go on also when its switch did not hold (then the version
    // that was put back runs them).
    run(next, job.by, { job, wait: job.by !== 'auto', now: job.now });
    return { resumed: true, ok, next };
  }

  async function pendingUpdates() {
    const v = await view();
    const s = readUpdateSettings(config());
    const out = [];
    for (const r of v.items) {
      if (r.action !== 'update' || !r.updateAvailable || !r.used) continue;
      const why = r.notInAll || r.blocked || null;
      // A version whose update was undone here comes only when it is asked for.
      const auto = modeOf(s, r.id) === 'auto' && r.auto && !r.notInAll && r.undone !== r.latest;
      out.push({ id: r.id, title: r.title, from: r.installed, to: r.latest, when: auto ? 'auto' : 'manual', ...(why ? { why } : {}), ...(r.undone ? { undone: r.undone } : {}) });
    }
    return out.sort((a, b) => rank(a.id) - rank(b.id));
  }

  return {
    view,
    start,
    auto,
    resume,
    pendingUpdates,
    preview,
    cutsOf,
    cancel() {
      if (!job || !job.running) return { cancelled: false };
      job.cancelled = true;
      return { cancelled: true };
    },
    settings: () => readUpdateSettings(config()),
    changeSettings(patch) {
      const next = cleanUpdateSettings(patch, readUpdateSettings(config()));
      saveConfig({ updates: next });
      return next;
    },
    // A restart the dashboard runs for itself, so an update finished on the page needs no terminal (selfrestart.mjs).
    // Only when it is installed as a service: a plain `serve` is restarted by the person who started it.
    restart() {
      if (!restarter.installed()) {
        return { ok: false, why: 'This dashboard is not running as a background service, so it cannot restart itself. On the computer, stop it and start it again to use the new version.' };
      }
      restarter.run();
      return { ok: true, restarting: true };
    },
    log(from = 0) {
      // Right after a restart, before resume() has read it: the job the dashboard before kept (still running when its
      // Hoprig step restarted it), so `hoprig update` that follows the run does not take a fresh dashboard for its end.
      const j = job || readJob(jobFile);
      if (!j) return { running: false, runId: null, id: null, ids: [], lines: [], next: 0, results: {}, waiting: null };
      const f = Math.max(0, Math.min(Number(from) || 0, j.lines.length));
      return { running: !!j.running, runId: j.runId, id: j.id, ids: j.ids, lines: j.lines.slice(f), next: j.lines.length, results: j.results || {}, waiting: j.waiting || null };
    },
  };
}
