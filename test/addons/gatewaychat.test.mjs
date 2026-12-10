// cliscope: a gateway started outside the dashboard (the CLI) by a program inside an App chat's scope gets a scope of
// its own, as the dashboard gives it, at the dashboard's out-of-memory score; where systemd-run cannot make it, the
// start runs as before and says in one line that the gateway ends with the chat; outside a chat nothing changes.
// Stand-ins for systemd-run and for this process's cgroup; nothing real of systemd is run.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { sandbox } from '../server/helpers.mjs';
import { ownPort } from '../preview/ownports.mjs';
import { resetScopes, scopesForChat, scopesOn } from '../../src/server/service/scopes.mjs';

const box = sandbox('gatewaychat');
const LINUX = { skip: process.platform !== 'linux' && 'scopes are a Linux feature' };
const BASE = '/user.slice/user-1000.slice/user@1000.service';
const ID = '0f1e2d3c-4b5a-4968-8776-655443322110';
const CHAT = `0::${BASE}/hoprig.slice/hoprig-chats.slice/hoprig-chat-${ID}-mf0x1a00.scope\n`;
const TERMINAL = '0::/user.slice/user-1000.slice/session-4.scope\n';
const f = (n) => path.join(box.root, n);
const server = f('server.mjs');
// The gateway's stand-in says its pid and the out-of-memory score it started with.
fs.writeFileSync(server, `import fs from 'node:fs';
import http from 'node:http';
fs.appendFileSync(${JSON.stringify(f('runs'))}, process.pid + ' ' + fs.readFileSync('/proc/self/oom_score_adj', 'utf8').trim() + '\\n');
http.createServer((q, s) => s.end('relay')).listen(Number(process.argv[process.argv.indexOf('--port') + 1]), '127.0.0.1');
`);
const prog = f('relay');
fs.writeFileSync(prog, `#!/bin/sh\nexec "${process.execPath}" "${server}" "$@"\n`, { mode: 0o755 });
const script = (name, body) => {
  fs.writeFileSync(f(name), `#!/bin/sh\n${body}\n`, { mode: 0o755 });
  return f(name);
};
const STANDINS = {
  fails: script('run-fails', `echo "$*" >> "${f('calls')}"\necho 'Failed to connect to user scope bus via local transport: No such file or directory' >&2\nexit 1`),
  works: script('run-works', `echo "$*" >> "${f('calls')}"\nwhile [ "$1" != -- ]; do shift; done; shift\nexec "$@"`),
};
const lines = (n) => (fs.existsSync(f(n)) ? fs.readFileSync(f(n), 'utf8').split('\n').filter(Boolean) : []);
const ownScore = () => Number(fs.readFileSync('/proc/self/oom_score_adj', 'utf8'));
const pids = [];
test.after(() => {
  resetScopes();
  for (const pid of pids) try { process.kill(pid, 'SIGKILL'); } catch { /* gone */ }
  box.cleanup();
});

const { saveConfig } = await import('../../src/config.mjs');
const G = await import('../../src/addons/gateways.mjs');
const { findAddon } = await import('../../src/addons/index.mjs');
saveConfig({ server: { port: 7433 } });

// As the CLI asks it before its start; the start itself asks again and gets the same answer.
const here = (kind, cgroup) => scopesForChat({
  platform: 'linux', env: { HOPRIG_CHILD_OOM_SCORE: '200' }, total: 16 * 1024 ** 3, readDir: () => [],
  find: (c) => (c === 'systemd-run' ? STANDINS[kind] : null),
  readFile: (p) => (p === '/proc/self/cgroup' ? cgroup : null),
  run: async (cmd, args) => ({ ok: true, stdout: `$HOPRIG_PROBE\n0::${BASE}/hoprig.slice/hoprig-chats.slice/${args.find((a) => a.startsWith('--unit=')).slice(7)}.scope\n` }),
});

async function startOnce() {
  const said = [];
  const before = console.error;
  console.error = (...a) => said.push(a.join(' '));
  let r;
  try {
    r = await findAddon('relay').start();
  } finally {
    console.error = before;
  }
  assert.equal(r.ok, true, r.error);
  const runs = lines('runs').map((l) => l.split(' ').map(Number));
  pids.push(...runs.map(([pid]) => pid));
  assert.deepEqual(await findAddon('relay').stop(), { ok: true });
  return { said, runs, calls: lines('calls') };
}

const CASES = [
  ['inside a chat, systemd-run works: its own gateway scope at the dashboard score, nothing said', 'works', CHAT],
  ['inside a chat, systemd-run fails: started as before, in the chat, and one line says so', 'fails', CHAT],
  ['outside a chat (a terminal): no scope, the score as it was, nothing said', 'works', TERMINAL],
];
for (const [name, kind, cgroup] of CASES) {
  test(`cliscope: ${name}`, LINUX, async (t) => {
    for (const n of ['calls', 'runs']) fs.rmSync(f(n), { force: true });
    resetScopes();
    const inChat = cgroup === CHAT;
    assert.equal(await here(kind, cgroup), inChat ? ID : null);
    const port = await ownPort();
    const d = await G.addDefinition({ id: 'relay', title: 'Relay', bin: prog, port });
    assert.equal(d.ok, true, d.error);
    const own = ownScore();
    try {
      // The case of a chat for real: the starting process above the dashboard's score, allowed to go down to it.
      if (inChat && kind === 'works') {
        if (own < 200) fs.writeFileSync('/proc/self/oom_score_adj', '200'); // raising is always allowed
        try {
          fs.writeFileSync('/proc/self/oom_score_adj', '100');
        } catch (e) {
          return t.skip(`this process may not go down to 100 (${e.code || e.message}): the floor of its score is above it`);
        }
        fs.writeFileSync('/proc/self/oom_score_adj', '200');
      }
      const from = ownScore();
      const { said, runs, calls } = await startOnce();
      assert.equal(runs.length, 1, 'the gateway ran once');
      const [, score] = runs[0];
      if (inChat && kind === 'works') {
        assert.equal(calls.length, 1);
        assert.match(calls[0], /^--user --scope --quiet --collect --expand-environment=no --unit=hoprig-gateway-relay-[0-9a-z]+ -p TimeoutStopSec=10 -- \/bin\/sh \S*scopegate\.sh /);
        assert.doesNotMatch(calls[0], /--slice=/);
        assert.equal(scopesOn(), true);
        assert.deepEqual(said, []);
        assert.equal(score, 100, 'the score of the dashboard, not the chat');
      } else if (inChat) {
        assert.equal(calls.length, 1, 'tried once');
        assert.equal(scopesOn(), false);
        assert.equal(said.length, 1, said.join('\n'));
        assert.match(said[0], /^Relay runs inside this chat's scope and ends with this chat \(archived, deleted or put aside\): a scope of its own could not be made here\.$/);
        assert.equal(score, from, 'started as before');
      } else {
        assert.equal(calls.length, 0, 'no systemd-run');
        assert.equal(scopesOn(), false);
        assert.deepEqual(said, []);
        assert.equal(score, from);
      }
      assert.equal(ownScore(), from, 'the starting process is back at its own score');
    } finally {
      if (ownScore() !== own) fs.writeFileSync('/proc/self/oom_score_adj', String(own));
      G.removeDefinition('relay');
      resetScopes();
    }
  });
}
