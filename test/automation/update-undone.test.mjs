// The automatic updates of 11 Dec 2026 (lane undone; audit W6 and S2 of round 10 Dec): an update that was undone is
// not tried again by itself (until then every look, every 6 hours, stopped the gateway, failed its proof and restored
// its database); a step that fails or waits does not hold the steps after it; the gateway's step that has waited a day
// for its own count of requests to rest goes when no session here works through it, and Home → Needs you says why.
// The real updater and automatic rule with stand-in items, a clock of the test's own and a state folder of its own.
import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import * as updaterModule from '../../src/automation/updater.mjs'; // as a whole: the file also loads on older code
import * as updates from '../../src/automation/updates.mjs';
import { gatewayItem } from '../../src/automation/updateitems.mjs';
import { readDoctorNote } from '../../src/machines/doctornote.mjs';
import { detectMachine } from '../../src/operator/detect/machine.mjs';
import { fakeItem, tmpDir } from './helpers.mjs';

const H = 3600_000;
const T0 = Date.parse('2026-12-11T06:00:00Z');
const OUT_LONG_AGO = T0 - 48 * H; // released two days ago: the 24-hour wait for a new version is over
const auto = { mode: 'auto', notify: false };

/** A dashboard's updater and automatic rule on a state folder of its own; `look(at)` is one automatic look at `at`. */
function world(items, { cards = () => [], u = {}, dir = null } = {}) {
  const t = dir ? { dir: dir.dir, cleanup: () => {} } : tmpDir('undone');
  const clock = { now: T0 };
  const rec = [];
  const notes = [];
  let cfg = {};
  let data = {};
  const jobFile = path.join(t.dir, 'automation', 'update-job.json');
  const updater = updaterModule.createUpdater({ items, cards: async () => cards(), config: () => cfg, saveConfig: (p) => (cfg = { ...cfg, ...p }), record: (e) => rec.push(e), notify: (n) => notes.push(n), now: () => clock.now, sleep: async () => {}, waitStepMs: 0, jobFile, ...u });
  const look = (at) => {
    clock.now = at;
    return updates.apply([{ type: 'check' }], { updater, record: (e) => rec.push(e), notify: (n) => notes.push(n), settings: auto, data, save: (d) => { data = d; }, now: () => clock.now });
  };
  const needs = () => {
    const doctor = readDoctorNote({ state: t.dir, now: () => clock.now });
    return { doctor, row: doctor && detectMachine({ machine: { cpus: 4, load1: 0, memTotal: 8e9, memAvailable: 6e9, disks: [], units: [], doctor } }).find((i) => i.subject === 'Health') };
  };
  return { t, clock, rec, notes, u: updater, look, needs, data: () => data };
}

const settle = async (u) => {
  for (let i = 0; i < 400; i++) {
    const l = u.log(0);
    if (!l.running) return l;
    await new Promise((r) => setTimeout(r, 5));
  }
  throw new Error('the update did not end');
};

/** A gateway stand-in whose new version does not pass its proof (put back) until `works`. */
function brokenGateway(s) {
  return fakeItem('trouteai', {
    title: 'TRouteAI',
    info: () => ({ installed: s.installed, latest: s.latest, method: 'test', updateAvailable: s.installed !== s.latest, canUpdate: true, releasedAt: OUT_LONG_AGO }),
    update: () => {
      if (s.works) {
        const from = s.installed;
        s.installed = s.latest;
        return { ok: true, from, to: s.latest, version: s.latest };
      }
      return { ok: false, from: s.installed, to: s.latest, version: s.installed, rolledBack: true, output: `TRouteAI ${s.latest} did not pass its check: it does not listen on port 20128. ${s.installed} and its database are back and ready.` };
    },
  });
}

test('W6: an update that was undone is not tried again by itself; Update now still runs it; a newer version goes by itself', async () => {
  const s = { installed: '1.1.13', latest: '1.2.0', works: false };
  const gw = brokenGateway(s);
  const w = world([gw]);
  try {
    await w.look(T0);
    assert.equal(gw.calls.update, 1, 'the first try');
    // Two days of looks, 6 hours apart: no second stop, failed proof and restore of the database.
    for (let k = 1; k <= 8; k++) await w.look(T0 + k * 6 * H);
    assert.equal(gw.calls.update, 1, 'that version is left out');
    const said = w.rec.filter((e) => /is left out/.test(e.did));
    assert.equal(said.length, 1, 'said once in Activity');
    assert.equal(`${said[0].did}: ${said[0].outcome}`, 'TRouteAI 1.2.0 is left out: its update was undone here: not tried again by itself; Update now tries it, a newer version goes by itself');
    assert.equal(w.notes.length, 1, 'one notice: the failure itself, none for the looks after it');
    assert.equal(w.u.log(0).results.trouteai.rolledBack, true, 'nothing was started for it: the last run is still the one that undid it');
    // The page's row, the plan's list and Needs you say it as it is.
    const row = (await w.u.view()).items[0];
    assert.deepEqual([row.undone, row.latest, row.action], ['1.2.0', '1.2.0', 'update']);
    assert.deepEqual((await w.u.pendingUpdates()).map((p) => [p.id, p.when, p.undone]), [['trouteai', 'manual', '1.2.0']]);
    const { doctor, row: nrow } = w.needs();
    assert.deepEqual(doctor.undone, { id: 'trouteai', title: 'TRouteAI', from: '1.1.13', to: '1.2.0', at: T0 });
    assert.deepEqual(nrow.facts, ['the update of TRouteAI to 1.2.0 was undone: 1.1.13 is back', 'Automatic does not try 1.2.0 again; a newer version goes by itself']);
    // Update now (Health's Update, `hoprig update`) still runs it.
    w.clock.now = T0 + 50 * H;
    assert.equal((await w.u.start('all')).started, true);
    await settle(w.u);
    assert.equal(gw.calls.update, 2);
    // A newer version goes by itself; once one works, the record ends and Needs you says nothing more.
    s.latest = '1.2.1';
    s.works = true;
    await w.look(T0 + 54 * H);
    assert.equal(gw.calls.update, 3);
    assert.equal(s.installed, '1.2.1');
    assert.equal(w.needs().doctor, null);
    assert.equal((await w.u.view()).items[0].undone, undefined);
  } finally {
    w.t.cleanup();
  }
});

test('W6: an undone version stops being left out once its item runs another version (updated another way)', async () => {
  const s = { installed: '1.1.13', latest: '1.2.0', works: false };
  const gw = brokenGateway(s);
  const w = world([gw]);
  try {
    await w.look(T0);
    s.installed = '1.1.14'; // its add-on page installed another one
    await w.look(T0 + 6 * H);
    assert.equal(gw.calls.update, 2, 'from 1.1.14 the update to 1.2.0 was never tried');
  } finally {
    w.t.cleanup();
  }
});

test('W6: Hoprig whose new version did not start (the keeper put the old one back) is not switched to again by itself', async () => {
  const dir = tmpDir('undone-hop');
  try {
    const hop = () => fakeItem('hoprig', { title: 'Hoprig', info: { installed: '0.4.29', latest: '0.4.30', method: 'npm', updateAvailable: true, canUpdate: true, releasedAt: OUT_LONG_AGO }, update: () => ({ ok: true, switch: true, from: '0.4.29', to: '0.4.30', version: '0.4.30' }) });
    const claude = () => fakeItem('claude', { title: 'Claude Code', info: { installed: '2.1.341', latest: '2.1.342', method: 'test', updateAvailable: true, canUpdate: true, releasedAt: OUT_LONG_AGO } });
    let restarts = 0;
    const a = world([hop(), claude()], { dir, u: { restarter: { installed: () => true, run: () => { restarts += 1; } } } });
    await a.look(T0);
    assert.equal(restarts, 1);
    // The dashboard after the restart: the keeper put 0.4.29 back. The rest of the plan goes on in it.
    const items = [hop(), claude()];
    const b = world(items, { dir, u: { version: () => '0.4.29', keeper: { readUpdate: () => ({ switched: true, rolledBack: true }) }, restarter: { installed: () => true, run: () => { restarts += 1; } } } });
    assert.deepEqual(await b.u.resume(), { resumed: true, ok: false, next: ['claude'] });
    await settle(b.u);
    assert.equal(items[1].calls.update, 1, 'Claude Code was updated by the version that was put back');
    assert.deepEqual(b.needs().doctor.undone, { id: 'hoprig', title: 'Hoprig', from: '0.4.29', to: '0.4.30', at: T0 });
    // Its next looks leave 0.4.30 out: no install beside it, no restart.
    await b.look(T0 + 6 * H);
    await b.look(T0 + 12 * H);
    assert.deepEqual([items[0].calls.update, restarts], [0, 1]);
  } finally {
    dir.cleanup();
  }
});

test('W6: the gateway left out by the version its step would go to, also when the row names the next Hoprig\'s pin', async () => {
  const calls = [];
  const seam = {
    updateGateway: async (id, { target }) => (calls.push(target), { ok: false, from: '1.1.10', version: '1.1.10', rolledBack: true, error: `TRouteAI ${target} did not pass its check. 1.1.10 and its database are back and ready.` }),
    gatewayQuiet: async () => ({ quiet: true }),
  };
  const gw = gatewayItem({
    gatewayupdate: seam, pin: '1.1.12', uses: async () => ({ trouteai: 'here' }), addon: { profile: () => ({ name: 'trouteai' }), status: async () => ({ installed: true, version: '1.1.10' }) },
    newest: async () => ({ version: '0.4.30', pins: { trouteai: '1.2.0' } }), hoprigNewer: async () => true, autoOrder: async () => [],
  });
  const hop = fakeItem('hoprig', { info: { installed: '0.4.29', latest: '0.4.30', method: 'npm', updateAvailable: true, canUpdate: true } });
  const w = world([gw, hop]);
  try {
    await w.u.view({ fresh: true });
    // Hoprig not in this plan (it still waits its day): the gateway goes to this Hoprig's pin, 1.1.12, and is put back.
    await w.u.auto(['trouteai']);
    assert.deepEqual(calls, ['1.1.12']);
    assert.equal((await w.u.view()).items[0].latest, '1.2.0', 'the row names the next Hoprig\'s pin');
    const r = await w.u.auto(['trouteai']);
    assert.deepEqual(calls, ['1.1.12'], 'the step would go to 1.1.12 again: left out');
    assert.deepEqual([r.results.trouteai.undone, r.results.trouteai.to], [true, '1.1.12']);
    // With Hoprig in the plan the step goes to 1.2.0, which was never undone.
    await w.u.auto(['trouteai', 'hoprig']);
    assert.deepEqual(calls, ['1.1.12', '1.2.0']);
  } finally {
    w.t.cleanup();
  }
});

test('a step that is undone does not hold the others: they go, and the one notice says both', async () => {
  const s = { installed: '1.1.13', latest: '1.2.0', works: false };
  const claude = fakeItem('claude', { title: 'Claude Code', info: { installed: '2.1.341', latest: '2.1.342', method: 'test', updateAvailable: true, canUpdate: true, releasedAt: OUT_LONG_AGO } });
  const w = world([brokenGateway(s), claude]);
  try {
    await w.look(T0);
    assert.equal(claude.calls.update, 1);
    assert.deepEqual(w.notes, [{ title: 'TRouteAI update failed', message: 'TRouteAI 1.2.0 did not pass its check: it does not listen on port 20128. 1.1.13 and its database are back and ready. Updated: Claude Code 2.1.342.', session: '' }]);
  } finally {
    w.t.cleanup();
  }
});

// ---- S2: the gateway's own count of requests, which anyone who reaches it can keep up ----

/** A gateway stand-in that is never quiet by its own count; `here.n` sessions here work through it. */
function busyGateway(s, here, asked) {
  const gw = fakeItem('trouteai', { title: 'TRouteAI', info: () => ({ installed: s.installed, latest: s.latest, method: 'test', updateAvailable: s.installed !== s.latest, canUpdate: true, releasedAt: OUT_LONG_AGO }) });
  gw.elsewhere = true;
  gw.quiet = async (cards, facts = {}) => {
    asked.push(facts.overdue === true);
    if (here.n) return { why: `${here.n} session that uses it is working (trouteai)` };
    return facts.overdue ? null : { why: 'TRouteAI answered a request 3 s ago' };
  };
  // The update asks once more before its database copy and its stop (the plan's second look at the cut).
  gw.update = async ({ quiet }) => {
    gw.calls.update++;
    const why = await quiet();
    if (why) return { ok: false, waited: why, output: `TRouteAI was not updated: ${why}. Nothing was changed.` };
    s.installed = s.latest;
    return { ok: true, from: '1.1.13', to: s.latest, version: s.latest };
  };
  return gw;
}

test('S2: a gateway step that has waited a day goes when no session here works through it; the other steps never wait for it', async () => {
  const s = { installed: '1.1.13', latest: '1.2.1' };
  const here = { n: 0 };
  const asked = [];
  const gw = busyGateway(s, here, asked);
  const claude = fakeItem('claude', { title: 'Claude Code', info: { installed: '2.1.341', latest: '2.1.342', method: 'test', updateAvailable: true, canUpdate: true, releasedAt: OUT_LONG_AGO } });
  const w = world([gw, claude]);
  try {
    await w.look(T0);
    assert.deepEqual([gw.calls.update, claude.calls.update], [0, 1], 'Claude Code does not wait for the gateway');
    assert.equal(w.data().retryAt, T0 + updates.RETRY_MS);
    assert.equal(w.rec.filter((e) => /TRouteAI 1\.2\.1 waits/.test(e.did)).length, 1);
    // Tries for a day (no two more than 6 hours apart): its own count never rests, so it waits.
    for (const at of [6 * H, 12 * H, 18 * H, 24 * H - 60_000]) await w.look(T0 + at);
    assert.equal(gw.calls.update, 0);
    assert.ok(!asked.includes(true), 'under a day its own count decides');
    assert.equal(w.needs().doctor, null, 'a wait under a day is no row');
    // A day: a session here works through it, so it still waits (no turn of this computer is cut).
    here.n = 1;
    await w.look(T0 + 24 * H);
    assert.deepEqual([gw.calls.update, asked.at(-1)], [0, true]);
    // No session here works through it any more: it goes, also past its own count, at both looks.
    here.n = 0;
    await w.look(T0 + 24 * H + 10 * 60_000);
    assert.equal(gw.calls.update, 1);
    assert.equal(s.installed, '1.2.1');
    assert.deepEqual(asked.slice(-2), [true, true], 'the second look before its stop counts only this computer too');
    assert.match(w.u.log(0).lines.join('\n'), /TRouteAI has waited 24 h for a quiet moment \(TRouteAI answered a request 3 s ago\): it goes now, as no session here and no other computer through this dashboard is working through it\./);
    // Needs you says how long it waited and why.
    const { doctor, row } = w.needs();
    assert.deepEqual(doctor.overdue, { id: 'trouteai', title: 'TRouteAI', hours: 24, why: 'TRouteAI answered a request 3 s ago', to: '1.2.1', ok: true, at: T0 + 24 * H + 10 * 60_000 });
    assert.deepEqual(row.facts, ['the update of TRouteAI waited 24 h for a quiet moment: TRouteAI answered a request 3 s ago', 'then it went when no session here was working: now 1.2.1']);
    assert.match(row.why, /^Something kept TRouteAI busy all that time: another computer, an open page of it, or anyone who can reach its address\.$/);
    // The next update that goes at a real quiet moment ends that row.
    s.latest = '1.2.2';
    gw.quiet = async () => null;
    await w.look(T0 + 40 * H);
    assert.equal(s.installed, '1.2.2');
    assert.equal(w.needs().doctor, null);
    assert.equal(updaterModule.QUIET_WAIT_MAX_MS, 24 * H);
  } finally {
    w.t.cleanup();
  }
});

test('S2: a break of more than 6 hours between its tries starts the day again; Update now waits with the owner as before', async () => {
  const s = { installed: '1.1.13', latest: '1.2.1' };
  const asked = [];
  const gw = busyGateway(s, { n: 0 }, asked);
  const w = world([gw]);
  try {
    await w.look(T0);
    await w.look(T0 + 7 * H); // the automations were paused for 7 hours
    for (const at of [13, 19, 25, 30]) await w.look(T0 + at * H); // then a look every 6 hours at most
    assert.deepEqual([gw.calls.update, asked.includes(true)], [0, false], '23 hours since the break');
    await w.look(T0 + 31 * H);
    assert.equal(gw.calls.update, 1, 'a day after the break');
    // Update now waits with the owner for the gateway's own quiet moment (or he presses Do not wait): no long-wait rule.
    const owner = busyGateway({ installed: '1.1.13', latest: '1.2.1' }, { n: 0 }, []);
    const v = world([owner], { u: { sleep: async () => v.u.cancel() } }); // Ctrl+C at its first wait
    try {
      v.clock.now = T0 + 40 * H;
      await v.u.start('trouteai');
      const l = await settle(v.u);
      assert.match(l.lines.join('\n'), /Waiting for a quiet moment: TRouteAI answered a request 3 s ago/);
      assert.equal(owner.calls.update, 0);
    } finally {
      v.t.cleanup();
    }
  } finally {
    w.t.cleanup();
  }
});

test('S2: the gateway item counts its own requests until the long wait, then only the sessions here that use it', async () => {
  const seen = [];
  const gw = gatewayItem({
    gatewayupdate: { updateGateway: async () => ({ ok: true }), gatewayQuiet: async (id, o = {}) => (seen.push(o.counts !== false), o.counts === false ? { quiet: true } : { quiet: false, why: 'TRouteAI is answering 1 request' }) },
    pin: '1.1.13', uses: async () => ({ trouteai: 'here' }), addon: { profile: () => ({ name: 'trouteai' }), status: async () => ({ installed: true, version: '1.1.13' }) },
    newest: async () => ({ version: null }), autoOrder: async () => [],
  });
  assert.equal(gw.elsewhere, true);
  assert.equal((await gw.quiet([])).why, 'TRouteAI is answering 1 request');
  assert.equal(await gw.quiet([], { overdue: true }), null);
  assert.match((await gw.quiet([{ kind: 'claude', status: 'working', name: 's', profile: { name: 'trouteai' }, cwd: '/p/z' }], { overdue: true })).why, /^1 session that uses it is working \(trouteai, z\)$/);
  assert.deepEqual(seen, [true, false, false]);
});

// The real gateway item and quiet look (src/addons/gatewayupdate.mjs gatewayQuiet) with stand-ins for what they read:
// its own count never rests (an open page of it), and another computer works through this dashboard's share of it
// (the forward's count by port, src/addons/gatewaypress.mjs flightState). The long wait leaves out only the gateway's
// own count: that computer's turn is not cut.
test('S2: after the long wait a request of another computer through this dashboard still holds the gateway step', async () => {
  const { gatewayQuiet, QUIET_IDLE_MS } = await import('../../src/addons/gatewayupdate.mjs');
  const s = { installed: '1.1.13' };
  const rel = { inFlight: 1, idleMs: 0 };
  const went = [];
  const here = { id: 'trouteai', title: 'TRouteAI', gateway: { port: () => 20128 }, answering: async () => ({ up: true, mine: true }) };
  const item = gatewayItem({
    gatewayupdate: {
      gatewayQuiet: (id, o = {}) => gatewayQuiet(id, { ...o, find: () => here, ready: async () => ({ status: 200, body: { ready: true, inFlight: 1, idleMs: 0 } }), sessions: async () => [], profiles: () => null, relayed: () => rel }),
      updateGateway: async (id, { target, quiet }) => {
        const why = await quiet();
        went.push(why);
        if (why) return { ok: false, from: s.installed, waited: why, error: `TRouteAI was not updated: ${why}. Nothing was changed.` };
        const from = s.installed;
        s.installed = target;
        return { ok: true, from, version: target };
      },
    },
    pin: '1.2.1', uses: async () => ({ trouteai: 'here' }), addon: { profile: () => ({ name: 'trouteai' }), status: async () => ({ installed: true, version: s.installed }) },
    newest: async () => ({ version: null }), autoOrder: async () => [],
  });
  // Out for two days, as in the tests above (the 24-hour wait for a new version is not what this test is about).
  const gw = { ...item, info: async (o) => ({ ...(await item.info(o)), releasedAt: OUT_LONG_AGO }) };
  const w = world([gw]);
  try {
    for (const at of [0, 6 * H, 12 * H, 18 * H, 24 * H - 60_000]) await w.look(T0 + at);
    assert.deepEqual([went.length, s.installed], [0, '1.1.13'], 'under a day: its own count holds it');
    // The day is over: its own count is left out, but the request of the other computer is still answered.
    await w.look(T0 + 24 * H);
    assert.deepEqual([went.length, s.installed], [0, '1.1.13'], 'the turn of the other computer is not cut');
    assert.match(w.u.log(0).lines.join('\n'), /TRouteAI waits for a quiet moment: TRouteAI is answering 1 request of another computer through this dashboard\./);
    // It ended 5 s ago: the next request of that turn may come, so it still waits.
    Object.assign(rel, { inFlight: 0, idleMs: 5000 });
    await w.look(T0 + 24 * H + 10 * 60_000);
    assert.deepEqual([went.length, s.installed], [0, '1.1.13']);
    assert.match(w.u.log(0).lines.join('\n'), /TRouteAI answered a request of another computer 5 s ago/);
    // Quiet through this dashboard too: it goes, past its own count, at both looks.
    rel.idleMs = QUIET_IDLE_MS + 1000;
    await w.look(T0 + 24 * H + 20 * 60_000);
    assert.deepEqual([went, s.installed], [[null], '1.2.1']);
  } finally {
    w.t.cleanup();
  }
});

// The gateway's last look right before its stop (src/addons/gatewaystage.mjs quiet({ last: true })): asked once, it
// counts only the sessions here. The gateway's own count, and the forward's, say a request ended a moment ago then
// (the drain let it end), which is no turn of this computer: neither is read. Automatic waits for its next try; Update
// now says why and changes nothing, without waiting with the update's mark held; --now does not look. The real quiet
// look (src/addons/gatewayupdate.mjs gatewayQuiet) with stand-ins for what it reads.
test('the last look before the gateway stop counts only the sessions here, once, and nothing is changed', async () => {
  const { gatewayQuiet, QUIET_IDLE_MS } = await import('../../src/addons/gatewayupdate.mjs');
  const s = { installed: '1.1.13' };
  const session = { kind: 'claude', status: 'working', name: 's', profile: { name: 'trouteai' }, cwd: '/p/z' };
  const rested = () => ({ inFlight: 0, idleMs: QUIET_IDLE_MS + 1000 });
  let cards = [];
  let own = rested(); // the gateway's ready route
  let rel = rested(); // the forward's count of the requests of other computers
  let asked = 0;
  const went = [];
  const here = { id: 'trouteai', title: 'TRouteAI', gateway: { port: () => 20128 }, answering: async () => ({ up: true, mine: true }) };
  const item = gatewayItem({
    gatewayupdate: {
      gatewayQuiet: (id, o = {}) => gatewayQuiet(id, { find: () => here, ready: async () => (asked++, { status: 200, body: { ready: true, ...own } }), sessions: async () => [], profiles: () => null, relayed: () => rel, ...o }),
      updateGateway: async (id, { target, quiet }) => {
        const why = await quiet();
        if (why) return { ok: false, from: s.installed, waited: why, error: `TRouteAI was not updated: ${why}. Nothing was changed.` };
        cards = [session]; // a turn here began while the database was copied
        own = { inFlight: 0, idleMs: 0 }; // and the drain let a request of another computer end a moment ago
        rel = { inFlight: 0, idleMs: 0 };
        const late = await quiet({ last: true });
        went.push(late);
        if (late) return { ok: false, from: s.installed, waited: late, error: `TRouteAI was not updated: ${late}. Nothing was changed.` };
        const from = s.installed;
        s.installed = target;
        return { ok: true, from, version: target };
      },
    },
    pin: '1.2.1', uses: async () => ({ trouteai: 'here' }), addon: { profile: () => ({ name: 'trouteai' }), status: async () => ({ installed: true, version: s.installed }) },
    newest: async () => ({ version: null }), autoOrder: async () => [],
  });
  const gw = { ...item, info: async (o) => ({ ...(await item.info(o)), releasedAt: OUT_LONG_AGO }) };
  const w = world([gw], { cards: () => cards });
  try {
    await w.look(T0);
    assert.deepEqual([went, s.installed, asked], [['1 session that uses it is working (trouteai, z)'], '1.1.13', 2], 'the first look and the second ask its ready route; the last one does not');
    assert.match(w.u.log(0).lines.join('\n'), /TRouteAI waits for a quiet moment: 1 session that uses it is working \(trouteai, z\)\. Nothing changed; it is tried again later\./);
  } finally {
    w.t.cleanup();
  }
  // Update now: one look, no wait (Ctrl+C at a first wait would say "stopped").
  cards = [];
  own = rested();
  rel = rested();
  const v = world([gw], { cards: () => cards, u: { sleep: async () => v.u.cancel() } });
  try {
    v.clock.now = T0;
    await v.u.start('trouteai');
    const l = await settle(v.u);
    assert.match(l.lines.join('\n'), /TRouteAI: 1 session that uses it is working \(trouteai, z\)\. Nothing changed\./);
    assert.doesNotMatch(l.lines.join('\n'), /Waiting for a quiet moment|stopped before this step/);
    assert.equal(s.installed, '1.1.13');
    // --now: no look at all, as for the looks before it.
    cards = [];
    own = rested();
    rel = rested();
    await v.u.start('trouteai', { now: true });
    await settle(v.u);
    assert.deepEqual([went.at(-1), s.installed], [null, '1.2.1']);
  } finally {
    v.t.cleanup();
  }
});
