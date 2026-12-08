// A chat start in a scope that cannot reach its program (scopes.mjs startInScope), with real processes: a stand-in
// systemd-run that fails before the program (the user manager's bus gone), one that hangs past the time limit, and one
// that works and then the program fails by itself. The program runs exactly once each time, gets what the chat wrote,
// and its exit code and signals are its own. Nothing real of systemd is run.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { sandbox } from '../server/helpers.mjs';
import { probeScopes, resetScopes, scopesOn } from '../../src/server/service/scopes.mjs';

const box = sandbox('scopefall');
test.after(() => box.cleanup());
test.afterEach(() => resetScopes());
const { claude } = await import('../../src/chat/engines/claude.mjs');
const LINUX = { skip: process.platform !== 'linux' && 'scopes are a Linux feature' };

const ID = '0f1e2d3c-4b5a-4968-8776-655443322110';
const BASE = '/user.slice/user-1000.slice/user@1000.service';
const dir = path.join(box.root, 'scopefall');
fs.mkdirSync(dir, { recursive: true });
const f = (n) => path.join(dir, n);
const script = (name, body) => {
  fs.writeFileSync(f(name), `#!/bin/sh\n${body}\n`, { mode: 0o755 });
  return f(name);
};
const lines = (n) => (fs.existsSync(f(n)) ? fs.readFileSync(f(n), 'utf8').split('\n').filter(Boolean) : []);
const reset = () => {
  for (const n of ['calls', 'runs', 'got', 'fds']) fs.rmSync(f(n), { force: true });
};
const RUN_STANDINS = {
  works: script('run-works', `echo run >> "${f('calls')}"\nwhile [ "$1" != -- ]; do shift; done; shift\nexec "$@"`),
  fails: script('run-fails', `echo run >> "${f('calls')}"\necho 'Failed to connect to user scope bus via local transport: No such file or directory' >&2\nexit 1`),
  hangs: script('run-hangs', `echo run >> "${f('calls')}"\nexec sleep 30`),
};
// The coding tool: says once that it ran and which fds it has, keeps the first line written to it, ends 3.
// (No $(…) before the look: the shell's own pipe for it would take fd 3.)
const TOOL = script('tool', `ls /proc/$$/fd > "${f('fds')}"\necho "$$" >> "${f('runs')}"\nread -r line\nprintf '%s\\n' "$line" >> "${f('got')}"\nexit 3`);
const SLEEPER = script('sleeper', `echo "$$" >> "${f('runs')}"\nexec sleep 30`);

async function on(kind, o = {}) {
  const log = [];
  const ok = await probeScopes({
    platform: 'linux', env: { HOPRIG_CHILD_OOM_SCORE: '200' }, total: 16 * 1024 ** 3, readDir: () => [], log: (l) => log.push(l),
    find: (c) => (c === 'systemd-run' ? RUN_STANDINS[kind] : null),
    readFile: (p) => (p === '/proc/self/cgroup' ? `0::${BASE}/app.slice/hoprig.service\n` : null),
    run: async (cmd, args) => ({ ok: true, stdout: `$HOPRIG_PROBE\n0::${BASE}/hoprig.slice/hoprig-chats.slice/${args.find((a) => a.startsWith('--unit=')).slice(7)}.scope\n` }),
    ...o,
  });
  assert.equal(ok, true);
  return log;
}
function open(tool = TOOL) {
  let exit;
  const ended = new Promise((r) => (exit = r));
  const s = claude.open({
    cwd: box.root, env: { ...process.env }, sessionId: '7e570000-0000-4000-8000-0000000c0003', version: '2.1.337', mode: 'default', scope: ID,
    command: { command: tool, args: [] }, emit: (ev) => ev.kind === 'exit' && exit(ev), drainMs: 200,
  });
  s.ready.catch(() => {});
  return { s, ended };
}

test('systemd-run works, then the program fails by itself: its own exit code, run once, never started again', LINUX, async () => {
  reset();
  const log = await on('works');
  const { ended } = open();
  const ev = await ended;
  assert.equal(ev.code, 3);
  assert.equal(lines('calls').length, 1);
  assert.equal(lines('runs').length, 1, 'the program ran once');
  assert.equal(lines('fds').some((n) => n === '3' || n === '4'), false, 'the gate closed its pipes before the program');
  assert.match(lines('got')[0], /"subtype":"initialize"/, 'what was written before it ran reached it');
  assert.equal(scopesOn(), true);
  assert.deepEqual(log, []);
  // Its signals are its own: the process the chat holds is the program.
  reset();
  const b = open(SLEEPER);
  for (let i = 0; i < 100 && !lines('runs').length; i++) await new Promise((r) => setTimeout(r, 20));
  assert.equal(Number(lines('runs')[0]), b.s.pid);
  b.s.kill();
  assert.equal((await b.ended).code, 'SIGKILL');
});

test('systemd-run fails before the program: the same start runs once without a scope, the next ones too', LINUX, async () => {
  reset();
  const log = await on('fails');
  const first = await open().ended;
  assert.equal(first.code, 3, 'the program\'s own end, not systemd-run\'s');
  assert.equal(lines('calls').length, 1);
  assert.equal(lines('runs').length, 1, 'the program ran once');
  assert.match(lines('got')[0], /"subtype":"initialize"/, 'the held lines went to the start that ran');
  assert.equal(scopesOn(), false);
  assert.equal(log.length, 1);
  assert.match(log[0], /before the program started \(Failed to connect to user scope bus/);
  await open().ended;
  assert.equal(lines('calls').length, 1, 'no second try through systemd-run');
  assert.equal(lines('runs').length, 2);
  assert.equal(log.length, 1, 'said once');
});

test('systemd-run hangs: ended at the time limit, the program runs once without a scope', LINUX, async () => {
  reset();
  const log = await on('hangs', { startMs: 300 });
  const ev = await open().ended;
  assert.equal(ev.code, 3);
  assert.equal(lines('calls').length, 1);
  assert.equal(lines('runs').length, 1);
  assert.equal(scopesOn(), false);
  assert.match(log[0], /did not start the program within 0\.3 s/);
});

test('systemd-run fails and the start without a scope throws at once: a failed start, its settings file gone, nothing uncaught', { ...LINUX, timeout: 10_000 }, async () => {
  reset();
  await on('fails');
  const thrown = [];
  const caught = (e) => thrown.push(e);
  process.on('uncaughtException', caught);
  try {
    const { spawn } = await import('node:child_process');
    let n = 0;
    let exit;
    const ended = new Promise((r) => (exit = r));
    const s = claude.open({
      cwd: box.root, env: { ...process.env }, sessionId: '7e570000-0000-4000-8000-0000000c0004', version: '2.1.337', mode: 'default', scope: ID,
      command: { command: TOOL, args: [] }, emit: (ev) => ev.kind === 'exit' && exit(ev), drainMs: 200,
      runFile: f('run.json'), extras: { settings: { additionalDirectories: [], deny: [] } },
      spawnImpl: (...a) => {
        if (n++) throw Object.assign(new Error('spawn ENOMEM'), { code: 'ENOMEM' });
        return spawn(...a);
      },
    });
    s.ready.catch(() => {});
    assert.ok(s.settingsFile && fs.existsSync(s.settingsFile), 'the settings file was written');
    const ev = await ended;
    assert.equal(ev.code, 127);
    assert.match(ev.why, /ENOMEM/);
    assert.equal(n, 2);
    assert.equal(lines('runs').length, 0, 'the program never ran');
    assert.equal(fs.existsSync(s.settingsFile), false, 'the settings file is cleaned');
    await s.ended;
    await new Promise((r) => setTimeout(r, 20));
    assert.deepEqual(thrown, []);
  } finally {
    process.off('uncaughtException', caught);
  }
});
