// The gateway and each App chat in a scope of their own (scopes.mjs): the limits by the computer's memory, the probe
// that says yes only as the unit of a user manager with a systemd-run that keeps words as they are, the wrapped
// starts, the chat of a kernel line's cgroup, and the stop of an ended chat's scopes. Stand-ins only: no real
// systemd-run or systemctl is ever run.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { GATE_FILE, chatCgroup, chatOfCgroup, endScopes, fromDashboardUnit, inScope, memoryLimits, probeScopes, resetScopes, scopesForChat, scopesOn, SLICE, startInScope, unitCgroup } from '../../src/server/service/scopes.mjs';

const GiB = 1024 ** 3;
const MiB = 1024 ** 2;
const ID = '0f1e2d3c-4b5a-4968-8776-655443322110';
const BASE = '/user.slice/user-1000.slice/user@1000.service';
const OWN = `0::${BASE}/app.slice/hoprig.service\n`;
const ENV = { HOPRIG_CHILD_OOM_SCORE: '200' };

test.afterEach(() => resetScopes());

// A systemd-run stand-in: answers as one that keeps the word (`expand`: false) or expands it, inside the probe scope.
function standIn({ expand = false, refuse = false, knowsFlag = true } = {}) {
  const calls = [];
  const run = async (cmd, args) => {
    calls.push([cmd, args]);
    if (cmd.endsWith('systemctl')) return { ok: true, stdout: '' };
    if (refuse) return { ok: false, stdout: '' };
    const flag = args.includes('--expand-environment=no');
    if (flag && !knowsFlag) return { ok: false, stdout: '' };
    const unit = args.find((a) => a.startsWith('--unit=')).slice(7);
    const wordBack = flag || !expand ? '$HOPRIG_PROBE' : 'expanded';
    return { ok: true, stdout: `${wordBack}\n0::${BASE}/hoprig.slice/${SLICE}/${unit}.scope\n` };
  };
  return { calls, run };
}
const files = (map) => (f) => (f in map ? map[f] : null);
const probe = (o = {}) => probeScopes({
  platform: 'linux', env: ENV, total: 16 * GiB, readFile: files({ '/proc/self/cgroup': OWN }),
  find: (c) => `/usr/bin/${c}`, exists: () => true, readDir: () => [], log: () => {}, ...o,
});

test('limits scale with the memory: a quarter kept (1 to 4 GiB), a chat slowed at 75 %, all chats at 90 %', () => {
  assert.equal(memoryLimits(1.9 * GiB), null);
  assert.equal(memoryLimits(NaN), null);
  const two = memoryLimits(2 * GiB);
  assert.equal(two.keep, GiB);
  assert.equal(two.chat.max, GiB);
  const four = memoryLimits(4 * GiB);
  assert.equal(four.keep, GiB);
  assert.equal(four.chat.max, 3 * GiB);
  const l = memoryLimits(16 * GiB);
  assert.equal(l.keep, 4 * GiB);
  assert.equal(l.chat.max, 12 * GiB);
  assert.equal(l.all.max, 12 * GiB);
  assert.equal(l.chat.high, 9 * GiB);
  assert.equal(l.all.high, Math.floor((12 * GiB * 0.9) / MiB) * MiB);
  assert.equal(memoryLimits(64 * GiB).keep, 4 * GiB);
  assert.equal(memoryLimits(64 * GiB).chat.max, 60 * GiB);
  for (const n of [two, four, l]) for (const v of [n.keep, n.chat.high, n.chat.max, n.all.high]) assert.equal(v % MiB, 0);
});

test('the own cgroup: only Hoprig\'s unit of a user manager', () => {
  assert.deepEqual(unitCgroup(OWN), { base: BASE });
  assert.deepEqual(unitCgroup(`0::${BASE}/hoprig.service`), { base: BASE });
  assert.equal(unitCgroup(`0::${BASE}/app.slice/other.service`), null);
  assert.equal(unitCgroup('0::/system.slice/hoprig.service'), null); // a system unit, not a user manager
  assert.equal(unitCgroup(`0::${BASE}/session.slice/tmux-spawn-1.scope`), null);
  assert.equal(unitCgroup(null), null);
});

test('the probe says no, silently, off Linux, outside the unit, without systemd-run, refused or expanding', async () => {
  const s = standIn();
  assert.equal(await probe({ platform: 'darwin', run: s.run }), false);
  assert.equal(await probe({ env: {}, run: s.run }), false);
  assert.equal(await probe({ readFile: files({ '/proc/self/cgroup': '0::/user.slice/user-1000.slice/session-2.scope\n' }), run: s.run }), false);
  assert.equal(await probe({ total: GiB, run: s.run }), false);
  assert.equal(await probe({ find: () => null, run: s.run }), false);
  assert.equal(s.calls.length, 0);
  assert.equal(await probe({ run: standIn({ refuse: true }).run }), false);
  assert.equal(await probe({ run: standIn({ knowsFlag: false, expand: true }).run }), false);
  assert.equal(await probe({ run: async () => { throw new Error('spawn'); } }), false);
  assert.equal(scopesOn(), false);
  // Every start then stays as it was.
  const plan = { command: '/usr/bin/claude', args: ['-p'], options: {} };
  assert.equal(inScope(plan, { chat: ID }), plan);
});

test('the probe: the slice limit first, the flag tried first, an older systemd without it next', async () => {
  const s = standIn();
  assert.equal(await probe({ run: s.run }), true);
  assert.equal(scopesOn(), true);
  const [ctl, first] = s.calls;
  assert.deepEqual(ctl, ['/usr/bin/systemctl', ['--user', 'set-property', '--runtime', SLICE, `MemoryHigh=${memoryLimits(16 * GiB).all.high}`, `MemoryMax=${12 * GiB}`]]);
  assert.ok(first[1].includes('--expand-environment=no'));
  assert.ok(first[1].includes(`--slice=${SLICE}`));
  resetScopes();
  const old = standIn({ knowsFlag: false });
  assert.equal(await probe({ run: old.run }), true);
  assert.equal(old.calls.length, 3);
  assert.equal(old.calls[2][1].includes('--expand-environment=no'), false);
  // A systemctl that is missing: the chats' own limits still hold.
  resetScopes();
  assert.equal(await probe({ run: standIn().run, find: (c) => (c === 'systemd-run' ? '/usr/bin/systemd-run' : null) }), true);
});

test('a chat start: its own scope in the chats\' slice with the chat limits; the gateway beside the dashboard', async () => {
  await probe({ run: standIn().run });
  const l = memoryLimits(16 * GiB);
  const plan = { command: '/usr/bin/claude', args: ['-p', '$HOME'], options: { cwd: '/w' } };
  const c = inScope(plan, { chat: ID });
  assert.equal(c.command, '/usr/bin/systemd-run');
  assert.deepEqual(c.options, { cwd: '/w' });
  const unit = c.args.find((a) => a.startsWith('--unit=')).slice(7);
  assert.match(unit, new RegExp(`^hoprig-chat-${ID}-[0-9a-z]+$`));
  assert.deepEqual(c.args.slice(0, 5), ['--user', '--scope', '--quiet', '--collect', '--expand-environment=no']);
  for (const p of [`--slice=${SLICE}`, `MemoryHigh=${l.chat.high}`, `MemoryMax=${l.chat.max}`, 'OOMPolicy=continue']) assert.ok(c.args.includes(p), p);
  // The gate first (startInScope), then the program and its words as they were.
  const rest = c.args.slice(c.args.indexOf('--'));
  // The gate is a file /bin/sh runs: no command line is built, the program and its words are its arguments.
  assert.deepEqual([rest[1], rest[2]], ['/bin/sh', GATE_FILE]);
  assert.equal(c.args.includes('-c'), false);
  assert.deepEqual(rest.slice(3), ['/usr/bin/claude', '-p', '$HOME']);
  assert.deepEqual(c.plain, plan);
  assert.equal(chatOfCgroup(`${BASE}/hoprig.slice/${SLICE}/${unit}.scope`), ID);
  assert.notEqual(inScope(plan, { chat: ID }).args.find((a) => a.startsWith('--unit=')), `--unit=${unit}`); // a new scope a start
  const g = inScope({ command: '/usr/bin/node', args: ['gw.js'] }, { gateway: 'trouteai' });
  assert.match(g.args.find((a) => a.startsWith('--unit=')), /^--unit=hoprig-gateway-trouteai-[0-9a-z]+$/);
  assert.equal(g.args.some((a) => a.startsWith('--slice=') || a.startsWith('MemoryMax')), false);
  assert.deepEqual(g.options, {});
  // Not a chat id, nothing named, or a program that is not there: unchanged.
  assert.equal(inScope(plan, { chat: '../x' }), plan);
  assert.equal(inScope(plan), plan);
  await probe({ run: standIn().run, find: (c) => (c === 'claude' ? null : `/usr/bin/${c}`) });
  const bare = { command: 'claude', args: [] };
  assert.equal(inScope(bare, { chat: ID }), bare);
  await probe({ run: standIn().run, exists: () => false });
  assert.equal(inScope(plan, { chat: ID }), plan, 'a program path that is not there');
});

// The gate itself, run by a real /bin/sh as systemd-run would run it (scopes are Linux only; macOS has the same sh).
// A program in a folder with spaces and quotes, words with quotes, $, ; and a line break: each arrives as it was.
const runGate = (go, prog, words) => new Promise((resolve) => {
  const child = spawn('/bin/sh', [GATE_FILE, prog, ...words], { env: { ...process.env, GATE_TEST_RAN: path.join(path.dirname(prog), 'ran') }, stdio: ['ignore', 'pipe', 'pipe', 'pipe', 'pipe'] });
  let out = '';
  let mark = '';
  for (const s of [child.stdio[3], child.stdio[4]]) s.on('error', () => {});
  child.stdout.on('data', (d) => (out += d));
  child.stdio[3].on('data', (d) => {
    mark += d;
    child.stdio[4].end(go === null ? '' : `${go}\n`);
  });
  child.on('close', (code) => resolve({ code, out, mark }));
});
test('the gate: runs the program with its words as they were only after "go"; without it the program never runs', { skip: process.platform === 'win32' && 'scopes are Linux only and Windows has no /bin/sh' }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gate it's \"here\" "));
  try {
    const prog = path.join(dir, "the 'tool' \"x\"");
    const ran = path.join(dir, 'ran');
    fs.writeFileSync(prog, `#!/bin/sh\ntouch "$GATE_TEST_RAN"\nexec '${process.execPath}' -e 'process.stdout.write(JSON.stringify(process.argv.slice(1)))' -- "$@"\n`, { mode: 0o755 });
    const words = ['-p', 'it\'s "quoted"', '$HOME; echo no', 'a\nb', '', '--'];
    const ok = await runGate('go', prog, words);
    assert.equal(ok.mark, '.');
    assert.equal(ok.code, 0, ok.out);
    assert.deepEqual(JSON.parse(ok.out), words);
    fs.rmSync(ran);
    for (const go of [null, 'no']) {
      const not = await runGate(go, prog, words);
      assert.equal(not.code, 125, `answer ${go}`);
      assert.equal(fs.existsSync(ran), false, 'the program did not run');
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('the chat of a kernel line\'s cgroup', () => {
  assert.equal(chatOfCgroup(`${BASE}/hoprig.slice/${SLICE}/hoprig-chat-${ID}-mf3k2a01.scope`), ID);
  assert.equal(chatOfCgroup(`${BASE}/app.slice/hoprig.service`), null);
  assert.equal(chatOfCgroup(`${BASE}/app.slice/hoprig-gateway-x-mf3k2a01.scope`), null);
  assert.equal(chatOfCgroup(null), null);
});

test('an ended chat: its scopes stopped, never one that holds the tmux server, nor another chat\'s', async () => {
  const OTHER = '11111111-2222-4333-8444-555555555555';
  const dir = `/sys/fs/cgroup${BASE}/hoprig.slice/${SLICE}`;
  const s = standIn();
  const readFile = files({
    '/proc/self/cgroup': OWN,
    [`${dir}/hoprig-chat-${ID}-a1.scope/cgroup.procs`]: '10\n11\n',
    [`${dir}/hoprig-chat-${ID}-a2.scope/cgroup.procs`]: '20\n21\n',
    [`${dir}/hoprig-chat-${ID}-a3.scope/cgroup.procs`]: '',
    '/proc/10/comm': 'claude\n', '/proc/11/comm': 'node\n', '/proc/20/comm': 'bash\n', '/proc/21/comm': 'tmux: server\n',
  });
  const names = [`hoprig-chat-${ID}-a1.scope`, `hoprig-chat-${ID}-a2.scope`, `hoprig-chat-${ID}-a3.scope`, `hoprig-chat-${OTHER}-b1.scope`, 'cgroup.procs'];
  await probe({ run: s.run, readFile, readDir: (d) => (d === dir ? names : []) });
  s.calls.length = 0;
  assert.deepEqual(await endScopes(ID), [`hoprig-chat-${ID}-a1.scope`, `hoprig-chat-${ID}-a3.scope`]);
  assert.deepEqual(s.calls, [['/usr/bin/systemctl', ['--user', 'stop', '--no-block', `hoprig-chat-${ID}-a1.scope`, `hoprig-chat-${ID}-a3.scope`]]]);
  s.calls.length = 0;
  assert.deepEqual(await endScopes('not-a-chat'), []);
  assert.deepEqual(await endScopes('22222222-2222-4333-8444-555555555555'), []);
  assert.equal(s.calls.length, 0);
  resetScopes();
  assert.deepEqual(await endScopes(ID), []); // scopes not used: nothing to stop
});

// A child as spawn gives it, with the gate's two pipes (fd 3: its mark, fd 4: Hoprig's "go").
function fakeChild() {
  const c = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(), pid: 4242, killed: [] });
  c.stdio = [c.stdin, c.stdout, c.stderr, new PassThrough(), new PassThrough()];
  c.told = '';
  c.stdio[4].on('data', (d) => (c.told += d));
  c.kill = (sig) => {
    c.killed.push(sig);
    setImmediate(() => c.emit('exit', null, sig));
  };
  return c;
}
const PLAN = { command: '/usr/bin/claude', args: ['-p'], options: {} };
const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));

async function wrapped(o = {}) {
  const lines = [];
  await probe({ run: standIn().run, log: (l) => lines.push(l), ...o });
  const spawned = [];
  const start = (behave) => startInScope(inScope(PLAN, { chat: ID }), (p, more = []) => {
    const c = fakeChild();
    spawned.push({ p, more, c });
    if (p.plain) behave(c);
    return c;
  });
  return { lines, spawned, start };
}

test('a wrapped start whose gate spoke: the go is sent, that child runs the program; its own failure is never a fallback', async () => {
  const w = await wrapped();
  const child = await w.start((c) => setImmediate(() => c.stdio[3].write('.')));
  assert.equal(w.spawned.length, 1);
  assert.deepEqual(w.spawned[0].more, ['pipe', 'pipe']);
  assert.equal(child, w.spawned[0].c);
  await tick(5);
  assert.equal(child.told, 'go\n');
  // The program fails at once with its own words: as it always did, once.
  child.stderr.write('Error: bad flag\n');
  child.emit('exit', 1, null);
  await tick(5);
  assert.equal(w.spawned.length, 1, 'never started again');
  assert.deepEqual(child.killed, []);
  assert.equal(scopesOn(), true, 'scopes stay on');
  assert.deepEqual(w.lines, []);
});

test('systemd-run ends before the gate spoke: once more without a scope, scopes off, said once in the log', async () => {
  const w = await wrapped();
  const fail = (c) => setImmediate(() => {
    c.stderr.write('Failed to connect to user scope bus via local transport: No such file or directory\n');
    setImmediate(() => c.emit('exit', 1, null));
  });
  const child = await w.start(fail);
  assert.equal(w.spawned.length, 2);
  assert.equal(child, w.spawned[1].c);
  assert.deepEqual(w.spawned[1].p, PLAN, 'the plain plan, as without scopes');
  assert.deepEqual(w.spawned[1].more, [], 'no gate pipes');
  assert.equal(w.spawned[0].c.told, '', 'the wrapped one never got its go');
  assert.equal(scopesOn(), false);
  assert.equal(w.lines.length, 1);
  assert.match(w.lines[0], /systemd-run ended \(1\) before the program started \(Failed to connect to user scope bus/);
  // The next start goes unwrapped at once, silently.
  assert.equal(inScope(PLAN, { chat: ID }), PLAN);
  // And systemd-run that cannot even be started: the same.
  const v = await wrapped();
  await v.start((c) => setImmediate(() => c.emit('error', Object.assign(new Error('spawn'), { code: 'ENOENT' }))));
  assert.equal(v.spawned.length, 2);
  assert.match(v.lines[0], /could not be started: ENOENT/);
});

test('systemd-run that hangs: killed at the time limit, its late mark gets no go, the program starts once without a scope', async () => {
  const w = await wrapped({ startMs: 40 });
  let hung;
  const t0 = Date.now();
  const child = await w.start((c) => {
    hung = c;
    c.kill = (sig) => c.killed.push(sig); // a process stuck in the bus call: the kill is all we see now
  });
  assert.ok(Date.now() - t0 >= 35);
  assert.deepEqual(hung.killed, ['SIGKILL']);
  assert.equal(child, w.spawned[1].c);
  hung.stdio[3].write('.'); // too late
  await tick(5);
  assert.equal(hung.told, '');
  assert.equal(w.spawned.length, 2);
  assert.match(w.lines[0], /did not start the program within 0\.04 s/);
  assert.equal(scopesOn(), false);
});

test('after a fallback a later probe brings scopes back; none while scopes are reset by a new probe', async () => {
  const w = await wrapped({ reprobeMs: 30 });
  await w.start((c) => setImmediate(() => c.emit('exit', 1, null)));
  assert.equal(scopesOn(), false);
  for (let i = 0; i < 50 && !scopesOn(); i++) await tick(10);
  assert.equal(scopesOn(), true);
  assert.match(w.lines[1], /systemd answers again/);
  // A plan without a scope: started at once, as it always was.
  const plain = fakeChild();
  assert.equal(await startInScope(PLAN, () => plain), plain);
});

test('the start without a scope throws at once (ENOMEM and the like): the promise rejects, nothing is thrown outside it', { timeout: 5000 }, async () => {
  const thrown = [];
  const caught = (e) => thrown.push(e);
  process.on('uncaughtException', caught);
  try {
    for (const [o, behave] of [[{}, (c) => setImmediate(() => c.emit('exit', 1, null))], [{ startMs: 30 }, () => {}]]) {
      resetScopes();
      await probe({ run: standIn().run, log: () => {}, ...o });
      let n = 0;
      const p = startInScope(inScope(PLAN, { chat: ID }), (q) => {
        if (n++) throw Object.assign(new Error('spawn ENOMEM'), { code: 'ENOMEM' });
        const c = fakeChild();
        behave(c);
        return c;
      });
      await assert.rejects(p, /ENOMEM/);
      assert.equal(n, 2);
    }
    await tick(5);
    assert.deepEqual(thrown, []);
  } finally {
    process.off('uncaughtException', caught);
  }
});

// cliscope: the CLI run by a chat's coding tool (inside that chat's scope) starts the gateway in a scope of its own.
const CHAT_CG = `0::${BASE}/hoprig.slice/${SLICE}/hoprig-chat-${ID}-mf0x1a00.scope\n`;
const fromHere = (cgroup, o = {}) => scopesForChat({
  platform: 'linux', env: ENV, total: 16 * GiB, readFile: files({ '/proc/self/cgroup': cgroup }),
  find: (c) => `/usr/bin/${c}`, exists: () => true, readDir: () => [], ...o,
});

test('cliscope: the chat of this process is read from an App chat scope of a user manager only', () => {
  assert.deepEqual(chatCgroup(CHAT_CG), { base: BASE, chat: ID });
  for (const text of [OWN, `0::${BASE}/session.slice/hoprig-chat-${ID}.service\n`, `0::/user.slice/user-1000.slice/session-4.scope\n`, `0::/hoprig.slice/${SLICE}/hoprig-chat-${ID}-a1.scope\n`, '', null]) {
    assert.equal(chatCgroup(text), null, String(text));
  }
});

test('cliscope: inside a chat the gateway gets the same scope as from the dashboard, and the chats slice is not set again', async () => {
  const { calls, run } = standIn();
  assert.equal(await fromHere(CHAT_CG, { run }), ID);
  assert.equal(scopesOn(), true);
  assert.equal(calls.filter(([c]) => c.endsWith('systemctl')).length, 0, 'the slice: the dashboard set it');
  const plan = inScope({ command: '/opt/gw/bin/trouteai', args: ['--port', '20117'], options: {} }, { gateway: 'trouteai', env: {} });
  assert.equal(plan.command, '/usr/bin/systemd-run');
  assert.deepEqual(plan.args.slice(0, 5), ['--user', '--scope', '--quiet', '--collect', '--expand-environment=no']);
  assert.match(plan.args[5], /^--unit=hoprig-gateway-trouteai-[0-9a-z]+$/);
  assert.equal(plan.args.some((a) => a.startsWith('--slice=')), false, 'beside the dashboard, not in the chats slice');
  assert.deepEqual(plan.args.slice(6, 8), ['-p', 'TimeoutStopSec=10']);
  assert.deepEqual(plan.plain.args, ['--port', '20117']);
  // Asked once per process: a second start reads nothing and runs no probe.
  const n = calls.length;
  assert.equal(await scopesForChat({ readFile: () => assert.fail('read again'), run: () => assert.fail('probed again') }), ID);
  assert.equal(calls.length, n);
});

test('cliscope: inside a chat where systemd-run cannot make the scope, the chat is still known and the plan stays plain', async () => {
  const { run } = standIn({ refuse: true });
  assert.equal(await fromHere(CHAT_CG, { run }), ID);
  assert.equal(scopesOn(), false);
  const plan = { command: '/opt/gw/bin/trouteai', args: [], options: {} };
  assert.equal(inScope(plan, { gateway: 'trouteai', env: {} }), plan);
  resetScopes();
  assert.equal(await fromHere(CHAT_CG, { run, find: () => null }), ID, 'no systemd-run at all');
  assert.equal(scopesOn(), false);
});

test('cliscope: the command inside the dashboard\'s own unit (the router\'s PRERUN) gets scopes for the gateway, and is no chat', async () => {
  const { calls, run } = standIn();
  assert.equal(await fromHere(OWN, { run }), null, 'not a chat');
  assert.equal(scopesOn(), true, 'the gateway it starts gets a scope of its own');
  assert.equal(fromDashboardUnit(), true);
  assert.ok(calls.some(([cmd]) => cmd.endsWith('systemd-run')), 'the probe asked systemd-run');
  assert.ok(!calls.some(([cmd, args]) => cmd.endsWith('systemctl') && args.includes('set-property')), 'the chats\' slice is the dashboard\'s to set');
  resetScopes();
  assert.equal(fromDashboardUnit(), false);
});

test('cliscope: outside a chat, without the score of the dashboard, or where the dashboard asked: nothing changes', async () => {
  for (const [why, cg, o] of [['a terminal', `0::/user.slice/user-1000.slice/session-4.scope\n`, {}], ['no score set', CHAT_CG, { env: {} }], ['macOS', CHAT_CG, { platform: 'darwin' }]]) {
    resetScopes();
    const { calls, run } = standIn();
    assert.equal(await fromHere(cg, { run, ...o }), null, why);
    assert.equal(scopesOn(), false, why);
    assert.equal(calls.length, 0, `${why}: no systemd-run`);
  }
  // The dashboard's own probe (hoprig serve) holds: the CLI rule never replaces it.
  resetScopes();
  assert.equal(await probe(standIn()), true);
  assert.equal(await scopesForChat({ readFile: files({ '/proc/self/cgroup': CHAT_CG }), run: () => assert.fail('no probe') }), null);
  assert.equal(scopesOn(), true);
});
