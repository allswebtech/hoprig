// The doctor in a terminal: the *by itself* fixes first, then ONE question for the *asks once* ones, then the lines
// only the person can run, then a look again whose answer is the exit code. Every program and every start of a
// service is a stand-in (ops); the files it changes are in a scratch home.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fakeBin, fakeClaude, fakeFetch, pathWith, scratch, windowsFacts } from './helpers.mjs';
import { closedGateways } from '../seal.mjs';

const s = scratch();
test.after(s.cleanup);
globalThis.fetch = fakeFetch({});
const posix = process.platform !== 'win32';
const { saveConfig } = await import('../../src/config.mjs');
const K = await import('../../src/setup/checks.mjs');
const D = await import('../../src/setup/doctor.mjs');
const F = await import('../../src/setup/fixes.mjs');
const { which } = await import('../../src/setup/system.mjs');
const port = await (await import('../../src/machines/tunnels.mjs')).freePort();

const bin = fakeBin(path.join(s.tmp, 'bin'), { claude: fakeClaude({ loggedIn: true }), tmux: 'echo "tmux 3.4"' });
const env = { ...process.env, PATH: pathWith(s.tmp, bin) };
// No systemd and nothing on the dashboard's port: on Linux the service is "not available" and the dashboard "not
// running"; on macOS (a LaunchAgent) and Windows (a scheduled task) the service is "not installed" in this home.
const sys = K.sysInfo({ env, has: (c) => c !== 'systemctl' && !!which(c, env, process.platform), pm: null, root: false, run: windowsFacts(env), probe: async () => 'ECONNREFUSED', running: async () => null, ownGateways: false });
const USED = { trouteai: null, remoteGateways: [], claude: true, tools: [], link: false, dashboard: true, gateways: [] };
const OS_LINE = { id: 'os', label: 'Operating system', status: 'warn', detail: 'a restart is pending', fix: 'Restart the computer when it suits you.', group: 'system' };
const parts = (pc = [OS_LINE]) => ({ pc: async () => pc, skills: async () => ({ user: { installed: [], suggested: [] }, updates: [], checked: true }), workspace: async () => [], units: async () => [], runs: async () => [], uses: async () => USED, routerNow: async () => null });
const claudeSettings = path.join(s.env.CLAUDE_CONFIG_DIR, 'settings.json');

/** The faults: no password, no provider, a settings folder others can read, an address in Claude Code's own settings. */
function plant() {
  fs.rmSync(s.env.HOPRIG_CONFIG_DIR, { recursive: true, force: true });
  fs.mkdirSync(s.env.HOPRIG_CONFIG_DIR, { recursive: true });
  fs.chmodSync(s.env.HOPRIG_CONFIG_DIR, 0o755);
  saveConfig({ server: { port }, addons: closedGateways() });
  fs.chmodSync(s.env.HOPRIG_CONFIG_DIR, 0o755);
  fs.mkdirSync(s.env.CLAUDE_CONFIG_DIR, { recursive: true });
  fs.writeFileSync(claudeSettings, JSON.stringify({ env: { ANTHROPIC_BASE_URL: 'http://127.0.0.1:9/' } }, null, 2));
}

/** Stand-ins for every program and service start; what was asked is in `calls`. */
function standIns(over = {}) {
  const calls = [];
  return {
    calls,
    ops: {
      hop: async (args) => {
        calls.push(['hop', ...args]);
        if (args[0] === 'passwd') saveConfig({ server: { passwordHash: 'scrypt$stand-in' } });
        return { ok: true, said: '' };
      },
      service: async (sub) => (calls.push(['service', sub]), 0),
      serviceRuns: async () => false,
      inside: async () => false,
      quiet: async () => ({ quiet: true, why: '' }),
      sleep: async () => {},
      run: async (argv) => (calls.push(argv), { ok: true, stdout: '', stderr: '' }),
      gateway: { repair: async (kind, arg) => (calls.push(['gw', kind, arg]), { ok: true }), quiet: async () => ({ quiet: true }) },
      ...over,
    },
  };
}

async function run(args, { tty = true, answer = true, pc } = {}) {
  const asked = [];
  const { calls, ops } = standIns();
  let out = '';
  const code = await D.doctor(args, { write: (t) => (out += t), sys, parts: parts(pc), tty, ops, askYes: async (q) => (asked.push(q), answer) });
  return { code, out, asked, calls };
}

test('in a terminal: fixed by itself, ONE question for both "asks once" items, the only-you line, then a look again: exit 0', async () => {
  plant();
  let before = '';
  assert.equal(await D.doctor(['--json', '--offline'], { write: (t) => (before += t), sys, parts: parts(), tty: true }), 1, 'the password is missing: broken before');
  const r = await run(['--offline']);
  assert.equal(r.code, 0, r.out);
  assert.equal(r.asked.length, 1, 'one question for all of them');
  // One fix installs the service and starts the dashboard; the line that names it first asks for it: on Linux without
  // systemd the dashboard's, on macOS and Windows the background service's own.
  const svc = sys.platform === 'linux' ? { label: 'Dashboard', said: /Dashboard: not running/ } : { label: 'Background service', said: /Background service: not installed/ };
  assert.match(r.asked[0], svc.said);
  assert.match(r.asked[0], /Claude Code's own settings/);
  assert.match(r.asked[0], /these 2/);
  assert.match(r.out, /Fixed by itself: Dashboard password: a password was made/);
  assert.match(r.out, /Fixed by itself: Profiles: made the provider "sub"/);
  if (posix) assert.match(r.out, /Fixed by itself: Settings folder: only you can read/);
  assert.match(r.out, /Only you: Operating system: a restart is pending\.\n {4}Restart the computer when it suits you\./);
  assert.match(r.out, new RegExp(`\\nFixed: ${svc.label}: installed and started\\.`), 'a fix said yes to is not "by itself"');
  assert.doesNotMatch(r.out, /Fixed by itself: (Dashboard|Background service|Claude Code's own settings):/);
  assert.deepEqual(r.calls.filter((c) => c[0] === 'hop').map((c) => c.slice(1, 3)), [['passwd', '--generate'], ['service', 'install']], r.out);
  assert.ok(fs.existsSync(path.join(s.env.HOPRIG_CONFIG_DIR, 'profiles', 'sub.env')));
  assert.doesNotMatch(fs.readFileSync(claudeSettings, 'utf8'), /ANTHROPIC_BASE_URL/, r.out);
  if (posix) assert.equal(fs.statSync(s.env.HOPRIG_CONFIG_DIR).mode & 0o777, 0o700);
  assert.match(r.out, /\nNow\n/);
  assert.match(r.out, /Everything needed works\./);
});

test('"no" to the one question: those are left as they are, the rest is still fixed', async () => {
  plant();
  const r = await run(['--offline'], { answer: false });
  assert.equal(r.asked.length, 1);
  assert.ok(!r.calls.some((c) => c[0] === 'hop' && c[1] === 'service'));
  assert.match(fs.readFileSync(claudeSettings, 'utf8'), /ANTHROPIC_BASE_URL/);
  assert.match(r.out, /Fixed by itself: Dashboard password/);
  assert.match(r.out, /Need your yes:/);
});

test('--fix without a terminal: only the "by itself" class, no question, the line for the rest', async () => {
  plant();
  const r = await run(['--fix', '--offline'], { tty: false });
  assert.equal(r.asked.length, 0);
  assert.match(r.out, /Run: hop doctor --fix --yes ownendpoint service-install/);
  assert.match(fs.readFileSync(claudeSettings, 'utf8'), /ANTHROPIC_BASE_URL/);
  assert.match(r.out, /Fixed by itself: Dashboard password/);
  const y = await run(['--fix', '--yes', 'ownendpoint', '--offline'], { tty: false });
  assert.doesNotMatch(fs.readFileSync(claudeSettings, 'utf8'), /ANTHROPIC_BASE_URL/);
  assert.ok(!y.calls.some((c) => c[0] === 'hop' && c[1] === 'service'), 'only the id named');
});

test('a named mend mends only what was named: --yes <id> runs no "by itself" fix it did not name (10 Dec 2026: the router was replaced)', async () => {
  plant();
  const r = await run(['--fix', '--yes', 'ownendpoint', '--offline'], { tty: false });
  assert.doesNotMatch(fs.readFileSync(claudeSettings, 'utf8'), /ANTHROPIC_BASE_URL/, 'the one named is mended');
  assert.ok(!r.calls.some((c) => c[0] === 'hop' && c[1] === 'passwd'), `the password, a "by itself" fix not named, is left: ${JSON.stringify(r.calls)}`);
  if (posix) assert.equal(fs.statSync(s.env.HOPRIG_CONFIG_DIR).mode & 0o777, 0o755, 'the folders were not made private either');
  assert.doesNotMatch(r.out, /Fixed by itself/);
  assert.match(r.out, /\nFixed: /);
});

test('a fix that acts on the dashboard service, a Hoprig unit or a gateway is left when the dashboard runs for another state folder', async () => {
  const ids = ['service-install', 'dashboard-restart', 'unit-restart:hoprig-gateway-x.service', 'gateway-restart:trouteai', 'password'];
  const results = ids.map((id) => ({ id, repair: { id, class: id === 'service-install' ? 'ask' : 'self', when: 'now' } }));
  const shared = (calls) => calls.filter((c) => (c[0] === 'hop' && c[1] === 'service') || c[0] === 'service' || c[0] === 'gw' || c[0] === 'systemctl');
  const other = standIns({ otherDashboard: async () => ({ state: '/elsewhere/state', gone: false }) });
  const out = await F.runFixes(ids, { yes: true, results, ops: other.ops });
  for (const id of ids.slice(0, 4)) assert.match(out.find((x) => x.id === id)?.said || '', /left alone: this computer's dashboard service runs for another Hoprig state folder \(\/elsewhere\/state\)/, id);
  assert.deepEqual(shared(other.calls), [], 'nothing of the running one was touched');
  assert.equal(out.find((x) => x.id === 'password').ok, true, 'a fix of its own folders still runs');
  const own = standIns({ otherDashboard: async () => null });
  await F.runFixes(ids, { yes: true, results, ops: own.ops });
  assert.ok(shared(own.calls).length >= 3, `the dashboard of its own folder: they run (${JSON.stringify(own.calls)})`);
});

test('dashboardOfOther: the folder of the dashboard service\'s main process (systemd MainPID); nothing when none runs or on another system', async () => {
  const run = (out) => async (argv) => (assert.deepEqual(argv, ['systemctl', '--user', 'show', '--property=MainPID', '--value', 'hoprig.service']), { ok: true, stdout: out });
  const seen = [];
  const stateOf = ({ pid }) => (seen.push(pid), { state: '/x/state', gone: false });
  assert.deepEqual(await F.dashboardOfOther({ platform: 'linux', run: run('4242\n'), stateOf }), { state: '/x/state', gone: false });
  assert.deepEqual(seen, [4242]);
  assert.equal(await F.dashboardOfOther({ platform: 'linux', run: run('0\n'), stateOf }), null, 'not running');
  assert.equal(await F.dashboardOfOther({ platform: 'darwin', run: run('4242\n'), stateOf }), null);
  assert.deepEqual(seen, [4242]);
});

test('a line that is still broken after the fixes keeps the exit code 1 (a folded line that fails shows)', async () => {
  plant();
  const r = await run(['--offline'], { pc: [OS_LINE, { id: 'projects', label: 'Projects folder', status: 'fail', detail: 'it is a file, not a folder', fix: 'mv ~/projects ~/projects.old', group: 'projects' }] });
  assert.equal(r.code, 1);
  assert.match(r.out, /Only you: Projects folder: it is a file, not a folder\.\n {4}mv ~\/projects ~\/projects\.old/);
});

test('claude-reinstall installs the version it names, through its operation', async () => {
  const asked = [];
  const { ops } = standIns({ claudeInstall: async (v) => (asked.push(v), { ok: true, version: v }) });
  const results = [{ id: 'claude', status: 'fail', detail: '/x/claude does not run', repair: F.repair('claude-reinstall:2.1.340', 'self', 'now') }];
  const [r] = await F.runFixes(['claude-reinstall:2.1.340'], { results, ops });
  assert.deepEqual([r.ok, asked], [true, ['2.1.340']]);
  assert.equal(typeof F.realOps().claudeInstall, 'function');
});

test('runFixes: only you and information never run; asks once only with a yes; unknown ids are refused', async () => {
  const { calls, ops } = standIns();
  const results = [
    { id: 'a', status: 'warn', repair: F.repair('dashboard-restart', 'owner') },
    { id: 'b', status: 'warn', repair: F.repair('service-install', 'ask', 'quiet') },
    { id: 'c', status: 'info', repair: F.repair('claude-updater-rule', 'info') },
  ];
  const out = await F.runFixes(['dashboard-restart', 'service-install', 'claude-updater-rule', 'rm-rf'], { results, ops });
  assert.deepEqual(out.map((x) => x.ok), [false, false, false, false]);
  assert.match(out.find((x) => x.id === 'rm-rf').said, /not a fix the doctor knows/);
  assert.equal(calls.length, 0);
  await F.runFixes(['service-install'], { results, ops, yes: ['service-install'] });
  assert.deepEqual(calls, [['hop', 'service', 'install']]);
});

test('a fix that restarts the dashboard is never run inside the dashboard\'s own process tree', async () => {
  const { calls, ops } = standIns({ inside: async () => true });
  const results = ['dashboard-restart', 'service-files', 'pty', 'access-local', 'service-start'].map((id) => ({ id, status: 'warn', repair: F.repair(id, 'self', 'now') }));
  const out = await F.runFixes(results.map((c) => c.repair.id), { results, ops });
  assert.ok(out.every((x) => x.handed && !x.ok), JSON.stringify(out));
  assert.match(out[0].said, /Press Fix on Health/);
  assert.equal(calls.length, 0, 'no restart, no service file, no build was started');
  // The real look: no dashboard record in this state folder, so this process is not inside one.
  assert.equal(await F.realOps({ sys }).inside(), false);
});

test('a "quiet" fix waits for a quiet moment: left for later without a terminal, waited for in one', async () => {
  let quiet = false;
  let looks = 0;
  const { calls, ops } = standIns({ quiet: async () => (looks++, looks > 2 && (quiet = true), { quiet, why: '1 chat is working' }) });
  const results = [{ id: 'service-files', status: 'warn', repair: F.repair('service-files', 'self', 'quiet') }];
  const later = await F.runFixes(['service-files'], { results, ops });
  assert.equal(later[0].waits, true);
  assert.match(later[0].said, /quiet moment \(1 chat is working\)/);
  assert.equal(calls.length, 0);
  const lines = [];
  const now = await F.runFixes(['service-files'], { results, ops, wait: true, onLine: (l) => lines.push(l) });
  assert.equal(now[0].ok, true);
  assert.ok(lines.some((l) => /Waiting for a quiet moment: 1 chat is working\. Ctrl\+C stops\./.test(l.said || '')));
  assert.deepEqual(calls, [['hop', 'service', 'install']]);
  const linux = { tmux: true, platform: 'linux' };
  assert.deepEqual(F.dashboardQuiet([{ kind: 'chat', status: 'working' }, { kind: 'session', status: 'idle' }], linux), { quiet: false, why: '1 chat is working' });
  assert.equal(F.dashboardQuiet([{ kind: 'session', status: 'idle' }], { ...linux, tmux: false }).quiet, false, 'without tmux a session is a terminal of the dashboard');
  assert.equal(F.dashboardQuiet([{ kind: 'session', status: 'idle' }], linux).quiet, true);
  // On Windows every session is a terminal of the dashboard, tmux or not: a restart would end it.
  assert.deepEqual(F.dashboardQuiet([{ kind: 'chat', status: 'working' }, { kind: 'session', status: 'idle' }], { tmux: true, platform: 'win32' }), { quiet: false, why: "1 chat is working, 1 session runs in the dashboard's own terminal" });
});

test('the gateway\'s fix ids call the gateway update\'s functions (stand-ins here), one per gateway', async () => {
  const { calls, ops } = standIns();
  // As lane A's checks carry them: the object in a field, not in the id.
  const lines = [
    { id: 'gateway-trouteai-files', status: 'fail', repair: { id: 'gateway-restart-quiet', class: 'self', when: 'quiet', gateway: 'trouteai' } },
    { id: 'gateway-other-files', status: 'fail', repair: { id: 'gateway-restart-quiet', class: 'self', when: 'quiet', gateway: 'other' } },
    { id: 'gateway-trouteai-copy', status: 'fail', repair: { id: 'gateway-install-pin', class: 'self', when: 'now', gateway: 'trouteai' } },
    { id: 'gateway-trouteai-other-trouteai.service', status: 'fail', repair: { id: 'gateway-disable-other', class: 'ask', when: 'now', unit: 'trouteai.service', gateway: 'trouteai' } },
  ];
  const results = F.withRepairs(lines);
  assert.deepEqual(results.map((c) => c.repair.id), ['gateway-restart-quiet:trouteai', 'gateway-restart-quiet:other', 'gateway-install-pin:trouteai', 'gateway-disable-other:trouteai.service']);
  assert.equal(F.fixPlan(results).self.length, 3, 'two gateways: two fixes');
  assert.equal(F.fixPlan(results).ask.length, 1);
  const out = await F.runFixes(results.map((c) => c.repair.id), { results, ops, yes: true, wait: true });
  assert.ok(out.every((x) => x.ok), JSON.stringify(out));
  assert.deepEqual(calls, [['gw', 'gateway-restart-quiet', 'trouteai'], ['gw', 'gateway-restart-quiet', 'other'], ['gw', 'gateway-install-pin', 'trouteai'], ['gw', 'gateway-disable-other', 'trouteai.service']]);
  // Without a terminal a quiet gateway fix runs only when that gateway is quiet now.
  const busy = standIns({ gateway: { repair: async (k, a) => (busy.calls.push([k, a]), { ok: true }), quiet: async () => ({ quiet: false, why: '1 request in flight' }) } });
  const later = await F.runFixes(['gateway-restart-quiet:trouteai'], { results, ops: busy.ops });
  assert.equal(later[0].waits, true);
  assert.match(later[0].said, /quiet moment of the gateway \(1 request in flight\)/);
  assert.equal(busy.calls.length, 0);
  // A line of today's gateway checks that carries no repair of its own gets the same ids.
  assert.deepEqual(F.repairOf({ id: 'gateway-trouteai', status: 'fail', detail: 'listens on port 20128 beyond this computer', fix: 'hoprig addons stop trouteai && hoprig addons start trouteai' }), F.repair('gateway-restart-quiet:trouteai', 'self', 'quiet'));
  assert.deepEqual(F.repairOf({ id: 'gateway-trouteai-copy', status: 'fail', detail: 'damaged', fix: 'hoprig addons install trouteai' }), F.repair('gateway-install-pin:trouteai', 'self', 'now'));
  assert.equal(F.repairOf({ id: 'gateway-trouteai-data', status: 'fail', detail: 'x belongs to root', fix: 'sudo chown -R "$USER" x' }).class, 'owner');
  assert.equal(F.repairOf({ id: 'gateway-trouteai-health', status: 'warn', detail: 'its port answers but its health route does not say it is ready', fix: 'wait' }).id, 'gateway-restart:trouteai');
  // A Hoprig without the gateway update: the real ops say so instead of failing.
  const real = await F.realOps({ sys }).gateway.quiet('trouteai');
  assert.equal(typeof real.quiet, 'boolean');
});

test('the dashboard is restarted once per run: the build of the terminal module and a plain restart wait for the service fix', async () => {
  const { calls, ops } = standIns({ ptyWorks: async () => ({ ok: true }), serviceRuns: async () => true });
  const ids = ['dashboard-restart', 'pty', 'password', 'service-files'];
  assert.deepEqual(F.fixOrder(ids), ['password', 'pty', 'service-files', 'dashboard-restart']);
  const results = ids.map((id) => ({ id, status: 'warn', repair: F.repair(id, 'self', 'now') }));
  const out = await F.runFixes(ids, { results, ops, sys: { platform: process.platform, env: process.env } });
  assert.ok(out.every((x) => x.ok), JSON.stringify(out));
  assert.match(out.find((x) => x.id === 'pty').said, /loads it at its restart below/);
  assert.equal(out.find((x) => x.id === 'dashboard-restart').said, 'restarted above');
  assert.equal(calls.filter((c) => c[0] === 'service' || (c[0] === 'hop' && c[1] === 'service')).length, 1, JSON.stringify(calls));
  // Alone, the build restarts the dashboard itself.
  const one = standIns({ ptyWorks: async () => ({ ok: true }), serviceRuns: async () => true });
  const r = await F.runFixes(['pty'], { results, ops: one.ops, sys: { platform: process.platform, env: process.env } });
  assert.match(r[0].said, /restarted to load it/);
  assert.deepEqual(one.calls.filter((c) => c[0] === 'service'), [['service', 'restart']]);
  // A chat that started working during the build (up to 10 minutes): no restart now.
  let looks = 0;
  const later = standIns({ ptyWorks: async () => ({ ok: true }), serviceRuns: async () => true, quiet: async () => (++looks === 1 ? { quiet: true, why: '' } : { quiet: false, why: '1 chat is working' }) });
  const q = await F.runFixes(['pty'], { results: [{ id: 'pty', status: 'warn', repair: F.repair('pty', 'self', 'quiet') }], ops: later.ops, sys: { platform: process.platform, env: process.env } });
  assert.equal(q[0].said, 'built; the dashboard loads it at its next restart (not restarted now: 1 chat is working)');
  assert.deepEqual(later.calls.filter((c) => c[0] === 'service'), [], 'not restarted');
});

test('every check carries repair: { id, class, when } (null when it is fine), and only Hoprig\'s own units are restarted', async () => {
  plant();
  const O = await import('../../src/setup/overview.mjs');
  const list = await O.overview({ sys, offline: true, parts: parts() });
  for (const c of list) {
    assert.ok('repair' in c, c.id);
    if (c.status === 'ok') assert.equal(c.repair, null, c.id);
    if (c.repair) {
      assert.ok(F.CLASSES.includes(c.repair.class), `${c.id}: ${c.repair.class}`);
      assert.ok([null, 'now', 'quiet'].includes(c.repair.when), c.id);
    }
  }
  assert.equal(F.repairOf({ id: 'unit:hoprig-backup.service', status: 'warn', detail: 'failed', fix: 'x' }).id, 'unit-restart:hoprig-backup.service');
  assert.equal(F.repairOf({ id: 'unit:mysql.service', status: 'warn', detail: 'failed', fix: 'x' }).class, 'owner');
  const { ops } = standIns();
  const r = await F.runFixes(['unit-restart:mysql.service'], { results: [{ id: 'u', repair: F.repair('unit-restart:mysql.service', 'self', 'now') }], ops });
  assert.equal(r[0].ok, false);
});
