// The second temporary address started by the command inside an App chat's scope (`hoprig desk` or `hoprig addons`
// run by that chat) gets a scope of its own beside the dashboard, as the router and a gateway do, so the chat's end
// does not end it; where systemd-run cannot make one it starts as before and one line says so. Stand-ins for
// systemd-run, cloudflared and this process's cgroup; nothing real of systemd is run.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { sandbox } from '../server/helpers.mjs';
import { resetScopes, scopesForChat } from '../../src/server/service/scopes.mjs';

const box = sandbox('publiclinkscope');
const LINUX = { skip: process.platform !== 'linux' && 'scopes are a Linux feature' };
const BASE = '/user.slice/user-1000.slice/user@1000.service';
const ID = '1a2b3c4d-5e6f-4a1b-8c2d-3e4f5a6b7c8d';
const CHAT = `0::${BASE}/hoprig.slice/hoprig-chats.slice/hoprig-chat-${ID}-mf0x1a00.scope\n`;
const PORT = 7976;
const f = (n) => path.join(box.root, n);
const script = (name, body) => {
  fs.mkdirSync(path.dirname(f(name)), { recursive: true });
  fs.writeFileSync(f(name), body, { mode: 0o755 });
  return f(name);
};
script('bin/cloudflared', `#!${process.execPath}
console.error('INF |  https://scope-words.trycloudflare.com  |');
console.error('INF Registered tunnel connection connIndex=0');
setInterval(() => {}, 1 << 30);
`);
process.env.PATH = `${f('bin')}${path.delimiter}${process.env.PATH}`;
const STANDINS = {
  works: script('run-works', `#!/bin/sh\necho "$*" >> "${f('calls')}"\nwhile [ "$1" != -- ]; do shift; done; shift\nexec "$@"\n`),
  fails: script('run-fails', `#!/bin/sh\necho "$*" >> "${f('calls')}"\nexit 1\n`),
};
const { saveConfig } = await import('../../src/config.mjs');
saveConfig({ server: { port: 7971 } });
const P = await import('../../src/addons/publiclink.mjs');
test.after(async () => {
  await P.stopService();
  resetScopes();
  box.cleanup();
});

const inChat = (kind) => scopesForChat({
  platform: 'linux', env: { HOPRIG_CHILD_OOM_SCORE: '200' }, total: 16 * 1024 ** 3, readDir: () => [], log: () => {},
  find: (c) => (c === 'systemd-run' ? STANDINS[kind] : null),
  readFile: (p) => (p === '/proc/self/cgroup' ? CHAT : null),
  run: async (cmd, args) => ({ ok: true, stdout: `$HOPRIG_PROBE\n0::${BASE}/hoprig.slice/hoprig-chats.slice/${args.find((a) => a.startsWith('--unit=')).slice(7)}.scope\n` }),
});
const look = async () => ({ status: 401, headers: new Headers(), text: async () => '<form>password</form>' });

for (const [name, kind] of [['a scope of its own', 'works'], ['systemd-run fails: started as before, and one line says so', 'fails']]) {
  test(`publiclinkscope: inside a chat, ${name}`, LINUX, async () => {
    fs.rmSync(f('calls'), { force: true });
    resetScopes();
    assert.equal(await inChat(kind), ID);
    const said = [];
    const err = console.error;
    console.error = (l) => said.push(String(l));
    try {
      const r = await P.temporarySteps['add-service']({ port: PORT, confirmed: true }, { notify: async () => ({}), fetchImpl: look, waitMs: 10_000 });
      assert.equal(r.ok, true, r.error);
      assert.equal(r.url, 'https://scope-words.trycloudflare.com');
      const calls = fs.readFileSync(f('calls'), 'utf8').split('\n').filter(Boolean);
      assert.equal(calls.length, 1);
      assert.match(calls[0], /--unit=hoprig-gateway-publiclink-[0-9a-z]+ .*scopegate\.sh .*cloudflared tunnel /);
      assert.doesNotMatch(calls[0], /--slice=/, 'beside the dashboard, not among the chats');
      const line = said.filter((l) => /chat's scope/.test(l));
      assert.equal(line.length, kind === 'fails' ? 1 : 0, said.join(' | '));
      assert.ok(P.serviceStatus(), 'recorded as ours');
      assert.equal((await P.stopService()).ok, true);
      assert.equal(P.serviceStatus(), null);
    } finally {
      console.error = err;
      resetScopes();
    }
  });
}
