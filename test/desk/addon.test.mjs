// Desk as an add-on (src/addons/desk.mjs): the install from Desk's exact lock with a stand-in npm, the start under
// Node's permission model with a stand-in spawn or a stand-in service manager, the stop, Desk's name on the public link,
// Open Desk's ticket and the relink after a restore. Nothing real is started: every program goes through a stand-in.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { test } from 'node:test';

const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hoprig-desk-addon-')));
const home = path.join(tmp, 'h');
Object.assign(process.env, { HOME: home, USERPROFILE: home, HOPRIG_CONFIG_DIR: path.join(home, 'cfg'), HOPRIG_STATE_DIR: path.join(home, 'st'), HOPRIG_TOOLS_DIR: path.join(home, 'tools') });
delete process.env.XDG_CONFIG_HOME;
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

const A = await import('../../src/addons/desk.mjs');
const P = await import('../../src/desk/paths.mjs');
const D = await import('../../src/desk/deps.mjs');
const S = await import('../../src/addons/gatewayservice.mjs');
const { loadConfig, saveConfig } = await import('../../src/config.mjs');
const { listWorkTokens, revokeWorkToken } = await import('../../src/work/access.mjs');
const { isSecretVar } = await import('../../src/secretenv.mjs');
const { addons: ADDONS } = { addons: (await import('../../src/addons/index.mjs')).allAddons() };

const lock = JSON.parse(fs.readFileSync(path.join(D.depsSource(), 'package-lock.json'), 'utf8'));
/** A stand-in npm ci: lays out every package of the lock at its version, as npm would. */
const fakeNpm = (calls, { ok = true } = {}) => async (argv, o) => {
  calls.push({ argv, env: o.env, cwd: o.cwd, home: o.env.HOME, homeThere: fs.existsSync(o.env.HOME) });
  if (!ok) return { ok: false, code: 1, output: 'npm ERR!' };
  for (const [rel, e] of Object.entries(lock.packages)) {
    if (!rel.startsWith('node_modules/') || e.optional || e.peer) continue;
    fs.mkdirSync(path.join(o.cwd, rel), { recursive: true });
    fs.writeFileSync(path.join(o.cwd, rel, 'package.json'), JSON.stringify({ name: rel.split('node_modules/').pop(), version: e.version }));
  }
  return { ok: true, code: 0, output: '' };
};
/** A stand-in of Inbox's local socket: answers once `up()` says Inbox runs. */
function fakeCall(state) {
  return async (route, body, o) => {
    state.calls.push({ route, body, key: o.key, socket: o.socket });
    if (!state.up) throw Object.assign(new Error('ECONNREFUSED'), { code: 'ECONNREFUSED' });
    if (route === 'GET /local/status') return { schema: 1, numbers: [{ id: 'n_abcd1', kind: 'qr', label: 'Shop', state: 'open' }], waiting: 3, rulesToApprove: 1, tokenEnds: [] };
    if (route === 'POST /local/ticket') return { ticket: 'T'.repeat(43), expiresAt: Date.now() + 60_000 };
    if (route === 'POST /local/restored') return { relink: 1 };
    throw new Error(`unexpected ${route}`);
  };
}
const noLink = { linkOn: () => ({ on: false, kind: 'temporary' }), fixed: () => ({}), temporary: () => null };
const reset = () => {
  for (const d of [P.deskKeyDir(), P.deskDataDir(), P.deskToolsDir()]) fs.rmSync(d, { recursive: true, force: true });
  fs.rmSync(path.join(process.env.HOPRIG_CONFIG_DIR, 'config.json'), { force: true });
  fs.rmSync(path.join(home, '.config'), { recursive: true, force: true });
  fs.rmSync(A.runFile(), { force: true });
};

test('Inbox is one add-on of the list, off and not installed until the owner turns it on', async () => {
  reset();
  assert.ok(ADDONS.some((a) => a.id === 'desk'), 'listed beside the gateways and the public link');
  const d = A.makeDesk({ call: fakeCall({ up: false, calls: [] }), link: noLink, asService: () => false });
  const st = await d.status();
  assert.deepEqual({ installed: st.installed, running: st.running, on: st.on, url: st.url }, { installed: false, running: false, on: false, url: null });
  assert.equal(d.ownerPress, true, 'install, start and stop are the owner\'s own press');
  assert.deepEqual(A.deskSettings(), { on: false, port: 7436, restored: false });
  assert.equal(fs.existsSync(P.deskToolsDir()), false, 'no library before Turn on');
});

test('install: npm ci from the exact lock with no script, a throwaway HOME, no secret; then it is exactly the lock', async () => {
  reset();
  process.env.ANTHROPIC_API_KEY = ['sk-ant-', 'api03-', 'x'.repeat(20)].join('');
  try {
    const calls = [];
    const d = A.makeDesk({ run: fakeNpm(calls), link: noLink });
    const lines = [];
    const r = await d.install({ onLine: (l) => lines.push(l) });
    assert.equal(r.ok, true, lines.join('\n'));
    assert.equal(calls.length, 1);
    const [{ argv, env, cwd, home: h, homeThere }] = calls;
    assert.equal(cwd, P.deskToolsDir());
    assert.ok(argv.includes('ci') && argv.includes('--ignore-scripts') && argv.includes('--omit=dev'), argv.join(' '));
    assert.ok(!argv.includes('install'), 'never an install that could take another version');
    assert.ok(h.startsWith(P.deskToolsDir() + path.sep) && homeThere, 'npm ran with a throwaway HOME inside the tools folder');
    assert.equal(fs.existsSync(h), false, 'the throwaway HOME is gone after');
    assert.deepEqual(Object.keys(env).filter((k) => isSecretVar(k) || /ANTHROPIC/.test(k)), [], 'no secret reaches npm');
    assert.equal(D.installed().ok, true);
    for (const f of ['package.json', 'package-lock.json']) assert.equal(fs.readFileSync(path.join(P.deskToolsDir(), f), 'utf8'), fs.readFileSync(path.join(D.depsSource(), f), 'utf8'), f);
    assert.equal((await d.status()).installed, true);
  } finally {
    delete process.env.ANTHROPIC_API_KEY;
  }
});

test('an install npm did not finish, or that is not the lock, is not installed', async () => {
  reset();
  const d = A.makeDesk({ run: fakeNpm([], { ok: false }), link: noLink });
  const r = await d.install();
  assert.equal(r.ok, false);
  assert.match(r.error, /not installed/);
  const half = A.makeDesk({ run: async () => ({ ok: true }), link: noLink });
  const h = await half.install();
  assert.equal(h.ok, false);
  assert.match(h.error, /is missing/);
});

test('start without its libraries is refused; with them Inbox starts as a child: both folders first, the local key, no provider key', async () => {
  reset();
  const state = { up: false, calls: [] };
  const spawned = [];
  const spawn = (cmd, args, o) => {
    spawned.push({ cmd, args, o, dirs: [P.deskKeyDir(), P.deskDataDir()].map((x) => fs.existsSync(x)) });
    state.up = true;
    return { pid: 424242, unref() {}, on() {} };
  };
  const d = A.makeDesk({ run: fakeNpm([]), call: fakeCall(state), spawn, link: noLink, asService: () => false, startWaitMs: 2000 });
  const no = await d.start();
  assert.equal(no.ok, false);
  assert.match(no.error, /not installed/);
  assert.equal(spawned.length, 0);
  await d.install();
  process.env.OPENAI_API_KEY = ['sk-', 'proj-', 'y'.repeat(20)].join('');
  try {
    const r = await d.start();
    assert.equal(r.ok, true, r.error);
  } finally {
    delete process.env.OPENAI_API_KEY;
  }
  assert.equal(spawned.length, 1);
  const [{ cmd, args, o, dirs }] = spawned;
  assert.deepEqual(dirs, [true, true], 'both Inbox folders were there before the process started');
  if (process.platform !== 'win32') for (const x of [P.deskKeyDir(), P.deskDataDir()]) assert.equal(fs.statSync(x).mode & 0o777, 0o700, x);
  assert.equal(cmd, process.execPath);
  assert.equal(args[0], '--permission');
  assert.ok(args.includes(`--allow-fs-write=${fs.realpathSync(P.deskKeyDir())}`) && args.includes(`--allow-fs-write=${fs.realpathSync(P.deskDataDir())}`));
  assert.deepEqual(args.slice(-4), [path.join(D.installDir(), 'src', 'desk', 'cli.mjs'), 'serve', '--port', '7436']);
  assert.match(o.env.HOPRIG_DESK_DASHBOARD, /^http:\/\/127\.0\.0\.1:\d+\/$/);
  assert.equal(o.env.HOPRIG_DESK_PORT, '7436');
  assert.equal(o.env.HOPRIG_STATE_DIR, process.env.HOPRIG_STATE_DIR);
  assert.deepEqual(Object.keys(o.env).filter((k) => isSecretVar(k) || /API_KEY|TOKEN/.test(k)), [], 'Inbox gets no provider key and no token');
  assert.ok(Object.keys(o.env).every((k) => k.startsWith('HOPRIG_') || /^(PATH|HOME|USERPROFILE|APPDATA|LOCALAPPDATA|SystemRoot|SYSTEMROOT|windir|TEMP|TMP|TMPDIR|LANG|LC_\w+|TZ|XDG_\w+)$/.test(k)), Object.keys(o.env).join(' '));
  assert.ok(fs.existsSync(P.localKeyFile()), 'the local key is made at Turn on');
  assert.equal(state.calls.at(-1).key, fs.readFileSync(P.localKeyFile(), 'utf8').trim());
  assert.equal(A.deskSettings().on, true);
  assert.equal(listWorkTokens().filter((t) => t.name === 'Desk').length, 1, 'Desk\'s Work token');
  const st = await d.status();
  assert.deepEqual({ running: st.running, waiting: st.waiting, rulesToApprove: st.rulesToApprove, numbers: st.numbers }, { running: true, waiting: 3, rulesToApprove: 1, numbers: 1 });
  assert.deepEqual(JSON.parse(fs.readFileSync(A.runFile(), 'utf8')).pid, 424242);

  // A second start while it answers starts nothing; the Work token is not made twice.
  const again = await d.start();
  assert.equal(again.already, true);
  assert.equal(spawned.length, 1);
  assert.equal(listWorkTokens().filter((t) => t.name === 'Desk').length, 1);

  // Turn off: the process it started ends (its group), the setting goes off, the data stays.
  const killed = [];
  const off = A.makeDesk({ call: fakeCall(state), link: noLink, asService: () => false, owned: (rec) => rec.pid === 424242, kill: (pid) => killed.push(pid) });
  fs.writeFileSync(path.join(P.deskDataDir(), 'desk.sqlite'), 'store');
  const s = await off.stop();
  assert.equal(s.ok, true);
  assert.deepEqual(killed, [424242]);
  assert.equal(A.deskSettings().on, false);
  assert.equal(fs.existsSync(A.runFile()), false);
  assert.equal(fs.existsSync(path.join(P.deskDataDir(), 'desk.sqlite')), true, 'its data stays');
  assert.ok(fs.existsSync(P.localKeyFile()), 'and its keys');
});

test('on Windows too Inbox starts detached: started by `hoprig desk on` (a command that ends) it outlives the command', async () => {
  // Windows puts a child that is not detached in a job object of its parent that kills it when the parent ends
  // (libuv uv_spawn): Desk would die the moment `hoprig desk on` or a restore from a terminal returned.
  reset();
  const state = { up: false, calls: [] };
  const spawned = [];
  const spawn = (cmd, args, o) => {
    spawned.push(o);
    state.up = true;
    return { pid: 424243, unref() {}, on() {} };
  };
  const d = A.makeDesk({ platform: 'win32', run: fakeNpm([]), call: fakeCall(state), spawn, link: noLink, asService: () => false, startWaitMs: 2000, workToken: () => 'w' });
  await d.install();
  const r = await d.start();
  assert.equal(r.ok, true, r.error);
  assert.equal(spawned.length, 1);
  assert.equal(spawned[0].detached, true, 'detached on Windows');
  assert.equal(spawned[0].windowsHide, true, 'and no window');
  const killed = [];
  const off = A.makeDesk({ platform: 'win32', call: fakeCall(state), link: noLink, asService: () => false, owned: (rec) => rec.pid === 424243, kill: (pid) => killed.push(pid) });
  assert.equal((await off.stop()).ok, true);
  assert.deepEqual(killed, [424243], 'Turn off still ends it');
});

test('a process that is not the one Inbox started is never signalled', async () => {
  reset();
  fs.mkdirSync(path.dirname(A.runFile()), { recursive: true });
  fs.writeFileSync(A.runFile(), JSON.stringify({ pid: 999999, proc: 'L:x:1' }));
  const killed = [];
  const d = A.makeDesk({ call: fakeCall({ up: false, calls: [] }), link: noLink, asService: () => false, owned: () => false, kill: (pid) => killed.push(pid) });
  await d.stop();
  assert.deepEqual(killed, []);
});

test('with the dashboard as a service, Inbox is hoprig-desk.service: the file shown, its flags, no key; Turn off removes it', { skip: process.platform === 'win32' && 'no user service on Windows' }, async () => {
  reset();
  const state = { up: false, calls: [] };
  const svc = [];
  const run = async (argv) => {
    svc.push(argv.join(' '));
    if (argv.includes('enable')) state.up = true;
    return { ok: true, stdout: argv.includes('is-active') ? 'inactive\n' : '', stderr: '' };
  };
  const d = A.makeDesk({ run: fakeNpm([]), svc: run, call: fakeCall(state), link: noLink, platform: 'linux', asService: () => true, startWaitMs: 2000 });
  await d.install();
  const r = await d.start();
  assert.equal(r.ok, true, r.error);
  const file = path.join(home, '.config', 'systemd', 'user', 'hoprig-desk.service');
  const text = fs.readFileSync(file, 'utf8');
  assert.match(text, /^# Written by hoprig \(Settings → Add-ons → Inbox\)/i);
  assert.match(text, /^Description=Inbox \(set up by hoprig\)$/im);
  assert.match(text, /^ExecStart="[^"]+" "--permission" /m);
  assert.match(text, /desk[/\\]cli\.mjs" "serve" "--port" "7436"$/m);
  assert.match(text, /^Environment="HOPRIG_DESK_DASHBOARD=http:\/\/127\.0\.0\.1:\d+\/"$/m);
  assert.match(text, /^ExecCondition=/m, 'a start is skipped while something answers on Inbox\'s port');
  assert.doesNotMatch(text, /API_KEY|TOKEN=/);
  assert.ok(svc.includes('systemctl --user enable --now hoprig-desk.service'), svc.join('\n'));
  const s = await d.stop();
  assert.equal(s.ok, true, s.error);
  assert.ok(svc.includes('systemctl --user disable --now hoprig-desk.service'));
  assert.equal(fs.existsSync(file), false);
});

test('the service names: a gateway keeps its own, Inbox has its plain id', () => {
  assert.equal(S.unitName('trouteai'), 'hoprig-gateway-trouteai.service');
  assert.equal(S.agentLabel('trouteai'), 'local.hoprig.gateway.trouteai');
  assert.equal(S.unitName('desk', true), 'hoprig-desk.service');
  assert.equal(S.agentLabel('desk', true), 'local.hoprig.desk');
  const plan = S.removalPlan('desk', 'Inbox', { platform: 'darwin', home, uid: 501, own: true });
  assert.equal(plan.file, path.join(home, 'Library', 'LaunchAgents', 'local.hoprig.desk.plist'));
});

test('Inbox\'s name on the Custom address: one entry, made at Turn on and taken out at Turn off', async () => {
  reset();
  const state = { up: true, calls: [] };
  const steps = [];
  let fixed = { mode: 'named', hostname: 'pc.example.com', extra: [] };
  const link = {
    linkOn: () => ({ on: true, kind: 'custom' }),
    fixed: () => fixed,
    temporary: () => null,
    step: async (name, body, o) => {
      steps.push({ name, body, internal: o.internal });
      if (name === 'add-service') fixed = { ...fixed, extra: [{ hostname: body.hostname, port: body.port, url: `https://${body.hostname}`, addon: 'desk' }] };
      if (name === 'remove-service') fixed = { ...fixed, extra: [] };
      return { ok: true };
    },
  };
  const d = A.makeDesk({ run: fakeNpm([]), call: fakeCall(state), link, asService: () => false });
  await d.install();
  makeKey();
  const r = await d.start();
  assert.equal(r.ok, true, r.error);
  assert.equal(r.url, 'https://pc-desk.example.com');
  assert.deepEqual(steps, [{ name: 'add-service', body: { port: 7436, hostname: 'pc-desk.example.com', confirmed: true }, internal: 'desk' }]);
  assert.deepEqual(d.address(), { url: 'https://pc-desk.example.com', kind: 'custom' });
  await d.start();
  assert.equal(steps.length, 1, 'never a second entry');
  await A.makeDesk({ call: fakeCall(state), link, asService: () => false, owned: () => false }).stop();
  assert.deepEqual(steps.at(-1), { name: 'remove-service', body: { hostname: 'pc-desk.example.com' }, internal: 'desk' });
  assert.equal(A.deskName('example.com'), 'desk.example.com');
  assert.equal(A.deskName('a.b.example.com'), 'a-desk.b.example.com');
  assert.equal(A.deskName('localhost'), null);
});

test('with the Temporary link Inbox gets the second temporary address; with none it is this computer only', async () => {
  reset();
  const state = { up: true, calls: [] };
  const asked = [];
  let temp = null;
  const link = { linkOn: () => ({ on: true, kind: 'temporary' }), fixed: () => ({}), temporary: () => temp, temporaryStep: async (name, body) => { asked.push({ name, body }); temp = { port: body.port, url: 'https://abc-def.trycloudflare.com' }; return { ok: true, url: temp.url }; } };
  const d = A.makeDesk({ run: fakeNpm([]), call: fakeCall(state), link, asService: () => false });
  await d.install();
  makeKey();
  const r = await d.start();
  assert.equal(r.url, 'https://abc-def.trycloudflare.com');
  assert.deepEqual(asked, [{ name: 'add-service', body: { port: 7436, confirmed: true } }]);
  assert.deepEqual(A.deskAddress({ fixed: () => ({}), temporary: () => null }), { kind: 'none' });
});

test('Open Inbox: a one-use ticket in the address\'s #fragment; refused while Inbox is off', async () => {
  reset();
  const state = { up: false, calls: [] };
  const d = A.makeDesk({ call: fakeCall(state), link: { ...noLink, fixed: () => ({ mode: 'named', extra: [{ hostname: 'pc-desk.example.com', url: 'https://pc-desk.example.com', addon: 'desk' }] }) } });
  assert.equal((await d.openUrl()).ok, false, 'no local key: Inbox was never turned on');
  makeKey();
  assert.equal((await d.openUrl()).ok, false, 'Inbox does not answer');
  state.up = true;
  const r = await d.openUrl();
  assert.equal(r.ok, true);
  assert.equal(r.url, `https://pc-desk.example.com/#signin=${'T'.repeat(43)}`);
  const local = await A.makeDesk({ call: fakeCall(state), link: noLink }).openUrl();
  assert.equal(local.url, `http://127.0.0.1:7436/#signin=${'T'.repeat(43)}`);
  assert.equal(local.local, true);
});

test('after a restore, the next start asks Inbox to mark every QR number for a new link, once', async () => {
  reset();
  const state = { up: true, calls: [] };
  const d = A.makeDesk({ run: fakeNpm([]), call: fakeCall(state), link: noLink, asService: () => false });
  await d.install();
  makeKey();
  A.markRestored();
  assert.equal(A.deskSettings().restored, true);
  await d.start();
  assert.ok(state.calls.some((c) => c.route === 'POST /local/restored'));
  assert.equal(A.deskSettings().restored, false);
  state.calls.length = 0;
  await d.start();
  assert.ok(!state.calls.some((c) => c.route === 'POST /local/restored'));
});

test('the dashboard starts: an Inbox that is on, installed and not a service starts with it; one that is off does not', async () => {
  reset();
  const state = { up: false, calls: [] };
  const spawned = [];
  const spawn = () => {
    spawned.push(1);
    state.up = true;
    return { pid: 4242, unref() {}, on() {} };
  };
  const d = A.makeDesk({ run: fakeNpm([]), call: fakeCall(state), spawn, link: noLink, asService: () => false, startWaitMs: 2000 });
  await d.install();
  await d.attach();
  assert.equal(spawned.length, 0, 'off: nothing starts');
  saveConfig({ desk: { on: true, port: 7436 } });
  await d.attach();
  assert.equal(spawned.length, 1);
  assert.equal(loadConfig().desk.on, true);
  // Its Work token, revoked by the owner, comes back only with his next Turn on.
  revokeWorkToken('Desk');
  assert.equal(listWorkTokens().filter((t) => t.name === 'Desk').length, 0);
});

function makeKey() {
  fs.mkdirSync(P.deskKeyDir(), { recursive: true, mode: 0o700 });
  fs.writeFileSync(P.localKeyFile(), `${'k'.repeat(43)}\n`, { mode: 0o600 });
}

test('a stop waits until Inbox has ended (a restore must not replace its store while it writes); past the bound it is killed', async (t) => {
  reset();
  fs.mkdirSync(path.dirname(A.runFile()), { recursive: true });
  // A real process that takes 600 ms to end after its signal, as Desk closes its stores.
  const { spawn } = await import('node:child_process');
  const c = spawn(process.execPath, ['-e', "process.on('SIGTERM',()=>setTimeout(()=>process.exit(0),600));setInterval(()=>{},1000)"], { detached: process.platform !== 'win32', stdio: 'ignore' });
  t.after(() => {
    try {
      process.kill(c.pid, 'SIGKILL');
    } catch {
      /* ended */
    }
  });
  await new Promise((r) => setTimeout(r, 300));
  fs.writeFileSync(A.runFile(), JSON.stringify({ pid: c.pid, proc: 'x' }));
  let gone = false;
  c.on('exit', () => (gone = true));
  const d = A.makeDesk({ call: fakeCall({ up: false, calls: [] }), link: noLink, asService: () => false, owned: () => true });
  const s = await d.stop();
  assert.equal(s.ok, true, s.error);
  await new Promise((r) => setImmediate(r));
  assert.equal(gone, true, 'the stop came back only after the process had ended');
  assert.equal(fs.existsSync(A.runFile()), false);

  // One that does not end within the bound gets SIGKILL; one that outlives that too: the stop says so, its record stays.
  // Linux and macOS ask a signal 0, Windows waits on the process (both answer "still runs" here).
  for (const platform of ['linux', 'win32']) {
    fs.writeFileSync(A.runFile(), JSON.stringify({ pid: 999998, proc: 'x' }));
    const sent = [];
    const stuck = A.makeDesk({ platform, call: fakeCall({ up: false, calls: [] }), link: noLink, asService: () => false, owned: () => true, kill: (pid, sig = 'SIGTERM') => sent.push(sig), alive: () => true, waitExit: async (pid, ms) => (await new Promise((r) => setTimeout(r, ms)), false), endWaitMs: 300 });
    const no = await stuck.stop();
    assert.equal(no.ok, false, platform);
    assert.match(no.error, /did not end/);
    assert.deepEqual(sent, ['SIGTERM', 'SIGKILL'], platform);
    assert.equal(fs.existsSync(A.runFile()), true, 'kept, so the next stop finds it again');
    fs.rmSync(A.runFile(), { force: true });
  }
});

// Windows' own answers, on every system: a signal there is TerminateProcess, which returns before the process has
// ended, and a signal 0 says "gone" as soon as the exit code is set (libuv uv__kill), while the process may still hold
// desk.sqlite. Only the process object's signal says it has ended: its exit event for the Desk this dashboard started,
// a wait on its handle (winWaitExit) for one it did not.
test('on Windows a stop waits for the process itself, not for a signal 0 that says gone before the end', async () => {
  const END = 600;
  // A Desk this dashboard did not start (a restore from a terminal): ended by its pid.
  reset();
  fs.mkdirSync(path.dirname(A.runFile()), { recursive: true });
  fs.writeFileSync(A.runFile(), JSON.stringify({ pid: 999996, proc: 'x' }));
  let endsAt = Infinity;
  const waits = [];
  const waitExit = async (pid, ms) => {
    waits.push(pid);
    const left = endsAt - Date.now();
    await new Promise((r) => setTimeout(r, Math.max(0, Math.min(left, ms))));
    return left <= ms;
  };
  const byPid = A.makeDesk({ platform: 'win32', call: fakeCall({ up: false, calls: [] }), link: noLink, asService: () => false, owned: () => true, kill: () => (endsAt = Date.now() + END), alive: () => false, waitExit });
  let s = await byPid.stop();
  assert.equal(s.ok, true, s.error);
  assert.ok(Date.now() >= endsAt, `came back ${endsAt - Date.now()} ms before the end`);
  assert.deepEqual(waits, [999996]);
  assert.equal(fs.existsSync(A.runFile()), false);

  // The Desk this dashboard started: its own exit event, which comes when the process has ended.
  reset();
  const { EventEmitter } = await import('node:events');
  const state = { up: false, calls: [] };
  const c = Object.assign(new EventEmitter(), { pid: 999995, exitCode: null, signalCode: null, unref() {} });
  let exited = false;
  const kill = () =>
    setTimeout(() => {
      state.up = false;
      c.exitCode = 1;
      exited = true;
      c.emit('exit', 1, null);
    }, END);
  const own = A.makeDesk({ platform: 'win32', run: fakeNpm([]), call: fakeCall(state), spawn: () => ((state.up = true), c), link: noLink, asService: () => false, startWaitMs: 2000, owned: () => true, kill, alive: () => false });
  await own.install();
  assert.equal((await own.start()).ok, true);
  s = await own.stop();
  assert.equal(s.ok, true, s.error);
  assert.equal(exited, true, 'the stop came back only after the exit event');
  // Ended already: no wait at all.
  assert.equal(await A.winWaitExit(999995, 5000, c), true);
});

test('winWaitExit: one PowerShell call that waits on the process; no answer is no answer, never an end', async () => {
  const calls = [];
  const run = (answer) => async (argv, o) => (calls.push({ argv, o }), { ok: true, stdout: answer });
  assert.equal(await A.winWaitExit(4321, 3000, null, { run: run('ended\r\n') }), true);
  assert.equal(await A.winWaitExit(4321, 3000, null, { run: run('gone\r\n') }), true);
  assert.equal(await A.winWaitExit(4321, 3000, null, { run: run('running\r\n') }), false);
  assert.equal(await A.winWaitExit(4321, 3000, null, { run: run('') }), null);
  assert.equal(await A.winWaitExit(4321, 3000, null, { run: async () => ({ ok: false, stdout: '', error: 'ENOENT' }) }), null);
  const { argv, o } = calls[0];
  assert.equal(argv[0], 'powershell.exe');
  assert.equal(argv.at(-2), '-EncodedCommand');
  const script = Buffer.from(argv.at(-1), 'base64').toString('utf16le');
  assert.equal(script, A.winWaitScript(4321, 3000));
  assert.match(script, /GetProcessById\(4321\)/);
  assert.match(script, /WaitForExit\(3000\)/);
  assert.ok(o.timeout > 3000, 'the call outlives its own wait');
  for (const bad of [0, 4, -1, 1.5, '12']) assert.throws(() => A.winWaitScript(bad, 1000));
  assert.throws(() => A.winWaitScript(4321, -1));
});

test('pause (a restore): Inbox stops without the owner\'s setting, its service file or its name changed, and start brings it back', async () => {
  reset();
  const state = { up: false, calls: [] };
  const spawned = [];
  const spawn = () => {
    spawned.push(1);
    state.up = true;
    return { pid: 999997, unref() {}, on() {} };
  };
  const killed = [];
  const d = A.makeDesk({ run: fakeNpm([]), call: fakeCall(state), spawn, link: noLink, asService: () => false, startWaitMs: 2000, owned: () => true, kill: (pid) => ((state.up = false), killed.push(pid)), alive: () => false });
  await d.install();
  assert.equal((await d.start()).ok, true);
  const p = await d.pause();
  assert.equal(p.ok, true, p.error);
  assert.deepEqual(killed, [999997]);
  assert.equal(A.deskSettings().on, true, 'the owner\'s setting stays on');
  assert.equal((await d.start()).ok, true);
  assert.equal(spawned.length, 2, 'started again');
  // The dashboard's next start brings back a Desk whose start after a restore failed: it is still on.
  state.up = false;
  await d.pause();
  await d.attach();
  assert.equal(spawned.length, 3);
});

test('pause of Inbox as a service stops the unit and leaves its file and its enable', { skip: process.platform === 'win32' && 'no user service on Windows' }, async () => {
  reset();
  const state = { up: false, calls: [] };
  const svc = [];
  const run = async (argv) => {
    svc.push(argv.join(' '));
    if (argv.includes('enable') || (argv.includes('start') && !argv.includes('kickstart'))) state.up = true;
    if (argv.includes('stop')) state.up = false;
    return { ok: true, stdout: argv.includes('is-active') ? (state.up ? 'active\n' : 'inactive\n') : argv.includes('is-enabled') ? 'enabled\n' : '', stderr: '' };
  };
  const d = A.makeDesk({ run: fakeNpm([]), svc: run, call: fakeCall(state), link: noLink, platform: 'linux', asService: () => true, startWaitMs: 2000 });
  await d.install();
  assert.equal((await d.start()).ok, true);
  const file = path.join(home, '.config', 'systemd', 'user', 'hoprig-desk.service');
  svc.length = 0;
  const p = await d.pause();
  assert.equal(p.ok, true, p.error);
  assert.ok(svc.includes('systemctl --user stop hoprig-desk.service'), svc.join('\n'));
  assert.ok(!svc.some((l) => l.includes('disable')), svc.join('\n'));
  assert.equal(fs.existsSync(file), true, 'its file stays');
  assert.equal(A.deskSettings().on, true);
  assert.equal((await d.start()).ok, true, 'and it starts again');
  assert.equal(state.up, true);
});

test('Inbox is told the computer name the dashboard shows (HOPRIG_HOSTNAME), as a child and as a service', () => {
  const base = { HOPRIG_HOSTNAME: 'shop-workstation', HOPRIG_STATE_DIR: '/x' };
  assert.equal(A.deskEnv(base, { dashboard: 7433, port: 7436 }).HOPRIG_HOSTNAME, 'shop-workstation');
  assert.equal(A.deskEnv(base, { dashboard: 7433, port: 7436, full: false }).HOPRIG_HOSTNAME, 'shop-workstation');
  assert.equal('HOPRIG_HOSTNAME' in A.deskEnv({ LANG: 'C.UTF-8' }, { dashboard: 7433, port: 7436 }), false, 'none set: none passed');
});

test('turned on from inside an App chat\'s scope, Inbox gets a scope of its own, so it does not end with the chat', { skip: process.platform !== 'linux' }, async () => {
  reset();
  const { probeScopes, resetScopes } = await import('../../src/server/service/scopes.mjs');
  const { CHILD_SCORE_VAR } = await import('../../src/server/service/oomscore.mjs');
  const chat = '11111111-2222-3333-4444-555555555555';
  const cgroup = `0::/user.slice/user-1000.slice/user@1000.service/hoprig.slice/hoprig-chats.slice/hoprig-chat-${chat}-a1.scope\n`;
  resetScopes();
  await probeScopes({
    fromChat: true, platform: 'linux', env: { [CHILD_SCORE_VAR]: '200' }, total: 8 * 1024 ** 3, readFile: () => cgroup, exists: () => true,
    find: (c) => `/stand-in/${c}`, log: () => {},
    run: async (_bin, args) => ({ ok: true, stdout: `$HOPRIG_PROBE\n/${args.find((a) => a.startsWith('--unit=')).slice(7)}.scope\n` }),
  });
  const state = { up: false, calls: [] };
  const spawned = [];
  const spawn = (cmd, args) => {
    spawned.push({ cmd, args });
    state.up = true;
    const mark = new PassThrough(); // the gate's word that it is there
    queueMicrotask(() => mark.write('here\n'));
    return { pid: 424243, unref() {}, on() {}, kill() {}, stdio: [null, null, null, mark, new PassThrough()] };
  };
  try {
    const d = A.makeDesk({ run: fakeNpm([]), call: fakeCall(state), spawn, link: noLink, asService: () => false, startWaitMs: 2000, workToken: () => 'w' });
    await d.install();
    const r = await d.start();
    assert.equal(r.ok, true, r.error);
    assert.equal(spawned.length, 1);
    assert.equal(spawned[0].cmd, '/stand-in/systemd-run');
    assert.ok(spawned[0].args.some((a) => /^--unit=hoprig-gateway-desk-/.test(a)), spawned[0].args.join(' '));
    assert.ok(spawned[0].args.includes(process.execPath) && spawned[0].args.includes('serve'), 'Inbox itself runs inside it');
  } finally {
    resetScopes();
  }
});
