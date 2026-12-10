// The doctor's by-itself fixes after the dashboard's own look (src/server/doctorroutes.mjs): "now" fixes at once,
// "quiet" ones only at a quiet moment (else left for the next look), never an asks-once or an only-you fix, never a
// start or restart of the service; a restart of the dashboard only through its held restart (the detached helper),
// never the service manager from inside, and never over an update that started while the fixes ran; one
// Activity line per fix; a fix that fails twice in a row is not tried again until the next start and becomes a row of
// Needs you with what it said; a fix whose restart did not hold restarts the dashboard at most twice; the switch beside
// "Update by itself" turns it off. The real fix runner (src/setup/fixes.mjs runFixes) with stand-in operations only.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import os from 'node:os';
import path from 'node:path';
import { carryFile, doctorFeature, testDashboard } from '../../src/server/doctorroutes.mjs';
import { repair, withRepairs } from '../../src/setup/fixes.mjs';
import { noteFile, readDoctorNote } from '../../src/machines/doctornote.mjs';
import { detectMachine } from '../../src/operator/detect/machine.mjs';
import { cleanUpdateSettings, fixesOn, readUpdateSettings } from '../../src/automation/updates.mjs';

// A state folder of its own: the other doctor test files write and remove the same note side by side.
process.env.HOPRIG_STATE_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'doctor-byitself-'));
test.after(() => fs.rmSync(process.env.HOPRIG_STATE_DIR, { recursive: true, force: true }));

const UNIT = 'hoprig-gw-made-up.service';
const ALL = {
  unit: { id: `unit:${UNIT}`, group: 'This computer', label: 'Background job of Hoprig', status: 'fail', detail: 'failed', repair: repair(`unit-restart:${UNIT}`, 'self', 'now') },
  listen: { id: 'access', group: 'Dashboard', label: 'Where the dashboard listens', status: 'warn', detail: 'elsewhere than its settings', fix: 'hoprig service install', repair: repair('dashboard-listen', 'self', 'quiet') },
  ask: { id: 'ownendpoint', group: 'Claude Code and providers', label: 'Its own address', status: 'warn', detail: 'ANTHROPIC_BASE_URL is set', fix: 'Providers', repair: repair('ownendpoint', 'ask', 'now') },
  owner: { id: 'clock', group: 'This computer', label: 'Clock', status: 'warn', detail: 'not in sync', fix: 'sudo timedatectl set-ntp true', repair: repair('clock', 'owner') },
  ok: { id: 'node', group: 'This computer', label: 'Node.js', status: 'ok', detail: '24.13.1', repair: null },
  stopped: { id: 'service', group: 'Dashboard', label: 'Background service', status: 'warn', detail: 'installed but inactive', fix: 'hoprig service install' },
  down: { id: 'port', group: 'Dashboard', label: 'Dashboard answers', status: 'fail', detail: 'not running', fix: 'hoprig service restart' },
};

/** A dashboard's doctor feature with stand-ins. `asks`: the check names the look finds (a function: it may change). */
function rig({ asks = () => ['unit', 'listen', 'ask', 'owner', 'ok'], quiet = () => true, runOk = () => true, fixes = true, restart = { ok: true, restarting: true }, updating = false, onRun = () => {} } = {}) {
  const calls = { run: [], service: [], restart: 0, logged: [] };
  const ops = {
    tty: false,
    hop: async () => ({ ok: true }),
    service: async (sub) => (calls.service.push(sub), 0),
    serviceRuns: async () => true,
    inside: async () => true,
    quiet: async () => (quiet() ? { quiet: true, why: '' } : { quiet: false, why: '1 chat is working' }),
    sleep: async () => {},
    run: async (argv) => (calls.run.push(argv.join(' ')), onRun(), runOk() ? { ok: true } : { ok: false, stderr: 'Job failed: made-up reason' }),
    gateway: { repair: async () => ({ ok: true }), quiet: async () => ({ quiet: true }) },
  };
  const feature = () => doctorFeature({ caller: () => 'page', readJson: async (req) => req.body }, {
    name: () => 'test-pc', sys: { platform: 'linux', env: {} }, platform: 'linux',
    look: async () => withRepairs(asks().map((k) => ALL[k]), { serviceInstalled: true }), ops,
    restart: async () => (calls.restart++, restart),
    // `updating`: true, false, or a function → { running, runId } (an update that starts meanwhile).
    updater: () => ({ log: () => (typeof updating === 'function' ? updating() : { running: updating, runId: null }) }),
    log: { add: (e) => calls.logged.push(e) },
    fixesOn: async () => fixes,
  });
  return { calls, feature, f: feature() };
}
const clean = () => {
  fs.rmSync(noteFile(), { force: true });
  fs.rmSync(carryFile(), { force: true });
};
/** A start of the dashboard: its start reads what the restart before it carried (the timer itself is not let run). */
const started = (f) => {
  f.start();
  f.close();
  return f;
};

test('after the look: the now fix runs, the quiet restart goes through the held restart only, asks-once and only-you never run', async () => {
  clean();
  const r = rig();
  await r.f.look();
  assert.deepEqual(r.calls.run, [`systemctl --user restart ${UNIT}`], 'the now fix ran once, at once');
  assert.deepEqual(r.calls.service, [], 'the service manager was never asked to restart from inside the dashboard');
  assert.equal(r.calls.restart, 1, 'the dashboard restarts once, through its own detached restart helper');
  assert.deepEqual(r.calls.logged.map((e) => e.did), ['fixed Background job of Hoprig (by itself)', 'fixed Where the dashboard listens (by itself)'], 'one Activity line per fix, none for the asks-once and only-you ones');
  assert.ok(r.calls.logged.every((e) => e.automation === 'doctor' && /^ok: /.test(e.outcome)));
  const n = readDoctorNote();
  assert.deepEqual(n.ask, ['Its own address'], 'the asks-once fix waits in Needs you');
  assert.deepEqual(n.owner, ['Clock']);
  assert.deepEqual(n.failed, []);
  const kept = JSON.parse(fs.readFileSync(carryFile(), 'utf8'));
  assert.deepEqual(kept.restarted, ['dashboard-listen'], 'what restarted is kept for the start after it');
  clean();
});

test('a quiet fix is left for the next look while work runs; it runs at the first look that finds a quiet moment', async () => {
  clean();
  let busy = true;
  const r = rig({ asks: () => ['listen'], quiet: () => !busy });
  await r.f.look();
  assert.equal(r.calls.restart, 0, 'not while a chat is working');
  assert.deepEqual(r.calls.logged, [], 'a fix that waits writes no line');
  busy = false;
  await r.f.look();
  assert.equal(r.calls.restart, 1);
  clean();
});

test('a fix that fails twice in a row is not tried again until the next start, and is a Needs you row with its line', async () => {
  clean();
  const r = rig({ asks: () => ['unit'], runOk: () => false });
  await r.f.look();
  assert.equal(readDoctorNote(), null, 'one failure: tried again at the next look, no row yet');
  await r.f.look();
  await r.f.look();
  assert.equal(r.calls.run.length, 2, 'tried twice, then not again');
  assert.deepEqual(r.calls.logged.map((e) => e.outcome), [
    'failed: it did not start: Job failed: made-up reason',
    'failed: it did not start: Job failed: made-up reason; not tried again by itself until the dashboard starts again',
  ]);
  const n = readDoctorNote();
  assert.deepEqual(n.failed, [{ label: 'Background job of Hoprig', said: 'it did not start: Job failed: made-up reason' }]);
  const [row] = detectMachine({ machine: { cpus: 4, load1: 0.1, memTotal: 8e9, memAvailable: 6e9, disks: [], units: [], doctor: n } }).filter((i) => i.subject === 'Health');
  assert.equal(row.facts[0], 'could not fix Background job of Hoprig by itself: it did not start: Job failed: made-up reason');
  assert.deepEqual(row.acts.map((a) => a.href), ['#/computer/health']);
  assert.match(row.why, /Fix on Health tries it again/);
  // A new start (not one the doctor made) tries it again, and its row goes at once.
  const again = started(r.feature());
  assert.equal(readDoctorNote(), null, 'the row of the start before is gone');
  await again.look();
  assert.equal(r.calls.run.length, 3);
  clean();
});

test('a fix whose restart did not hold restarts the dashboard at most twice in a row', async () => {
  clean();
  const r = rig({ asks: () => ['listen'] });
  // Each start's look: the first two restart the dashboard (a start the doctor made carries its count on), the third
  // finds the fix still asked for after its second restart and gives up, so no fourth start comes from it.
  for (let start = 0; start < 3; start++) await started(r.feature()).look();
  assert.equal(r.calls.restart, 2, 'two restarts, then given up');
  assert.equal(fs.existsSync(carryFile()), false, 'nothing carried: no restart was made');
  const n = readDoctorNote();
  assert.deepEqual(n.failed, [{ label: 'Where the dashboard listens', said: 'it was done, but after the restart the check still asks for it' }]);
  // A restart that held: the start after it finds nothing to fix and counts nothing.
  clean();
  let fixed = false;
  const h = rig({ asks: () => (fixed ? [] : ['listen']) });
  await started(h.feature()).look();
  fixed = true;
  await started(h.feature()).look();
  assert.equal(h.calls.restart, 1);
  assert.equal(readDoctorNote(), null);
  // A carry older than ten minutes is not this start's.
  clean();
  const old = rig({ asks: () => ['listen'] });
  fs.mkdirSync(carryFile().replace(/[\\/][^\\/]+$/, ''), { recursive: true });
  fs.writeFileSync(carryFile(), JSON.stringify({ at: Date.now() - 11 * 60_000, restarted: ['dashboard-listen'], tries: { 'dashboard-listen': 1 }, gaveUp: {} }));
  await started(old.feature()).look();
  assert.equal(old.calls.restart, 1, 'counted from nothing');
  assert.deepEqual(old.calls.logged.map((e) => e.did), ['fixed Where the dashboard listens (by itself)']);
  clean();
});

test('a dashboard that cannot restart itself: the fix counts as failed and the carry is not kept', async () => {
  clean();
  const r = rig({ asks: () => ['listen'], restart: { ok: false, why: 'This dashboard is not running as a background service.' } });
  await r.f.look();
  await r.f.look();
  await r.f.look();
  assert.equal(r.calls.restart, 2);
  assert.equal(fs.existsSync(carryFile()), false);
  assert.match(r.calls.logged.at(-1).outcome, /not running as a background service/);
  assert.equal(readDoctorNote().failed[0].label, 'Where the dashboard listens');
  clean();
});

test('nothing runs by itself when the switch is off, or while an update runs; the note is still kept', async () => {
  clean();
  for (const o of [{ fixes: false }, { updating: true }]) {
    const r = rig(o);
    await r.f.look();
    assert.deepEqual([r.calls.run, r.calls.restart, r.calls.logged], [[], 0, []], JSON.stringify(o));
    assert.deepEqual(readDoctorNote().ask, ['Its own address']);
  }
  clean();
});

test('a start or restart of the service never runs by itself: it would end a dashboard started in a terminal', async () => {
  clean();
  const r = rig({ asks: () => ['stopped', 'down'] });
  assert.deepEqual(withRepairs([ALL.stopped, ALL.down], { serviceInstalled: true }).map((c) => c.repair.id), ['service-start', 'dashboard-restart'], 'both are by-itself fixes for Fix and hop doctor');
  await r.f.look();
  assert.deepEqual([r.calls.restart, r.calls.service, r.calls.logged], [0, [], []], 'the look starts and restarts nothing');
  assert.equal(fs.existsSync(carryFile()), false);
  clean();
});

test('an update that starts while the fixes run is not cut by the restart they asked for', async () => {
  clean();
  // The first fix (the unit restart) runs while an update starts: it is running when the fixes end.
  let up = false;
  const r = rig({ asks: () => ['unit', 'listen'], onRun: () => { up = true; }, updating: () => ({ running: up, runId: up ? 'run-1' : 'run-0' }) });
  await r.f.look();
  assert.equal(r.calls.run.length, 1, 'the fix ran');
  assert.equal(r.calls.restart, 0, 'no restart while the update runs');
  assert.equal(fs.existsSync(carryFile()), false, 'nothing carried');
  assert.match(r.calls.logged.at(-1).did, /left to the update/);
  // One that started and ended meanwhile: its own restart loaded what was written.
  clean();
  let ran = false;
  const e = rig({ asks: () => ['unit', 'listen'], onRun: () => { ran = true; }, updating: () => ({ running: false, runId: ran ? 'run-1' : 'run-0' }) });
  await e.f.look();
  assert.equal(e.calls.restart, 0);
  // No update meanwhile: the restart is made.
  clean();
  const n = rig({ asks: () => ['unit', 'listen'], updating: () => ({ running: false, runId: 'run-0' }) });
  await n.f.look();
  assert.equal(n.calls.restart, 1);
  clean();
});

test('a dashboard the tests start: under the test runner, or with its state in the temporary folder', () => {
  const tmp = fs.realpathSync(os.tmpdir());
  const home = path.join(path.parse(tmp).root, 'made-up-home', '.local', 'state', 'hoprig');
  assert.equal(testDashboard({ env: { HOPRIG_TEST_TRAPS: '/x' }, state: home, tmp }), true, 'the sealed runner');
  assert.equal(testDashboard({ env: {}, state: path.join(tmp, 'run-1', 'state'), tmp }), true, 'a bare test run');
  assert.equal(testDashboard({ env: {}, state: home, tmp }), false, 'a real dashboard');
  assert.equal(testDashboard({ env: {}, state: tmp, tmp }), false, 'the temporary folder itself is not inside it');
});

test('the switch: on when never chosen, an existing choice kept, refused when not true or false', () => {
  assert.equal(fixesOn(readUpdateSettings({})), true, 'never chosen');
  assert.equal(fixesOn(readUpdateSettings({ updates: { mode: 'manual', notify: false } })), true, 'updates chosen, fixes never');
  assert.deepEqual(readUpdateSettings({ updates: { mode: 'auto', notify: false } }), { mode: 'auto', notify: false }, 'the plain shape while on');
  assert.deepEqual(readUpdateSettings({ updates: { mode: 'auto', notify: false, fixes: false } }), { mode: 'auto', notify: false, fixes: false });
  assert.deepEqual(readUpdateSettings({ updates: { mode: 'weird', fixes: false } }), { mode: 'manual', notify: false, fixes: false });
  const off = cleanUpdateSettings({ fixes: false }, readUpdateSettings({}));
  assert.deepEqual(off, { mode: 'auto', notify: false, fixes: false });
  assert.deepEqual(cleanUpdateSettings({ mode: 'manual' }, off), { mode: 'manual', notify: false, fixes: false }, 'another change keeps it');
  assert.deepEqual(cleanUpdateSettings({ fixes: true }, off), { mode: 'auto', notify: false });
  assert.throws(() => cleanUpdateSettings({ fixes: 'off' }, off), /send "fixes" as on or off/);
});
