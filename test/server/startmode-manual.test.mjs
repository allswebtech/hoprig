// LBL-5 (CHATS-16): a terminal started from New session with no mode chosen and no default mode in Settings started in
// Claude Code's own default mode (auto in 2.1.333: it acts without asking). Such a start is Manual, as the page says.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { launched, sandbox } from './helpers.mjs';

const box = sandbox('startmode');
test.after(() => box.cleanup());
const work = path.join(box.root, 'work');
fs.mkdirSync(work);

const { saveConfig } = await import('../../src/config.mjs');
const { writeProfile } = await import('../../src/profiles.mjs');
const { hashPassword } = await import('../../src/server/auth.mjs');
const { createServer } = await import('../../src/server/server.mjs');

saveConfig({ launcher: ['L'], server: { roots: [box.root], passwordHash: await hashPassword('right-password') } });
writeProfile('gw', { label: 'Gateway', env: { ANTHROPIC_BASE_URL: 'http://127.0.0.1:9', ANTHROPIC_AUTH_TOKEN: 'gw-key-0123456789' } });

const created = [];
const backend = {
  kind: 'pty', capabilities: {},
  list: async () => [],
  capture: async () => '',
  create: async ({ name, dir, argv }) => {
    created.push({ name, dir, argv });
    return { name, id: `pty-${created.length}` };
  },
  respawn: async () => {},
};

const modeOf = (argv) => {
  const a = launched(argv);
  const i = a.lastIndexOf('--permission-mode');
  return i < 0 ? null : a[i + 1];
};

test('LBL-5: a start with no mode chosen and no default mode starts in Manual; a chosen mode or a default stays', async () => {
  const app = createServer({ backend, watch: false });
  const { port } = await app.listen(0, '127.0.0.1');
  const base = `http://127.0.0.1:${port}`;
  try {
    const login = await fetch(`${base}/api/login`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base }, body: JSON.stringify({ password: 'right-password' }) });
    const cookie = login.headers.get('set-cookie').split(';')[0];
    const start = async (body) => {
      const r = await fetch(`${base}/api/sessions`, { method: 'POST', headers: { Origin: base, Cookie: cookie, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      assert.equal(r.status, 200, await r.text());
      return modeOf(created.at(-1).argv);
    };
    assert.equal(await start({ dir: work, profile: 'gw', mode: 'new' }), 'manual', 'nothing chosen: Manual');
    assert.equal(await start({ dir: work, profile: 'gw', mode: 'new', permissionMode: null }), 'manual');
    assert.equal(await start({ dir: work, profile: 'gw', mode: 'new', permissionMode: 'plan' }), 'plan', 'a chosen mode is kept');
    // A default mode in Settings → New sessions is the launcher's to add (config.mjs sessionArgs): the route adds none.
    saveConfig({ sessionDefaults: { permissionMode: 'acceptEdits' } });
    assert.equal(await start({ dir: work, profile: 'gw', mode: 'new' }), null, 'the default is left to the launcher');
    saveConfig({ sessionDefaults: {} });
  } finally {
    await app.close();
  }
});
