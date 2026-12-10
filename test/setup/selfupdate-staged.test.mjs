// Hoprig's own update is staged: npm installs the new version beside the running folder, the switch is two renames
// while no dashboard runs (the detached restart helper, or `hoprig update` when no dashboard runs), and the keeper's way
// back renames the old folder in again. The folder layouts of the three systems are held by stagePaths; the renames run
// on the layout of the system the test runs on (the public runners give Linux, macOS and Windows). Nothing here runs npm.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { scratch } from './helpers.mjs';

const s = scratch();
test.after(s.cleanup);
const { stageUpdate, switchHere } = await import('../../src/setup/selfupdate.mjs');
const K = await import('../../src/keeper/keep.mjs');
const { restartAfterExit } = await import('../../src/server/selfrestart.mjs');

const win = process.platform === 'win32';
let n = 0;
/** A global npm folder of this system with a made-up Hoprig `version` in it, and a state folder of its own. */
function install(version) {
  n += 1;
  const prefix = path.join(s.tmp, `g${n}`);
  const root = win ? path.join(prefix, 'node_modules', 'hoprig') : path.join(prefix, 'lib', 'node_modules', 'hoprig');
  fs.mkdirSync(path.join(root, 'src'), { recursive: true });
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ version }));
  fs.writeFileSync(path.join(root, 'src', 'main.mjs'), `// ${version}\n`);
  return { root, state: path.join(s.tmp, `state${n}`) };
}
const versionIn = (dir) => JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')).version;
/** npm as the stage sees it: `install -g --prefix P …` puts the package into P's own global folder. */
const npmThat = (version, { fail = false } = {}) => async (argv) => {
  const p = argv[argv.indexOf('--prefix') + 1];
  if (!p || !argv.includes('install')) return { ok: true, code: 0 };
  const dir = win ? path.join(p, 'node_modules', 'hoprig') : path.join(p, 'lib', 'node_modules', 'hoprig');
  fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ version }));
  fs.writeFileSync(path.join(dir, 'src', 'main.mjs'), `// ${version}\n`);
  return fail ? { ok: false, code: 1 } : { ok: true, code: 0 };
};

test('the staging folder, the folder set aside and the failed one sit beside the install, on each system\'s layout', () => {
  assert.deepEqual(K.stagePaths('/home/u/.local/lib/node_modules/hoprig', 'linux'), {
    prefix: '/home/u/.local/lib/node_modules/.hoprig-stage', staged: '/home/u/.local/lib/node_modules/.hoprig-stage/lib/node_modules/hoprig',
    prev: '/home/u/.local/lib/node_modules/.hoprig-prev', failed: '/home/u/.local/lib/node_modules/.hoprig-failed',
  });
  assert.equal(K.stagePaths('/opt/homebrew/lib/node_modules/hoprig', 'darwin').staged, '/opt/homebrew/lib/node_modules/.hoprig-stage/lib/node_modules/hoprig');
  assert.deepEqual(K.stagePaths('C:\\Users\\u\\AppData\\Roaming\\npm\\node_modules\\hoprig', 'win32'), {
    prefix: 'C:\\Users\\u\\AppData\\Roaming\\npm\\node_modules\\.hoprig-stage', staged: 'C:\\Users\\u\\AppData\\Roaming\\npm\\node_modules\\.hoprig-stage\\node_modules\\hoprig',
    prev: 'C:\\Users\\u\\AppData\\Roaming\\npm\\node_modules\\.hoprig-prev', failed: 'C:\\Users\\u\\AppData\\Roaming\\npm\\node_modules\\.hoprig-failed',
  });
});

test('staging never touches the running folder: a failed npm leaves it whole and no switch recorded', async () => {
  const { root, state } = install('0.4.27');
  const r = await stageUpdate({ root, state, current: '0.4.27', run: npmThat('0.4.28', { fail: true }), onLine: () => {} });
  assert.equal(r.ok, false);
  assert.match(r.output, /Nothing was changed/);
  assert.equal(versionIn(root), '0.4.27');
  assert.equal(fs.readFileSync(path.join(root, 'src', 'main.mjs'), 'utf8'), '// 0.4.27\n');
  assert.equal(fs.existsSync(K.stagePaths(root).prefix), false, 'the staging folder is removed');
  assert.equal(K.readUpdate(state), null);
});

test('the switch renames the old folder aside and the staged one in; a passed start check removes the old one', async () => {
  const { root, state } = install('0.4.27');
  const st = await stageUpdate({ root, state, current: '0.4.27', run: npmThat('0.4.28'), onLine: () => {} });
  assert.deepEqual([st.ok, st.to], [true, '0.4.28']);
  assert.equal(versionIn(root), '0.4.27', 'staged only: the running folder is still the old one');
  assert.equal(K.readUpdate(state).switched, false);
  assert.equal(K.canRollBack({ state }), false, 'nothing to go back to before the switch');
  assert.deepEqual(K.switchStaged({ state }), { ok: true });
  assert.equal(versionIn(root), '0.4.28');
  assert.equal(versionIn(K.stagePaths(root).prev), '0.4.27', 'the running version, renamed aside, is the kept copy');
  const checked = await K.startCheck({ state, answers: async () => true, runs: async () => '0.4.28', sleep: async () => {}, push: async () => {} });
  assert.equal(checked.did, 'ok');
  assert.deepEqual([K.readUpdate(state).checked, K.canRollBack({ state })], [true, true], 'proven, and still a way back until the dashboard stayed up');
  K.confirmStart({ state, version: '0.4.28', verify: true });
  assert.equal(K.readUpdate(state).verified, true);
  assert.equal(fs.existsSync(K.stagePaths(root).prev), false);
  assert.equal(fs.existsSync(K.stagePaths(root).prefix), false);
});

test('the way back: a new version that does not answer as itself within the start check is renamed out, the old one in', async () => {
  const { root, state } = install('0.4.27');
  await stageUpdate({ root, state, current: '0.4.27', run: npmThat('0.4.28'), onLine: () => {} });
  K.switchStaged({ state });
  const restarts = [];
  const pushed = [];
  // It answers, but as the old version (or not at all): not the version switched to.
  const checked = await K.startCheck({ state, answers: async () => true, runs: async () => null, sleep: async () => {}, waitMs: 3, step: 1, restart: async () => restarts.push(1), push: async (t) => pushed.push(t) });
  assert.equal(checked.did, 'rolledback');
  assert.equal(versionIn(root), '0.4.27');
  assert.equal(fs.readFileSync(path.join(root, 'src', 'main.mjs'), 'utf8'), '// 0.4.27\n');
  assert.equal(fs.existsSync(K.stagePaths(root).failed), false);
  assert.equal(fs.existsSync(K.stagePaths(root).prev), false);
  assert.deepEqual([restarts.length, pushed.length], [1, 1]);
  assert.equal(K.readNote(state).kind, 'rollback');
  assert.match(K.readNote(state).text, /went back to 0\.4\.27 because 0\.4\.28 did not start/);
});

test('the keeper of a dashboard that keeps failing after the switch puts the old folder back by the same renames', async () => {
  const { root, state } = install('0.4.27');
  await stageUpdate({ root, state, current: '0.4.27', run: npmThat('0.4.28'), onLine: () => {} });
  K.switchStaged({ state });
  let up = false;
  const r = await K.keep({ state, failed: true, settle: 0, answers: async () => up, start: async () => { up = versionIn(root) === '0.4.27'; }, sleep: async () => {}, waitMs: 2, step: 1, push: async () => {} });
  assert.equal(r.did, 'rolledback');
  assert.equal(versionIn(root), '0.4.27');
});

test('a held file: a rename is tried again (Windows, an antivirus); a switch whose second rename fails undoes the first', async () => {
  let tries = 0;
  const waited = [];
  K.renameHeld('a', 'b', { rename: () => { tries += 1; if (tries < 3) throw Object.assign(new Error('busy'), { code: 'EBUSY' }); }, wait: (ms) => waited.push(ms) });
  assert.deepEqual([tries, waited.length], [3, 2]);
  assert.throws(() => K.renameHeld('a', 'b', { rename: () => { throw Object.assign(new Error('busy'), { code: 'EBUSY' }); }, wait: () => {}, ms: 1000, step: 250 }), /busy/);
  assert.throws(() => K.renameHeld('a', 'b', { rename: () => { throw Object.assign(new Error('gone'), { code: 'ENOENT' }); }, wait: () => assert.fail('not tried again') }), /gone/);

  const { root, state } = install('0.4.27');
  await stageUpdate({ root, state, current: '0.4.27', run: npmThat('0.4.28'), onLine: () => {} });
  const sp = K.stagePaths(root);
  const r = K.switchStaged({ state, rename: (a, b) => { if (a === sp.staged) throw Object.assign(new Error('held'), { code: 'EPERM' }); fs.renameSync(a, b); }, wait: () => {}, ms: 0 });
  assert.equal(r.ok, false);
  assert.match(r.error, /could not put the new version in place/);
  assert.equal(versionIn(root), '0.4.27', 'the running folder is back in place');
  assert.equal(K.readUpdate(state).switched, false);
});

test('with no dashboard, hoprig update switches itself and proves the new folder runs; else the old one is back', async () => {
  for (const [said, ok] of [['0.4.28\n', true], ['0.4.27\n', false]]) {
    const { root, state } = install('0.4.27');
    await stageUpdate({ root, state, current: '0.4.27', run: npmThat('0.4.28'), onLine: () => {} });
    const lines = [];
    const asked = [];
    const r = await switchHere({ root, state, to: '0.4.28', run: async (argv) => (asked.push(argv), { ok: true, code: 0, stdout: said }), onLine: (l) => lines.push(l) });
    assert.equal(r.ok, ok, lines.join('\n'));
    assert.deepEqual(asked[0].slice(1), [path.join(root, 'bin', 'hoprig.mjs'), 'version'], 'the proof is the new folder itself');
    assert.equal(versionIn(root), ok ? '0.4.28' : '0.4.27');
    if (!ok) assert.match(lines.join('\n'), /Hoprig 0\.4\.28 did not start \(0\.4\.27\); 0\.4\.27 is back/);
  }
});

test('with a dashboard of this user running that cannot take the plan: switched only through its service, never under a plain serve', async () => {
  // A plain `serve`: nothing is renamed under it; the staging folder goes and the record says nothing changed.
  let { root, state } = install('0.4.27');
  await stageUpdate({ root, state, current: '0.4.27', run: npmThat('0.4.28'), onLine: () => {} });
  const lines = [];
  let r = await switchHere({ root, state, to: '0.4.28', answers: async () => true, service: { serviceInstalled: () => false }, restart: async () => assert.fail('no restart'), onLine: (l) => lines.push(l) });
  assert.equal(r.ok, false);
  assert.match(lines.join('\n'), /not a background service, so its folder is not switched under it/);
  assert.equal(versionIn(root), '0.4.27');
  assert.equal(fs.existsSync(K.stagePaths(root).prefix), false);
  assert.deepEqual([K.readUpdate(state).rolledBack, K.readUpdate(state).dropped], [true, true]);
  // A background service: the restart helper's own steps make the switch (stop, renames, start, start check).
  ({ root, state } = install('0.4.27'));
  await stageUpdate({ root, state, current: '0.4.27', run: npmThat('0.4.28'), onLine: () => {} });
  const ran = [];
  r = await switchHere({
    root, state, to: '0.4.28', answers: async () => true, onLine: () => {},
    service: { serviceInstalled: () => true, service: async (sub) => (ran.push(sub), 0) },
    restart: async (o) => restartAfterExit(0, { ...o, log: { add: () => {} }, preload: async () => {}, check: async () => ({ did: 'ok' }) }),
  });
  assert.equal(r.ok, true);
  assert.deepEqual(ran, ['stop', 'start']);
  assert.equal(versionIn(root), '0.4.28');
  // A service that does not stop: nothing was switched, so nothing is said to be back.
  ({ root, state } = install('0.4.27'));
  await stageUpdate({ root, state, current: '0.4.27', run: npmThat('0.4.28'), onLine: () => {} });
  const said = [];
  r = await switchHere({
    root, state, to: '0.4.28', answers: async () => true, onLine: (l) => said.push(l),
    service: { serviceInstalled: () => true, service: async (sub) => (sub === 'stop' ? 1 : 0) },
    restart: async (o) => restartAfterExit(0, { ...o, log: { add: () => {} }, preload: async () => {}, check: async () => ({ did: 'ok' }) }),
  });
  assert.deepEqual([r.ok, r.rolledBack], [false, false]);
  assert.equal(said.at(-1), 'Hoprig 0.4.28 was not switched: the service did not stop; 0.4.27 goes on.');
  assert.equal(versionIn(root), '0.4.27');
});

test('the restart helper makes a staged switch: stop, renames, start, start check; a switch that fails still starts the old one', async () => {
  for (const switchOk of [true, false]) {
    const { root, state } = install('0.4.27');
    await stageUpdate({ root, state, current: '0.4.27', run: npmThat('0.4.28'), onLine: () => {} });
    const ran = [];
    const log = [];
    const checks = [];
    const code = await restartAfterExit(0, {
      state, runService: async (sub) => (ran.push(sub), 0), log: { add: (e) => log.push(e) }, preload: async () => {},
      switchNow: (o) => (ran.push('switch'), switchOk ? K.switchStaged(o) : { ok: false, error: 'held' }),
      check: async (o) => (checks.push(o.state), { did: 'ok' }),
    });
    assert.equal(code, 0);
    assert.deepEqual(ran, ['stop', 'switch', 'start'], 'the switch happens while the service is stopped');
    assert.equal(versionIn(root), switchOk ? '0.4.28' : '0.4.27');
    assert.deepEqual(checks, switchOk ? [state] : [], 'the start check proves only a switch that happened');
    assert.match(log.map((e) => `${e.did}: ${e.outcome}`).join('\n'), switchOk ? /switched to Hoprig 0\.4\.28 and started the dashboard again: ok/ : /could not switch to Hoprig 0\.4\.28: failed: held; 0\.4\.27 goes on/);
  }
  // No staged switch: today's plain restart, nothing renamed.
  const { state } = install('0.4.27');
  const ran = [];
  await restartAfterExit(0, { state, runService: async (sub) => (ran.push(sub), 0), log: { add: () => {} }, check: async () => ({ did: 'none' }) });
  assert.deepEqual(ran, ['restart']);
});

test('a service that does not stop: nothing is switched, the record is dropped and the old one starts again', async () => {
  const { root, state } = install('0.4.27');
  await stageUpdate({ root, state, current: '0.4.27', run: npmThat('0.4.28'), onLine: () => {} });
  const ran = [];
  const log = [];
  const code = await restartAfterExit(0, {
    state, runService: async (sub) => (ran.push(sub), sub === 'stop' ? 1 : 0), log: { add: (e) => log.push(e) }, preload: async () => {},
    switchNow: (o) => (ran.push('switch'), K.switchStaged(o)), check: async () => ({ did: 'ok' }),
  });
  assert.equal(code, 0);
  assert.deepEqual(ran, ['stop', 'start'], 'no switch while the service may still run');
  assert.equal(versionIn(root), '0.4.27');
  assert.equal(K.readUpdate(state).dropped, true, 'not tried again by a later restart');
  assert.equal(K.readUpdate(state).notSwitched, 'the service did not stop', 'a record of its own kind: nothing was put back');
  assert.match(log.map((e) => `${e.did}: ${e.outcome}`).join('\n'), /could not switch to Hoprig 0\.4\.28: failed: the dashboard's service did not stop \(exit 1\); 0\.4\.27 goes on/);
});

test('a staged copy left by a dashboard that ended before its restart (a crash): a later restart drops it and only restarts', async () => {
  const { root, state } = install('0.4.27');
  await stageUpdate({ root, state, current: '0.4.27', run: npmThat('0.4.28'), onLine: () => {} });
  const rec = path.join(K.keeperDir(state), 'update.json');
  assert.ok(fs.existsSync(rec), 'the keeper\'s record of the stage');
  fs.writeFileSync(rec, JSON.stringify({ ...JSON.parse(fs.readFileSync(rec, 'utf8')), pid: process.pid + 100000 })); // staged by another dashboard
  const ran = [];
  await restartAfterExit(process.pid + 200000, { state, runService: async (sub) => (ran.push(sub), 0), log: { add: () => {} }, preload: async () => {}, switchNow: (o) => (ran.push('switch'), K.switchStaged(o)), check: async () => ({ did: 'none' }) });
  assert.deepEqual(ran, ['restart'], 'the Restart button restarts; it does not switch');
  assert.equal(versionIn(root), '0.4.27');
  assert.equal(K.readUpdate(state).dropped, true);
  assert.equal(fs.existsSync(K.stagePaths(root).prefix), false, 'the staging folder is gone');
});
