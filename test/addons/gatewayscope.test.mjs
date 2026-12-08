// The gateway started in a scope (scopes.mjs) when systemd-run fails before it (the user manager's bus gone): it starts
// once without a scope, and the next start (a restart) goes without one at once, instead of failing again and again.
// Stand-ins for systemd-run; nothing real of systemd is run.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { sandbox } from '../server/helpers.mjs';
import { ownPort } from '../preview/ownports.mjs';
import { probeScopes, resetScopes, scopesOn } from '../../src/server/service/scopes.mjs';

const box = sandbox('gatewayscope');
const LINUX = { skip: process.platform !== 'linux' && 'scopes are a Linux feature' };
const BASE = '/user.slice/user-1000.slice/user@1000.service';
const f = (n) => path.join(box.root, n);
const server = f('server.mjs');
fs.writeFileSync(server, `import fs from 'node:fs';
import http from 'node:http';
fs.appendFileSync(${JSON.stringify(f('runs'))}, process.pid + '\\n');
http.createServer((q, s) => s.end('relay')).listen(Number(process.argv[process.argv.indexOf('--port') + 1]), '127.0.0.1');
`);
const prog = f('relay');
fs.writeFileSync(prog, `#!/bin/sh\nexec "${process.execPath}" "${server}" "$@"\n`, { mode: 0o755 });
const script = (name, body) => {
  fs.writeFileSync(f(name), `#!/bin/sh\n${body}\n`, { mode: 0o755 });
  return f(name);
};
const STANDINS = {
  fails: script('run-fails', `echo run >> "${f('calls')}"\necho 'Failed to connect to user scope bus via local transport: No such file or directory' >&2\nexit 1`),
  works: script('run-works', `echo run >> "${f('calls')}"\nwhile [ "$1" != -- ]; do shift; done; shift\nexec "$@"`),
};
const count = (n) => (fs.existsSync(f(n)) ? fs.readFileSync(f(n), 'utf8').split('\n').filter(Boolean).length : 0);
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

const probe = (kind, log) => probeScopes({
  platform: 'linux', env: { HOPRIG_CHILD_OOM_SCORE: '200' }, total: 16 * 1024 ** 3, readDir: () => [], log: (l) => log.push(l),
  find: (c) => (c === 'systemd-run' ? STANDINS[kind] : null),
  readFile: (p) => (p === '/proc/self/cgroup' ? `0::${BASE}/app.slice/hoprig.service\n` : null),
  run: async (cmd, args) => ({ ok: true, stdout: `$HOPRIG_PROBE\n0::${BASE}/hoprig.slice/hoprig-chats.slice/${args.find((a) => a.startsWith('--unit=')).slice(7)}.scope\n` }),
});

for (const kind of ['fails', 'works']) {
  test(`systemd-run that ${kind === 'fails' ? 'fails before the gateway: it starts without a scope, and so does its restart' : 'works: the gateway starts in its scope, once'}`, LINUX, async () => {
    for (const n of ['calls', 'runs']) fs.rmSync(f(n), { force: true });
    const log = [];
    assert.equal(await probe(kind, log), true);
    const port = await ownPort();
    const r = await G.addDefinition({ id: 'relay', title: 'Relay', bin: prog, port });
    assert.equal(r.ok, true, r.error);
    try {
      const a = findAddon('relay');
      const s = await a.start();
      assert.equal(s.ok, true, s.error);
      assert.equal(count('calls'), 1);
      assert.equal(count('runs'), 1, 'the gateway ran once');
      pids.push(...fs.readFileSync(f('runs'), 'utf8').split('\n').filter(Boolean).map(Number));
      assert.equal(scopesOn(), kind === 'works');
      assert.equal(log.length, kind === 'fails' ? 1 : 0);
      // A restart (the restart rule, or the owner's): no second try through a systemd-run that failed.
      assert.deepEqual(await a.stop(), { ok: true });
      const again = await a.start();
      assert.equal(again.ok, true, again.error);
      assert.equal(count('calls'), kind === 'fails' ? 1 : 2);
      assert.equal(count('runs'), 2);
      pids.push(...fs.readFileSync(f('runs'), 'utf8').split('\n').filter(Boolean).map(Number));
      assert.deepEqual(await a.stop(), { ok: true });
    } finally {
      G.removeDefinition('relay');
      resetScopes();
    }
  });
}
