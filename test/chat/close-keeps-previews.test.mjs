// Must-fix 4 of the Preview feature: archiving a chat whose preview runs, with "Keep it running", leaves the preview's
// terminal (a shell named preview-…) alone; the chat's other shells end as before. Without keepPreviews every shell
// of the chat ends, as before. Through a real dashboard (createServer), the coding tool a stand-in.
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

test('4: Keep it running at an archive leaves the preview terminal; without it every shell of the chat ends', { timeout: 120_000, skip: SHELL_STANDINS.skip }, async (t) => {
  const box = sandbox('close-keeps-previews');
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
  // The shells a close ends, seen at the dashboard's terminal backend.
  const be = app.backend;
  assert.ok(be && typeof be.kill === 'function', 'the dashboard backend');
  const was = be.kill.bind(be);
  be.kill = async (n) => {
    killed.push(n);
    return was(n).catch(() => {});
  };
  for (const [keep, tag] of [[true, 'keep'], [false, 'all']]) {
    const made = await owner('POST', '/api/chats', { dir: shop, profile: 'max', permissionMode: 'manual', text: 'hello' });
    assert.equal(made.status, 200, JSON.stringify(made.json));
    const id = made.json.id;
    chatF.madeShell(id, `preview-${tag}01`);
    chatF.madeShell(id, `term-${tag}01`);
    killed.length = 0;
    const r = await owner('POST', `/api/chats/${id}/close`, keep ? { keepPreviews: true } : {});
    assert.equal(r.status, 200, JSON.stringify(r.json));
    if (keep) assert.deepEqual(killed, [`term-${tag}01`], 'the preview terminal stays');
    else assert.deepEqual(killed.sort(), [`preview-${tag}01`, `term-${tag}01`]);
  }
});
