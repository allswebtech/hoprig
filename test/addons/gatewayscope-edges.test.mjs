// The gateway started by the command from inside an App chat where no scope of its own can be made: the one line it
// says is true in the two edges it was not (OPEN P2): a start that then fails says nothing (it runs nowhere), and a chat
// scope that also holds the terminals' tmux server is kept when the chat ends, so the line says that instead of "ends
// with this chat". And the command started inside the dashboard's own unit (the router's PRERUN) gives the gateway a
// scope of its own instead of leaving it in hoprig.service. Stand-ins for systemd-run and /proc; nothing real of
// systemd is run.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { sandbox } from '../server/helpers.mjs';
import { ownPort } from '../preview/ownports.mjs';
import * as S from '../../src/server/service/scopes.mjs';

const { probeScopes, resetScopes, scopesOn } = S;

const box = sandbox('gatewayscope-edges');
const LINUX = { skip: process.platform !== 'linux' && 'scopes are a Linux feature' };
const BASE = '/user.slice/user-1000.slice/user@1000.service';
const CHAT = '0f8fad5b-d9cb-469f-a165-70867728950e';
const CHAT_CG = `${BASE}/hoprig.slice/hoprig-chats.slice/hoprig-chat-${CHAT}-m3x01.scope`;
const f = (n) => path.join(box.root, n);
fs.writeFileSync(f('server.mjs'), `import fs from 'node:fs';
import http from 'node:http';
fs.appendFileSync(${JSON.stringify(f('runs'))}, process.pid + '\\n');
http.createServer((q, s) => s.end('relay')).listen(Number(process.argv[process.argv.indexOf('--port') + 1]), '127.0.0.1');
`);
const prog = f('relay');
fs.writeFileSync(prog, `#!/bin/sh\nexec "${process.execPath}" "${f('server.mjs')}" "$@"\n`, { mode: 0o755 });
const fails = f('relay-fails');
fs.writeFileSync(fails, '#!/bin/sh\nexit 3\n', { mode: 0o755 });
const works = f('run-works');
fs.writeFileSync(works, `#!/bin/sh\necho run >> "${f('calls')}"\nwhile [ "$1" != -- ]; do shift; done; shift\nexec "$@"\n`, { mode: 0o755 });
const count = (n) => (fs.existsSync(f(n)) ? fs.readFileSync(f(n), 'utf8').split('\n').filter(Boolean).length : 0);
test.after(() => {
  resetScopes();
  if (fs.existsSync(f('runs'))) for (const pid of fs.readFileSync(f('runs'), 'utf8').split('\n').filter(Boolean).map(Number)) try { process.kill(pid, 'SIGKILL'); } catch { /* gone */ }
  box.cleanup();
});

const { saveConfig } = await import('../../src/config.mjs');
const G = await import('../../src/addons/gateways.mjs');
const { findAddon } = await import('../../src/addons/index.mjs');
saveConfig({ server: { port: 7433 } });

/** The command's probe from inside `cgroup`; `holdsTmux`: that scope's members include a tmux server. */
const probeFrom = (cgroup, { systemdRun = null, holdsTmux = false } = {}) => probeScopes({
  platform: 'linux', env: { HOPRIG_CHILD_OOM_SCORE: '200' }, total: 16 * 1024 ** 3, readDir: () => [], log: () => {}, fromChat: true,
  find: (c) => (c === 'systemd-run' ? systemdRun : null),
  readFile: (p) => (p === '/proc/self/cgroup' ? `0::${cgroup}\n` : p === `/sys/fs/cgroup${cgroup}/cgroup.procs` ? '4321\n4322\n' : p === '/proc/4322/comm' ? (holdsTmux ? 'tmux: server\n' : 'node\n') : null),
  run: async (cmd, args) => ({ ok: true, stdout: `$HOPRIG_PROBE\n0::${BASE}/hoprig.slice/hoprig-chats.slice/${args.find((a) => a.startsWith('--unit=')).slice(7)}.scope\n` }),
});
async function withRelay(fn, bin = prog) {
  const port = await ownPort();
  const r = await G.addDefinition({ id: 'relay', title: 'Relay', bin, port });
  assert.equal(r.ok, true, r.error);
  const said = [];
  const err = console.error;
  console.error = (l) => said.push(String(l));
  try {
    return await fn(findAddon('relay'), said);
  } finally {
    console.error = err;
    G.removeDefinition('relay');
    resetScopes();
  }
}

test('P2: a start inside a chat that then fails says nothing about running in the chat\'s scope', LINUX, async () => {
  await probeFrom(CHAT_CG);
  assert.equal(scopesOn(), false, 'no systemd-run here: no scope of its own can be made');
  await withRelay(async (a, said) => {
    const s = await a.start();
    assert.equal(s.ok, false);
    assert.match(s.error, /stopped at once \(exit code 3\)/);
    assert.deepEqual(said.filter((l) => /chat's scope/.test(l)), [], said.join(' | '));
  }, fails);
});

test('P2: a start inside a chat whose scope could not be made (systemd-run failed) and that then fails says nothing about the chat\'s scope', LINUX, async () => {
  fs.rmSync(f('calls'), { force: true });
  const runFails = f('run-fails');
  fs.writeFileSync(runFails, `#!/bin/sh\necho run >> "${f('calls')}"\necho 'Failed to connect to user scope bus via local transport: No such file or directory' >&2\nexit 1\n`, { mode: 0o755 });
  assert.equal(await probeFrom(CHAT_CG, { systemdRun: runFails }), true, 'scopes are on until a start shows they cannot be made');
  await withRelay(async (a, said) => {
    const s = await a.start();
    assert.equal(s.ok, false);
    assert.equal(count('calls'), 1, 'the start went to systemd-run first');
    assert.equal(scopesOn(), false, 'then ran once more without a scope (the fallback)');
    assert.match(s.error, /stopped at once \(exit code 3\)/);
    assert.deepEqual(said.filter((l) => /chat's scope/.test(l)), [], said.join(' | '));
  }, fails);
});

test('P2: in a chat scope that also holds the terminals\' tmux server, the line says it is kept, not that it ends with the chat', LINUX, async () => {
  await probeFrom(CHAT_CG, { holdsTmux: true });
  await withRelay(async (a, said) => {
    const s = await a.start();
    assert.equal(s.ok, true, s.error);
    const line = said.filter((l) => /chat's scope/.test(l));
    assert.equal(line.length, 1, said.join(' | '));
    assert.match(line[0], /^Relay runs inside this chat's scope: a scope of its own could not be made here\. That scope also holds the terminals' tmux server, so it is kept when the chat ends, and Relay with it; the chat's memory limit still applies to it\.$/);
    assert.deepEqual(await a.stop(), { ok: true });
  });
  // Without the tmux server the line stays as it was.
  await probeFrom(CHAT_CG, { holdsTmux: false });
  await withRelay(async (a, said) => {
    assert.equal((await a.start()).ok, true);
    assert.match(said.find((l) => /chat's scope/.test(l)), /ends with this chat \(archived, deleted or put aside\)/);
    assert.deepEqual(await a.stop(), { ok: true });
  });
});

test('started by the command inside the dashboard\'s own unit (the router\'s PRERUN): a scope of its own, not hoprig.service', LINUX, async () => {
  fs.rmSync(f('calls'), { force: true });
  assert.equal(await probeFrom(`${BASE}/app.slice/hoprig.service`, { systemdRun: works }), true);
  assert.equal(S.fromDashboardUnit?.(), true);
  await withRelay(async (a, said) => {
    const s = await a.start();
    assert.equal(s.ok, true, s.error);
    assert.equal(count('calls'), 1, 'the start went through systemd-run');
    assert.deepEqual(said.filter((l) => /chat's scope/.test(l)), []);
    assert.deepEqual(await a.stop(), { ok: true });
  });
});
