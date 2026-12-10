// The router of `hoprig <profile>` started by a program inside an App chat's scope (an agent of that chat ran it) gets
// a scope of its own beside the dashboard, at the dashboard's out-of-memory score, as the CLI's gateway start does
// (test/addons/gatewaychat.test.mjs); where systemd-run cannot make it, the router starts as before and one line says
// that it ends with the chat; outside a chat nothing changes. Stand-ins for systemd-run and for this process's cgroup;
// the router is this checkout's, on a port of the test's own; nothing real of systemd is run.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { sandbox } from '../server/helpers.mjs';
import { ownPort } from '../preview/ownports.mjs';
import { resetScopes, scopesForChat, scopesOn } from '../../src/server/service/scopes.mjs';

const box = sandbox('routerscope');
const LINUX = { skip: process.platform !== 'linux' && 'scopes are a Linux feature' };
const BASE = '/user.slice/user-1000.slice/user@1000.service';
const ID = '1a2b3c4d-5e6f-4a1b-8c2d-3e4f5a6b7c8d';
const CHAT = `0::${BASE}/hoprig.slice/hoprig-chats.slice/hoprig-chat-${ID}-mf0x1a00.scope\n`;
const TERMINAL = '0::/user.slice/user-1000.slice/session-4.scope\n';
const f = (n) => path.join(box.root, n);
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
const R = await import('../../src/router.mjs');

// As the launcher's process asks it before its start (ensureRouter asks again and gets the same answer).
const here = (kind, cgroup) => scopesForChat({
  platform: 'linux', env: { HOPRIG_CHILD_OOM_SCORE: '200' }, total: 16 * 1024 ** 3, readDir: () => [],
  find: (c) => (c === 'systemd-run' ? STANDINS[kind] : null),
  readFile: (p) => (p === '/proc/self/cgroup' ? cgroup : null),
  run: async (cmd, args) => ({ ok: true, stdout: `$HOPRIG_PROBE\n0::${BASE}/hoprig.slice/hoprig-chats.slice/${args.find((a) => a.startsWith('--unit=')).slice(7)}.scope\n` }),
});

async function startOnce() {
  const said = [];
  const url = await R.ensureRouter({ say: (w) => said.push(w) });
  const up = await (await fetch(`${url}/__router`)).json();
  pids.push(up.pid);
  const score = Number(fs.readFileSync(`/proc/${up.pid}/oom_score_adj`, 'utf8'));
  process.kill(up.pid, 'SIGTERM');
  for (let i = 0; i < 50 && (await R.routerNow()).running !== false; i++) await new Promise((r) => setTimeout(r, 100));
  return { said, score, calls: lines('calls') };
}

const CASES = [
  ['inside a chat, systemd-run works: its own scope beside the dashboard at the dashboard score, nothing said', 'works', CHAT],
  ['inside a chat, systemd-run fails: started as before, in the chat, and one line says so', 'fails', CHAT],
  ['outside a chat (a terminal): no scope, the score as it was, nothing said', 'works', TERMINAL],
];
for (const [name, kind, cgroup] of CASES) {
  test(`routerscope: ${name}`, LINUX, async (t) => {
    fs.rmSync(f('calls'), { force: true });
    resetScopes();
    const inChat = cgroup === CHAT;
    assert.equal(await here(kind, cgroup), inChat ? ID : null);
    saveConfig({ router: { port: await ownPort() } });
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
      const { said, score, calls } = await startOnce();
      if (inChat && kind === 'works') {
        assert.equal(calls.length, 1);
        assert.match(calls[0], /^--user --scope --quiet --collect --expand-environment=no --unit=hoprig-gateway-router-[0-9a-z]+ -p TimeoutStopSec=10 -- \/bin\/sh \S*scopegate\.sh /);
        assert.doesNotMatch(calls[0], /--slice=/);
        assert.match(calls[0], / router$/, 'the router itself runs inside it');
        assert.equal(scopesOn(), true);
        assert.deepEqual(said, []);
        assert.equal(score, 100, 'the score of the dashboard, not the chat');
      } else if (inChat) {
        assert.equal(calls.length, 1, 'tried once');
        assert.equal(scopesOn(), false);
        assert.equal(said.length, 1, said.join('\n'));
        assert.match(said[0], /^The router runs inside this chat's scope and ends with this chat \(archived, deleted or put aside\): a scope of its own could not be made here\.$/);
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
      resetScopes();
    }
  });
}

// The dashboard's own start of the router (a chat's run, chat/run.mjs) is not inside a chat: with the dashboard's
// scopes on it still starts as it always did, in the dashboard's unit.
test('routerscope: the dashboard with scopes on starts the router as before', LINUX, async () => {
  fs.rmSync(f('calls'), { force: true });
  resetScopes();
  const { probeScopes } = await import('../../src/server/service/scopes.mjs');
  const on = await probeScopes({
    platform: 'linux', env: { HOPRIG_CHILD_OOM_SCORE: '200' }, total: 16 * 1024 ** 3, readDir: () => [], log: () => {},
    find: (c) => (c === 'systemd-run' ? STANDINS.works : null),
    readFile: (p) => (p === '/proc/self/cgroup' ? `0::${BASE}/hoprig.slice/hoprig.service\n` : null),
    run: async (cmd, args) => ({ ok: true, stdout: `$HOPRIG_PROBE\n0::${BASE}/hoprig.slice/hoprig-chats.slice/${args.find((a) => a.startsWith('--unit=')).slice(7)}.scope\n` }),
  });
  assert.equal(on, true);
  saveConfig({ router: { port: await ownPort() } });
  try {
    const { said, calls } = await startOnce();
    assert.deepEqual(calls, [], 'no scope of its own');
    assert.deepEqual(said, []);
  } finally {
    resetScopes();
  }
});
