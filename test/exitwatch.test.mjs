// The watcher of a long-lived process's exit (src/exitwatch.mjs): Node 24 to 26 may hang in process.exit() for ever
// (nodejs/node#67596). A stand-in that hangs there is ended within its time; one that exits as it should is left alone
// and its watcher ends with it; a process number another process holds now is never touched; only the affected
// versions get a watcher; the long-lived processes exit through it.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { LONG_RUN_S, TERM_MS, WAIT_MS, exitAfterRun, exitMayHang, exitWatched, main, startExitWatch, watch } from '../src/exitwatch.mjs';
import { system } from '../src/procid.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const FIXTURE = path.join(ROOT, 'test', 'fixtures', 'exitwatch', 'stuck.mjs');
const WATCHER = path.join(ROOT, 'src', 'exitwatch.mjs');
const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'exitwatch-test-')));
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));
const posix = { skip: process.platform === 'win32' && 'POSIX signals; the Windows end call is played below' };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const WAIT = 400;

/** Whether `pid` runs (a zombie, ended and not yet reaped by its new parent, does not). */
function running(pid) {
  if (process.platform === 'linux') {
    try {
      const t = fs.readFileSync(`/proc/${pid}/stat`, 'utf8');
      return t.slice(t.lastIndexOf(')') + 2)[0] !== 'Z';
    } catch {
      return false;
    }
  }
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === 'EPERM';
  }
}

async function until(fn, ms) {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(20)) if (fn()) return true;
  return fn();
}

let n = 0;
/** The stand-in: { child, exited → { code, signal, at }, began → { at, watcher } (when its exit began by its own clock, its watcher's pid) }. */
function standIn(how, wait = WAIT) {
  const out = path.join(dir, `${how}-${++n}.pid`);
  const child = spawn(process.execPath, [FIXTURE, how, String(wait), out], { stdio: 'ignore' });
  const exited = new Promise((r) => child.once('exit', (code, signal) => r({ code, signal, at: Date.now() })));
  const began = until(() => fs.existsSync(out), 20_000).then((ok) => {
    assert.ok(ok, 'the stand-in began its exit');
    const [w, at] = fs.readFileSync(out, 'utf8').split(' ');
    return { at: Number(at), watcher: w === 'none' ? null : Number(w) };
  });
  return { child, exited, began };
}

/** A watcher started by hand for `pid` with identity `proc`; its input is a pipe this test holds open. */
function handWatcher(pid, proc, wait = 300) {
  const w = spawn(process.execPath, [WATCHER, String(pid), proc, String(wait)], { stdio: ['pipe', 'ignore', 'ignore'] });
  return { w, exited: new Promise((r) => w.once('exit', (code, signal) => r({ code, signal }))) };
}

const fakeSpawn = (calls) => (cmd, args, opts) => {
  calls.push({ cmd, args, opts });
  return { pid: 4242, on() {}, unref() {}, stdin: { on() {}, unref() {} } };
};

test('r32exit: only Node 24 to 26 may hang in process.exit(): no release of them carries the fix yet', () => {
  for (const v of ['24.0.0', 'v24.23.0', '25.1.0', '26.13.1', '26.14.0']) assert.equal(exitMayHang(v), true, v);
  for (const v of ['22.23.5', '27.0.0-alpha.0.2.0', '28.1.0', '', 'x']) assert.equal(exitMayHang(v), false, v);
});

test('r32exit: a watcher only on an affected Node and with an identity; the same Node, no shell, detached, a pipe as its input', () => {
  const calls = [];
  const spawnImpl = fakeSpawn(calls);
  const self = () => 'L:0a1b-2c:123456';
  assert.equal(startExitWatch({ version: '22.23.5', spawnImpl, self }), null);
  assert.equal(startExitWatch({ version: '27.0.0', spawnImpl, self }), null);
  assert.equal(startExitWatch({ version: '26.14.0', spawnImpl, self: () => null }), null, 'no identity: no watcher');
  assert.equal(startExitWatch({ version: '26.14.0', spawnImpl, self: () => 'L:x; rm:1' }), null, 'an identity of another form');
  assert.equal(calls.length, 0);
  assert.equal(startExitWatch({ version: '24.23.0', spawnImpl, self, pid: 777 }), 4242);
  assert.equal(calls.length, 1);
  const [{ cmd, args, opts }] = calls;
  assert.equal(cmd, process.execPath);
  assert.deepEqual(args, [WATCHER, '777', 'L:0a1b-2c:123456', String(WAIT_MS)]);
  assert.equal(opts.detached, true);
  assert.equal(opts.shell, undefined);
  assert.deepEqual(opts.stdio, ['pipe', 'ignore', 'ignore']);

  // exitWatched: the watcher, then the exit. exitAfterRun: a short command gets none.
  const exits = [];
  const exit = (c) => exits.push(c);
  calls.length = 0;
  exitWatched(3, { version: '26.14.0', spawnImpl, self, exit });
  assert.deepEqual([calls.length, exits], [1, [3]]);
  exitWatched(0, { version: '22.23.5', spawnImpl, self, exit });
  assert.deepEqual([calls.length, exits], [1, [3, 0]], 'another Node: the exit only');
  exitAfterRun(0, { uptime: 2, version: '26.14.0', spawnImpl, self, exit });
  assert.deepEqual([calls.length, exits], [1, [3, 0, 0]], 'a short command: no watcher');
  exitAfterRun(1, { uptime: LONG_RUN_S, version: '26.14.0', spawnImpl, self, exit });
  assert.deepEqual([calls.length, exits], [2, [3, 0, 0, 1]], 'a long one: watched');
});

test('r32exit: a process that hangs in its exit is ended within its time, and its watcher is gone after it', { ...posix, timeout: 60_000 }, async () => {
  const s = standIn('stuck');
  const began = await s.began;
  assert.ok(Number.isInteger(began.watcher), 'the stand-in started a watcher');
  const end = await Promise.race([s.exited, sleep(WAIT + TERM_MS + 15_000).then(() => null)]);
  if (!end) s.child.kill('SIGKILL');
  assert.ok(end, 'ended by the watcher');
  assert.equal(end.signal, 'SIGTERM', 'no listener of SIGTERM left: the polite signal ends it');
  assert.ok(end.at - began.at >= WAIT - 50, `not before its wait: ${end.at - began.at} ms`);
  assert.ok(await until(() => !running(began.watcher), 5000), 'the watcher ended by itself');
});

test('r32exit: one that still listens for SIGTERM (the router does) is ended for good a second later', { ...posix, timeout: 60_000 }, async () => {
  const s = standIn('stuck-term');
  const began = await s.began;
  const end = await Promise.race([s.exited, sleep(WAIT + TERM_MS + 15_000).then(() => null)]);
  if (!end) s.child.kill('SIGKILL');
  assert.ok(end, 'ended by the watcher');
  assert.equal(end.signal, 'SIGKILL');
  assert.ok(end.at - began.at >= WAIT + TERM_MS - 50, `SIGKILL only after the polite signal had its second: ${end.at - began.at} ms`);
  assert.ok(await until(() => !running(began.watcher), 5000), 'the watcher ended by itself');
});

test('r32exit: a process that exits as it should is left alone, and its watcher ends with it', { ...posix, timeout: 60_000 }, async () => {
  const s = standIn('clean', 30_000);
  const end = await s.exited;
  const { watcher } = await s.began;
  assert.deepEqual([end.code, end.signal], [0, null]);
  assert.ok(Number.isInteger(watcher), 'a watcher was started');
  // Its wait was 30 s: it is gone long before, because the pipe closed when the stand-in ended.
  assert.ok(await until(() => !running(watcher), 5000), 'the watcher ended with the process');
});

test('r32exit: a process number another process holds now is never touched', { ...posix, timeout: 60_000 }, async () => {
  const s = standIn('stuck-alone');
  try {
    await s.began;
    const pid = s.child.pid;
    const real = system.of([pid]).get(pid);
    assert.match(String(real), /^(L:[0-9a-f-]*:\d+|T:\d+)$/, 'the stand-in has an identity');
    // The same pid with a later start (1,000 s in Linux clock ticks, 100 s in milliseconds): another process has it.
    const madeUp = real.replace(/\d+$/, (d) => String(Number(d) + 100_000));
    const h = handWatcher(pid, madeUp);
    const done = await Promise.race([h.exited, sleep(15_000).then(() => null)]);
    if (!done) h.w.kill('SIGKILL');
    assert.deepEqual(done, { code: 0, signal: null }, 'the watcher ended by itself');
    await sleep(TERM_MS + 300);
    assert.ok(running(pid), 'the process with that number was left alone');
    assert.equal(s.child.exitCode, null);
    // The stand-in really hangs: with its true identity a watcher ends it.
    const t = handWatcher(pid, real);
    const end = await Promise.race([s.exited, sleep(15_000).then(() => null)]);
    assert.equal(end?.signal, 'SIGTERM');
    await t.exited;
  } finally {
    if (s.child.exitCode === null && s.child.signalCode === null) s.child.kill('SIGKILL');
  }
});

// ---- what the watcher decides, with a made-up input and made-up identities ----
const input = () => Object.assign(new EventEmitter(), { resume() {}, destroy() {} });
const ident = (...ids) => {
  let i = 0;
  return { of: (pids) => new Map(pids.map((p) => [p, ids[Math.min(i++, ids.length - 1)]])) };
};

test('r32exit: the watcher ends a process only while it is shown to be the one it was told of', async () => {
  const kills = [];
  const kill = (p, sig) => kills.push([p, sig]);
  // Its input ends first: the process is gone.
  const a = input();
  setTimeout(() => a.emit('end'), 10);
  assert.equal(await watch({ pid: 900, proc: 'L:b:1', waitMs: 2000 }, { input: a, ident: ident('L:b:1'), platform: 'linux', kill }), 'gone');
  // Another start, or none known: left alone.
  assert.equal(await watch({ pid: 900, proc: 'L:b:1', waitMs: 20 }, { input: input(), ident: ident('L:b:2'), platform: 'linux', kill }), 'other');
  assert.equal(await watch({ pid: 900, proc: 'L:b:1', waitMs: 20 }, { input: input(), ident: ident(null), platform: 'linux', kill }), 'other');
  assert.equal(await watch({ pid: 900, proc: 'T:1795000000000', waitMs: 20 }, { input: input(), ident: ident('T:1795000100000'), platform: 'darwin', kill }), 'other');
  assert.deepEqual(kills, []);
  // Still there and the same: SIGTERM, then SIGKILL.
  assert.equal(await watch({ pid: 900, proc: 'L:b:1', waitMs: 20 }, { input: input(), ident: ident('L:b:1'), platform: 'linux', kill, termMs: 30 }), 'ended');
  assert.deepEqual(kills, [[900, 'SIGTERM'], [900, 'SIGKILL']]);
  // Gone after SIGTERM: no SIGKILL.
  kills.length = 0;
  const b = input();
  assert.equal(await watch({ pid: 900, proc: 'L:b:1', waitMs: 20 }, { input: b, ident: ident('L:b:1'), platform: 'linux', kill: (p, sig) => (kills.push([p, sig]), b.emit('end')), termMs: 2000 }), 'ended');
  assert.deepEqual(kills, [[900, 'SIGTERM']]);
  // Another process has the number by the time of SIGKILL: none.
  kills.length = 0;
  assert.equal(await watch({ pid: 900, proc: 'L:b:1', waitMs: 20 }, { input: input(), ident: ident('L:b:1', 'L:b:7'), platform: 'linux', kill, termMs: 30 }), 'other');
  assert.deepEqual(kills, [[900, 'SIGTERM']]);
});

test('r32exit: on Windows the held end call, with the start it was shown, and only for the same process', async () => {
  const asked = [];
  const endWin = async (e) => (asked.push(e), new Map([[e.pid, 'ended']]));
  const kill = () => assert.fail('no signal on Windows');
  assert.equal(await watch({ pid: 5120, proc: 'T:1795000000000', waitMs: 20 }, { input: input(), ident: ident('T:1795000000400'), platform: 'win32', kill, endWin }), 'ended');
  assert.deepEqual(asked, [{ pid: 5120, start: 1795000000400, ppid: 0 }]);
  assert.equal(await watch({ pid: 5120, proc: 'T:1795000000000', waitMs: 20 }, { input: input(), ident: ident('T:1795000500000'), platform: 'win32', kill, endWin }), 'other');
  assert.equal(asked.length, 1, 'another start: no end call');
});

test('r32exit: the watcher refuses anything but a pid, an identity and a wait, and does nothing then', async () => {
  for (const argv of [['abc', 'L:b:1', '300'], ['1', 'L:b:1', '300'], [String(process.pid), 'L:b:1', '300'], ['900', 'L:zz:1', '300'], ['900', 'T:1;x', '300'], ['900', 'L:b:1', '50'], ['900', 'L:b:1', '600000'], []]) {
    let destroyed = false;
    const i = Object.assign(input(), { destroy: () => (destroyed = true) });
    assert.equal(await main(argv, { input: i }), 'refused', argv.join(' '));
    assert.ok(destroyed);
  }
});

const AFFECTED = [['26.14.0', true], ['24.23.0', true], ['22.23.5', false], ['27.0.0', false]];
const stubs = (version) => {
  const calls = [];
  const exits = [];
  return { calls, exits, watch: { version, spawnImpl: fakeSpawn(calls), self: () => 'L:0a1b:123456', exit: (c) => exits.push(c) } };
};

test('r32exit: the dashboard stop starts the watcher on an affected Node and not on others, also from its backstop', async () => {
  const { dashboardStop } = await import('../src/server/cli.mjs');
  for (const [version, watched] of AFFECTED) {
    const s = stubs(version);
    const closed = [];
    const app = { close: async () => closed.push('server'), backend: { close: async () => closed.push('backend') } };
    dashboardStop(app, { watch: s.watch, backstopMs: 60_000 })();
    assert.ok(await until(() => s.exits.length > 0, 5000), version);
    assert.deepEqual(closed, ['server', 'backend'], 'the server, then the backend, then the exit');
    assert.deepEqual(s.exits, [0]);
    assert.equal(s.calls.length, watched ? 1 : 0, version);
    // A close that never ends: the backstop's exit is watched the same way.
    const b = stubs(version);
    dashboardStop({ close: () => new Promise(() => {}), backend: { close: async () => {} } }, { watch: b.watch, backstopMs: 50 })();
    assert.ok(await until(() => b.exits.length > 0, 5000), `${version}: the backstop`);
    assert.deepEqual([b.exits, b.calls.length], [[0], watched ? 1 : 0], `${version}: the backstop`);
  }
});

test('r32exit: the router stop starts the watcher on an affected Node and not on others', async () => {
  const { routerExits } = await import('../src/router.mjs');
  for (const [version, watched] of AFFECTED) {
    // Asked to make room for a newer Hoprig (/__router/close closes its server), and at SIGTERM or SIGINT.
    const s = stubs(version);
    const server = Object.assign(new EventEmitter(), { close(cb) { this.emit('close'); cb?.(); } });
    const stop = routerExits(server, { watch: s.watch });
    server.emit('close');
    assert.deepEqual(s.exits, [0], `${version}: its server closed`);
    stop();
    assert.ok(s.exits.length >= 2 && s.exits.every((c) => c === 0), `${version}: its stop`);
    assert.equal(s.calls.length, watched ? s.exits.length : 0, version);
  }
});

test('r32exit: the long-lived processes exit through the watcher, and a short command pays nothing', () => {
  const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
  const bare = (text) => text.split('\n').filter((l) => /process\.exit\(/.test(l) && !/^\s*(\/\/|\*)/.test(l));
  for (const f of ['src/server/cli.mjs', 'src/router.mjs', 'src/addons/firstlines.mjs']) {
    assert.deepEqual(bare(read(f)), [], `${f}: process.exit() without the watcher`);
    assert.match(read(f), /exitWatched\(/, f);
  }
  // The demo runs for hours as a person's trial: its stop (Ctrl+C) is watched too.
  assert.match(read('src/demo/index.mjs'), /const quit = \(\) => stop\(\)\.then\(\(\) => exitWatched\(0\)\);/);
  // The keeper of a command's output: only its refusal of wrong arguments, at its start, exits without one.
  assert.deepEqual(bare(read('src/ship/outkeeper.mjs')).map((l) => l.trim()), ['if (!Number.isInteger(group) || group <= 1 || !(limit > 0)) process.exit(2);']);
  assert.match(read('src/ship/outkeeper.mjs'), /exitWatched\(/);
  // Every command ends through exitAfterRun: a watcher only after LONG_RUN_S (a session's launcher, the keeper).
  assert.match(read('bin/hoprig.mjs'), /process\.stderr\.write\('', \(\) => exitAfterRun\(code\)\)/);
});
