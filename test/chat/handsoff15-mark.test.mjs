// HANDSOFF-15: a chat's own Hands-off switch brings the hook's cheap gate (the marker server/handsoff.mjs keeps in the
// state folder) in step at once: turned on while no other switch is on, the chat is held without a dashboard restart;
// turned off again, the marker goes. Against the real dashboard (createServer) and the stand-in Claude Code.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { sandbox } from '../server/helpers.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FAKE_CLAUDE = path.join(HERE, 'fixtures', 'fake-claude.mjs');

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
        } catch {
          /* not JSON */
        }
        resolve({ status: res.statusCode, json, headers: res.headers });
      });
    });
    req.on('error', reject);
    if (data) req.write(data);
    req.end();
  });
}

test('HANDSOFF-15: a chat turned on with every other switch off is held at once, and Off lets it go', { timeout: 60_000, skip: process.platform === 'win32' && 'Hands-off is not offered on Windows' }, async (t) => {
  const box = sandbox('handsoff15');
  const proj = path.join(box.root, 'work', 'proj');
  fs.mkdirSync(proj, { recursive: true });
  const { saveConfig } = await import('../../src/config.mjs');
  const { writeProfile } = await import('../../src/profiles.mjs');
  const { hashPassword } = await import('../../src/server/auth.mjs');
  const { createServer } = await import('../../src/server/server.mjs');
  saveConfig({ server: { backend: 'pty', roots: [path.join(box.root, 'work')], passwordHash: await hashPassword('pw-for-tests') } });
  writeProfile('sub', { label: 'Main' });
  const app = createServer({
    watchTickMs: 300, dashboardFile: false,
    chat: { command: { command: process.execPath, args: [FAKE_CLAUDE] }, resolveEnv: async () => ({ ...process.env }), idleMs: 400 },
  });
  const { port } = await app.listen(0, '127.0.0.1');
  const base = `http://127.0.0.1:${port}`;
  t.after(async () => {
    await app.close();
    box.cleanup();
  });
  const login = await request(base, 'POST', '/api/login', { body: { password: 'pw-for-tests' } });
  assert.equal(login.status, 200);
  const cookie = login.headers['set-cookie'][0].split(';')[0];
  const owner = (method, p, body) => request(base, method, p, { body, headers: { Cookie: cookie } });

  const mark = path.join(box.state, 'handsoff-active');
  const id = (await owner('POST', '/api/chats', { dir: proj, profile: 'sub' })).json.id;
  assert.equal(fs.existsSync(mark), false, 'no switch is on anywhere: the hook does not start');

  assert.deepEqual((await owner('POST', `/api/chats/${id}/handsoff`, { on: true })).json, { on: true });
  assert.equal(fs.existsSync(mark), true, 'the chat\'s own On starts the hook at once, without a restart');

  assert.deepEqual((await owner('POST', `/api/chats/${id}/handsoff`, { on: false })).json, { on: false });
  assert.equal(fs.existsSync(mark), false, 'Off again: with no switch on, the marker goes');
});
