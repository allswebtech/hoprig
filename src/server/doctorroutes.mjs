// Health's two presses (web/health.js), and the dashboard's own look of the doctor for Home → Needs you.
//
//   POST /api/doctor/fix         { ids, confirm } → { results: [{ id, label, ok, said, waits?, skipped?, handed? }], restarting }
//       The doctor's fixes `ids` (repair ids, src/setup/fixes.mjs) on this computer. The class of each is this
//       computer's own look's, made again now, never the request's: only a *by itself* or an *asks once* fix that a
//       check asks for now runs (the page's sheet is the yes for the *asks once* ones it names); *only you*,
//       information, updates and anything else are left and said so. One run at a time.
//   POST /api/doctor/update-now  { confirm, go } → without go: { ids, items, cuts, waiting } (nothing changes); with
//       go: the update that waits for a quiet moment stops waiting and starts again without waiting (updater.mjs
//       start('all', { now: true })). Health's "Do not wait": its sheet says what it cuts before go is sent.
//
// Both: the owner's own page only, here or on a hub of his relayed with its page's mark (src/workspace/whomay.mjs);
// Tia is refused, also with a card. `confirm` is this computer's name, as every Fix's (src/server/ownerpress.mjs).
//
// A fix that restarts the dashboard never restarts it from inside a request: the doctor's restart is held until the
// answer is sent, then the dashboard's own restart helper does it (src/server/selfrestart.mjs, through `restart`). A
// service whose files are written again: Linux reads them with daemon-reload before that restart, Windows at the start;
// macOS reads them only when the agent is loaded again, so there a detached `service install` does it after the answer.
//
// The dashboard's own look (2 minutes after it starts, then every 6 hours) is followed by the *by itself* fixes it
// found (Settings → Version and updates → "Fix by itself at quiet moments", on unless turned off): a "now" fix at once,
// a "quiet" one only when nothing it restarts is in use (else it waits for the next look). Never an *asks once* or an
// *only you* fix, never a start or restart of the service (NOT_BY_ITSELF), and nothing while Health's Fix or an update
// runs. One Activity line for each fix that ran. A restart of the dashboard goes through the same held restart (the
// detached helper), and is left to an update that started while the fixes ran. A fix that failed twice in a row is not
// tried again until the dashboard starts again; it becomes a row of Needs you with what it said. A fix that restarted
// the dashboard and is still asked for by the look after that restart counts as failed (so it never restarts the
// dashboard more than twice in a row): what it needs to know across that restart is kept in `fixes-carry.json`.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { binFile, stateDir } from '../paths.mjs';
import { createActivityLog, writeAtomic } from '../automation/store.mjs';
import { KINDS, fixPlan, realOps, runFixes } from '../setup/fixes.mjs';
import { defaultHubLabel } from '../machines/hub.mjs';
import { doctorPlan, healthChecks } from '../machines/health.mjs';
import { writeDoctorNote, writeFailedFixes } from '../machines/doctornote.mjs';

const failed = (status, message, code) => Object.assign(new Error(message), { status, details: { code } });
const REPAIR_ID = /^[a-z][a-z0-9-]{0,40}(:[A-Za-z0-9@._:-]{1,200})?$/;
const IDS_MAX = 30;
/** The dashboard's own look for Needs you: 2 minutes after it starts, then every 6 hours (the updates' own look). */
export const FIRST_LOOK_MS = 2 * 60_000;
export const LOOK_EVERY_MS = 6 * 3600_000;
/** How long "Do not wait" waits for the waiting update to stop before it starts it again. */
const STOP_WAIT_MS = 15_000;
/** A *by itself* fix that failed this many times in a row is not tried again until the dashboard starts again. */
export const GIVE_UP_AFTER = 2;
/** What the doctor's own restart carries to the start after it, read only by a start this soon after it. */
export const CARRY_MS = 10 * 60_000;
export const carryFile = (state = stateDir()) => path.join(state, 'doctor', 'fixes-carry.json');
const kindOf = (id) => String(id).split(':')[0];

/**
 * A dashboard the tests start: under the sealed test runner (its own variable), or with its state folder inside the
 * temporary folder (a bare test run). Its doctor never looks or fixes by itself (server.mjs): a test's dashboard once
 * ran the real fixes against the service manager of the person running the tests.
 */
export function testDashboard({ env = process.env, state = stateDir(), tmp = os.tmpdir() } = {}) {
  if (env.HOPRIG_TEST_TRAPS) return true;
  const real = (p) => {
    try {
      return fs.realpathSync(p);
    } catch {
      return path.resolve(p);
    }
  };
  const rel = path.relative(real(tmp), real(state));
  return !!rel && !rel.startsWith('..') && !path.isAbsolute(rel);
}
/**
 * Fixes Health's Fix and `hop doctor` run, but the dashboard's own look never by itself: their start or restart of the
 * service ends this dashboard, also one started in a terminal beside a service the owner stopped or that failed.
 */
const NOT_BY_ITSELF = new Set(['service-start', 'dashboard-restart']);

/** The body as sent: an object with only `keys`. */
function bodyOf(b, keys) {
  if (!b || typeof b !== 'object' || Array.isArray(b)) throw failed(400, `send { ${keys.join(', ')} }`, 'body');
  const extra = Object.keys(b).find((k) => !keys.includes(k));
  if (extra) throw failed(400, `unknown key "${extra.slice(0, 40)}"`, 'key');
  return b;
}

/**
 * The feature. `opts` (tests): `look()` → the doctor's checks with repair, `ops` (fixes.mjs realOps stand-in),
 * `restart()` → { ok, why } (the updater's restart), `updater()` → the updater, `platform`, `spawnDetached(argv)`,
 * `log` (the activity log), `tick` (false: no look of its own), `tokenId(req)`, `runFixes` (the demo: nothing runs).
 */
export function doctorFeature(ctx, opts = {}) {
  const platform = opts.platform || process.platform;
  const name = opts.name || defaultHubLabel;
  const log = opts.log || createActivityLog(path.join(stateDir(), 'automation.log'));
  const now = opts.now || Date.now;
  // Settings → Version and updates: "Fix by itself at quiet moments" (src/automation/updates.mjs fixesOn).
  const fixesOn = opts.fixesOn || (async () => {
    const [{ loadConfig }, { fixesOn: on, readUpdateSettings }] = await Promise.all([import('../config.mjs'), import('../automation/updates.mjs')]);
    return on(readUpdateSettings(loadConfig()));
  });
  // This start's own count of failures in a row, and the fixes it gave up: repair id → { check, label, said }.
  const tries = new Map();
  const gaveUp = new Map();
  let carried = []; // the fixes the doctor's own restart made just before this start: the first look says if they held
  const sysOf = async () => (opts.sys ? opts.sys : (await import('../setup/checks.mjs')).sysInfo());
  // fresh: the caches of a look (Claude Code's own doctor) are not used; readOnly: the look itself changes nothing.
  const look = opts.look || (async ({ readOnly = false } = {}) => (await (await import('../setup/doctor.mjs')).look({ sys: await sysOf(), offline: true, fresh: true, readOnly })).results);
  let busy = false;
  let timer = null;

  async function ownersOnly(req, what) {
    const { ownerPageOnly } = await import('../workspace/whomay.mjs');
    const tokenId = opts.tokenId || (await import('../machines/index.mjs')).tokenIdOf;
    try {
      await ownerPageOnly(req, ctx, what, { tokenId });
    } catch (e) {
      throw failed(403, e.message, 'owner-page');
    }
  }
  const confirmed = (b) => {
    const here = name();
    if (typeof b.confirm !== 'string' || b.confirm !== here) throw failed(400, `confirm it for this computer: send confirm with its name (${here})`, 'confirm');
  };

  /** The service's files as this version writes them, written where they differ (the keeper's own refreshFiles). */
  async function writeServiceFiles(real) {
    const { serviceFiles, serviceRunsThis } = await import('./service/index.mjs');
    if (!serviceRunsThis(platform)) return { ok: false, said: 'the service starts another copy of Hoprig: run hop service install from the copy it should start' };
    const { refreshFiles } = await import('../keeper/keep.mjs');
    await refreshFiles({ files: () => serviceFiles(platform), reload: platform === 'linux' ? () => real.service('reload') : null });
    return { ok: true, said: 'written again; the dashboard restarts now to use them' };
  }

  /** The real operations, with every restart of this dashboard held for after the answer (`held`). */
  function dashboardOps(sys, held) {
    const real = opts.ops || realOps({ sys, tty: false });
    return {
      ...real,
      inside: async () => false, // this is the dashboard itself, and what restarts it waits for the answer
      service: async (sub) => {
        if (sub !== 'restart' && sub !== 'start') return real.service(sub);
        held.restart = true;
        return 0;
      },
      hop: async (args) => {
        if (args[0] !== 'service' || args[1] !== 'install') return real.hop(args);
        // Not a service yet: the install starts it, and the service's start ends this dashboard (as in a terminal).
        if (!(await real.serviceRuns())) return real.hop(args);
        if (platform === 'darwin') {
          held.install = true;
          return { ok: true, said: 'written again by the restart that follows now' };
        }
        const r = await writeServiceFiles(real);
        if (r.ok) held.restart = true;
        return r;
      },
    };
  }

  /** After the answer: the restart the fixes asked for. → { ok, why } */
  async function restartLater(held) {
    if (held.install) {
      // macOS: a detached `service install` loads the agent again with its new file (it ends this dashboard).
      const run = opts.spawnDetached || ((argv) => spawn(process.execPath, argv, { detached: true, stdio: 'ignore', windowsHide: true }).unref());
      setTimeout(() => run([binFile(), 'service', 'install']), 300).unref?.();
      return { ok: true };
    }
    if (!opts.restart) return { ok: false, why: 'This dashboard cannot restart itself here.' };
    const r = await opts.restart();
    return r && r.ok ? { ok: true } : { ok: false, why: (r && r.why) || 'The dashboard could not restart itself.' };
  }

  async function fix(req) {
    await ownersOnly(req, 'A fix from Health');
    const b = bodyOf(await ctx.readJson(req), ['ids', 'confirm']);
    if (!Array.isArray(b.ids) || !b.ids.length || b.ids.length > IDS_MAX || !b.ids.every((x) => typeof x === 'string' && REPAIR_ID.test(x))) throw failed(400, 'send the ids of the fixes (from Health)', 'ids');
    confirmed(b);
    if (busy) throw failed(409, 'a fix runs already on this computer; wait until it ends', 'busy');
    busy = true;
    try {
      const sys = await sysOf();
      const results = await look();
      const plan = fixPlan(results);
      const cls = new Map([...plan.self.map((c) => [c.repair.id, 'self']), ...plan.ask.map((c) => [c.repair.id, 'ask'])]);
      const asked = [...new Set(b.ids)];
      const go = asked.filter((id) => cls.has(id));
      const held = { restart: false, install: false };
      const tmux = results.some((c) => c.id === 'terminal' && !String(c.detail).startsWith('built-in'));
      const ran = await (opts.runFixes || runFixes)(go, { yes: go.filter((id) => cls.get(id) === 'ask'), results, ops: dashboardOps({ ...sys, tmux }, held), sys, wait: false });
      const left = asked.filter((id) => !cls.has(id)).map((id) => ({ id, ok: false, skipped: true, said: 'nothing asks for it now' }));
      let restarting = false;
      if (held.restart || held.install) {
        const r = await restartLater(held);
        restarting = r.ok;
        if (!r.ok) ran.push({ id: 'dashboard-restart', ok: false, said: r.why });
      }
      const label = (id) => results.find((c) => c.repair?.id === id)?.label || (id === 'dashboard-restart' ? 'Restart of the dashboard' : id);
      const out = [...ran, ...left].map((r) => ({ id: r.id, label: label(r.id), ok: !!r.ok, said: String(r.said || '').slice(0, 300), ...(r.waits ? { waits: true } : {}), ...(r.skipped ? { skipped: true } : {}), ...(r.handed ? { handed: true } : {}) }));
      for (const r of out) if (!r.skipped && !r.waits) log.add({ automation: 'doctor', did: `${r.ok ? 'fixed' : 'could not fix'} ${r.label} (Health → Fix)`, outcome: r.ok ? `ok: ${r.said}` : `failed: ${r.said}` });
      // A fix the owner made work here is tried by itself again when it is needed again.
      for (const r of out) if (r.ok && !r.waits) forget(r.id);
      return { results: out, restarting };
    } finally {
      busy = false;
    }
  }

  async function updateNow(req) {
    await ownersOnly(req, 'An update that does not wait');
    const b = bodyOf(await ctx.readJson(req), ['confirm', 'go']);
    confirmed(b);
    if (b.go !== undefined && typeof b.go !== 'boolean') throw failed(400, 'send "go" as true or false', 'go');
    const u = opts.updater ? opts.updater() : null;
    if (!u) throw failed(503, 'updates are not running on this computer', 'updater');
    const now = u.log(0);
    if (b.go !== true) {
      const p = await u.preview('all', { now: true });
      return { ids: p.ids, items: p.items, cuts: p.cuts || null, waiting: now.running ? now.waiting || null : null };
    }
    if (now.running) {
      if (!now.waiting) throw failed(409, 'the update is in a step now: it does not wait any more', 'running');
      u.cancel();
      const until = Date.now() + STOP_WAIT_MS;
      while (u.log(0).running && Date.now() < until) await new Promise((r) => setTimeout(r, 250));
      if (u.log(0).running) throw failed(409, 'the waiting update did not stop in time; press again', 'running');
    }
    return u.start('all', { now: true });
  }

  function forget(id) {
    tries.delete(id);
    gaveUp.delete(id);
  }
  /** One more failure in a row of `id`: → true when it is given up now (not tried again until the next start). */
  function failedOnce(id, check, said) {
    const n = (tries.get(id) || 0) + 1;
    tries.set(id, n);
    if (n < GIVE_UP_AFTER) return false;
    gaveUp.set(id, { check: check?.id || id, label: check?.label || id, said: String(said || '').slice(0, 200) });
    return true;
  }
  const failedRows = (asked) => [...gaveUp].filter(([id]) => asked.has(id)).map(([, v]) => v);

  /** Before the doctor's own restart: what the start after it needs (the fixes that restarted, the counts so far). */
  function keepCarry(restarted) {
    try {
      writeAtomic(carryFile(), { at: now(), restarted, tries: Object.fromEntries(tries), gaveUp: Object.fromEntries(gaveUp) });
    } catch {
      /* then the next start counts from nothing: at most two restarts more */
    }
  }
  /** At a start: the carry of the doctor's own restart right before it, read once and removed; else nothing is kept. */
  function takeCarry() {
    const file = carryFile();
    let c = null;
    try {
      c = JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch {
      /* none */
    }
    try {
      fs.rmSync(file, { force: true });
    } catch {
      /* the age check below still holds */
    }
    if (!c || !Number.isFinite(c.at) || now() - c.at > CARRY_MS || c.at > now() + 60_000) return;
    for (const [id, n] of Object.entries(c.tries || {})) if (Number.isInteger(n) && n > 0) tries.set(id, n);
    for (const [id, v] of Object.entries(c.gaveUp || {})) if (v && typeof v.label === 'string') gaveUp.set(id, { check: String(v.check || id), label: v.label, said: String(v.said || '') });
    carried = Array.isArray(c.restarted) ? c.restarted.filter((x) => typeof x === 'string') : [];
  }

  /**
   * The *by itself* fixes a look found (`results`: its checks with repair), run as Health's Fix runs them, without a
   * yes and without waiting. → the fixes that ran: [{ id, label, ok, said, gaveUp? }].
   */
  async function fixByItself(results) {
    const plan = fixPlan(results);
    const asked = new Set(plan.self.map((c) => c.repair.id));
    const check = (id) => results.find((c) => c.repair?.id === id) || null;
    // The fixes of the restart before this start: done, yet asked for again, they did not hold.
    for (const id of carried.splice(0)) {
      if (!asked.has(id)) {
        tries.delete(id);
        continue;
      }
      const gone = failedOnce(id, check(id), 'it was done, but after the restart the check still asks for it');
      log.add({ automation: 'doctor', did: `${check(id)?.label || id} still needs a fix after the restart (by itself)`, outcome: `failed: it was done, but the check still asks for it${gone ? '; not tried again by itself until the dashboard starts again' : ''}` });
    }
    const out = [];
    const go = [...asked].filter((id) => !gaveUp.has(id) && !NOT_BY_ITSELF.has(kindOf(id)));
    const u = opts.updater ? opts.updater() : null;
    if (!go.length || busy || (u && u.log(0).running) || !(await fixesOn())) return { out, failed: failedRows(asked) };
    const runBefore = u ? u.log(0).runId : null; // an update that starts while the fixes run has another runId
    busy = true;
    try {
      const sys = await sysOf();
      const held = { restart: false, install: false };
      const tmux = results.some((c) => c.id === 'terminal' && !String(c.detail).startsWith('built-in'));
      const ran = await (opts.runFixes || runFixes)(go, { yes: false, results, ops: dashboardOps({ ...sys, tmux }, held), sys, wait: false });
      const restarted = [];
      for (const r of ran) {
        // Left for a quiet moment, or not a fix of this class: nothing ran, nothing is said (the next look tries).
        if (r.waits || r.skipped || r.handed) continue;
        const c = check(r.id);
        const label = c?.label || r.id;
        const said = String(r.said || '').slice(0, 300);
        // A fix that restarts the dashboard is proven only by the look after that restart (its count stays until then).
        if (r.ok && KINDS[kindOf(r.id)]?.restarts) restarted.push(r.id);
        else if (r.ok) tries.delete(r.id);
        const gone = !r.ok && failedOnce(r.id, c, said);
        log.add({ automation: 'doctor', did: `${r.ok ? 'fixed' : 'could not fix'} ${label} (by itself)`, outcome: r.ok ? `ok: ${said}` : `failed: ${said}${gone ? '; not tried again by itself until the dashboard starts again' : ''}` });
        out.push({ id: r.id, label, ok: !!r.ok, said, ...(gone ? { gaveUp: true } : {}) });
      }
      if (!held.restart && !held.install) for (const id of restarted) tries.delete(id); // it needed no restart here
      else if (u && (u.log(0).running || u.log(0).runId !== runBefore)) {
        // An update started while the fixes ran (the terminal module's build can take minutes): a restart now would
        // cut it. What was written loads at the update's own restart; the next look says if it held.
        log.add({ automation: 'doctor', did: 'the dashboard restart after a fix left to the update (by itself)', outcome: 'ok: an update started meanwhile; what was written loads when it restarts the dashboard' });
      } else {
        keepCarry(restarted);
        const r = await restartLater(held);
        if (!r.ok) {
          fs.rmSync(carryFile(), { force: true });
          // Done but not loaded: the fix counts as failed, so a dashboard that cannot restart itself is not asked again and again.
          for (const id of restarted) failedOnce(id, check(id), r.why);
          log.add({ automation: 'doctor', did: 'could not restart the dashboard after a fix (by itself)', outcome: `failed: ${r.why}` });
        }
      }
    } finally {
      busy = false;
    }
    return { out, failed: failedRows(asked) };
  }

  /**
   * The dashboard's own look: what it finds is kept for Needs you (doctornote.mjs), and its *by itself* fixes run
   * (fixByItself). The look itself changes nothing.
   */
  async function lookForNote() {
    try {
      const results = await look({ readOnly: true });
      const list = healthChecks(results);
      const plan = doctorPlan(list);
      writeDoctorNote({ plan, checks: list, failed: failedRows(new Set(fixPlan(results).self.map((c) => c.repair.id))) });
      const { failed } = await fixByItself(results);
      writeFailedFixes(failed);
    } catch {
      /* the next look tries again */
    }
  }

  return {
    name: 'doctor',
    routes: [
      ['POST', /^\/api\/doctor\/fix$/, (req) => fix(req)],
      ['POST', /^\/api\/doctor\/update-now$/, (req) => updateNow(req)],
    ],
    start() {
      if (opts.tick === false || timer) return;
      takeCarry();
      // A start tries every fix again: the rows of the fixes an earlier start gave up go (unless its own restart carried them).
      try {
        writeFailedFixes([...gaveUp.values()]);
      } catch {
        /* the first look writes them */
      }
      const again = () => {
        timer = setTimeout(async () => {
          await lookForNote();
          if (timer) again();
        }, timer ? LOOK_EVERY_MS : FIRST_LOOK_MS);
        timer.unref?.();
      };
      again();
    },
    close() {
      clearTimeout(timer);
      timer = null;
    },
    look: lookForNote,
  };
}
