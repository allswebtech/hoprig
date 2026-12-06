// A chat pushed out when too many are open (50): what happens to the shells made for it. Archive ends them
// (close-keeps-previews.test.mjs); this looks at the push-out of feature.mjs openChat. Through a real dashboard
// (createServer), the coding tool a stand-in; no chat here starts a process (no first message).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { sandbox } from '../server/helpers.mjs';
import { SHELL_STANDINS } from '../seal.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FAKE_CLAUDE = path.join(HERE, 'fixtures', 'fake-claude.mjs');
const FAKE_SESSION = path.join(HERE, '..', 'assistant', 'fixtures', 'fake-session.mjs');

function request(base, method, p, { body, headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const data = body === undefined ? null : JSON.stringify(body);
    const req = http.request(new URL(p, base), { method, headers: { ...(data ? { 'Content-Type': 'application/json', Origin: base } : {}), ...headers } }, (res) => {
      let t = '';
      res.on('data', (c) => (t += c));
      res.on('end', () => {
        let json = null;
        try {
          json = JSON.parse(t);
        } catch { /* not JSON */ }
        resolve({ status: res.statusCode, json });
      });
    });
    req.on('error', reject);
    if (data) req.write(data);
    req.end();
  });
}

test('a chat pushed out by the 51st open chat: the shells made for it end', { timeout: 120_000, skip: SHELL_STANDINS.skip }, async (t) => {
  const box = sandbox('evict-shells');
  const shop = path.join(box.root, 'work', 'shop');
  fs.mkdirSync(shop, { recursive: true });
  const { saveConfig } = await import('../../src/config.mjs');
  const { writeProfile } = await import('../../src/profiles.mjs');
  const { hashPassword } = await import('../../src/server/auth.mjs');
  const { createServer } = await import('../../src/server/server.mjs');
  saveConfig({ launcher: [process.execPath, FAKE_SESSION], server: { backend: 'pty', roots: [path.join(box.root, 'work')], passwordHash: await hashPassword('pw-for-tests') } });
  writeProfile('max', { label: 'Max', env: { CLAUDE_CODE_OAUTH_TOKEN: 'sk-' + 'ant-oat-test-abcdefghij' } });
  const app = createServer({ watchTickMs: 300, dashboardFile: false, chat: { command: { command: process.execPath, args: [FAKE_CLAUDE] }, idleMs: 30_000 } });
  const { port } = await app.listen(0, '127.0.0.1');
  const base = `http://127.0.0.1:${port}`;
  t.after(async () => {
    await app.close();
    box.cleanup();
  });
  const cookie = await new Promise((resolve) => {
    const req = http.request(new URL('/api/login', base), { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base } }, (res) => {
      res.resume();
      resolve(res.headers['set-cookie'][0].split(';')[0]);
    });
    req.end(JSON.stringify({ password: 'pw-for-tests' }));
  });
  const owner = (method, p, body) => request(base, method, p, { body, headers: { Cookie: cookie } });
  const chatF = app.features.find((f) => f.name === 'chat');
  const killed = [];
  const be = app.backend;
  assert.ok(be && typeof be.kill === 'function', 'the dashboard backend');
  const was = be.kill.bind(be);
  be.kill = async (n) => {
    killed.push(n);
    return was(n).catch(() => {});
  };
  const first = await owner('POST', '/api/chats', { dir: shop, profile: 'max' });
  assert.equal(first.status, 200, JSON.stringify(first.json));
  chatF.madeShell(first.json.id, 'term-old01');
  for (let i = 0; i < 50; i++) assert.equal((await owner('POST', '/api/chats', { dir: shop, profile: 'max' })).status, 200);
  assert.equal((await owner('GET', `/api/chats/${first.json.id}`)).status, 404, 'pushed out');
  for (let i = 0; i < 50 && !killed.includes('term-old01'); i++) await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(killed, ['term-old01'], 'the shell made for the pushed-out chat ends with it');
});
