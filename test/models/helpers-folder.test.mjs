// The folder memory of "Helpers run on" (src/chat/folders.mjs, src/chat/feature.mjs leadOf): it holds helpers only
// when the person chose them in a chat of that folder (at its start, in the sheet This session, or by saying it).
// Otherwise the key is absent and Settings, New sessions decides. Before, every chat wrote `helpers: null`, so in a
// folder where any chat had run, Settings' value never reached a new chat.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { sandbox } from '../server/helpers.mjs';
import { SHELL_STANDINS } from '../seal.mjs';

const FAKE_CLAUDE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'chat', 'fixtures', 'fake-claude.mjs');
const box = sandbox('helpers-folder');
test.after(() => box.cleanup());
const { writeProfile } = await import('../../src/profiles.mjs');
writeProfile('max', { label: 'Max', env: { CLAUDE_CODE_OAUTH_TOKEN: 'sk-' + 'ant-oat-test-abcdefghij' } });
writeProfile('kimi', { label: 'Kimi', env: { ANTHROPIC_BASE_URL: 'http://127.0.0.1:8291', ANTHROPIC_AUTH_TOKEN: 'standin-kimi-key-0123' } });
writeProfile('glm', { label: 'Glm', env: { ANTHROPIC_BASE_URL: 'http://127.0.0.1:8292', ANTHROPIC_AUTH_TOKEN: 'standin-glm-key-01234' } });

function request(base, method, p, body, cookie) {
  return new Promise((resolve, reject) => {
    const data = body === undefined ? null : JSON.stringify(body);
    const req = http.request(new URL(p, base), { method, headers: { ...(data ? { 'Content-Type': 'application/json', Origin: base } : {}), ...(cookie ? { Cookie: cookie } : {}) } }, (res) => {
      let t = '';
      res.on('data', (c) => (t += c));
      res.on('end', () => resolve({ status: res.statusCode, json: (() => { try { return JSON.parse(t); } catch { return null; } })(), cookie: (res.headers['set-cookie'] || [''])[0].split(';')[0] }));
    });
    req.on('error', reject);
    if (data) req.write(data);
    req.end();
  });
}

test('helpers-folder: Settings reaches a folder where chats ran without a choice; a choice made there is kept for it', { timeout: 120_000, skip: SHELL_STANDINS.skip }, async (t) => {
  const work = path.join(box.root, 'work');
  const [x, y, z] = ['x', 'y', 'z'].map((n) => path.join(work, n));
  for (const d of [x, y, z]) fs.mkdirSync(d, { recursive: true });
  const { saveConfig } = await import('../../src/config.mjs');
  const { hashPassword } = await import('../../src/server/auth.mjs');
  const { createServer } = await import('../../src/server/server.mjs');
  saveConfig({ server: { backend: 'pty', roots: [work], passwordHash: await hashPassword('pw-for-tests') } });
  const app = createServer({ dashboardFile: false, chat: { command: { command: process.execPath, args: [FAKE_CLAUDE] }, resolveEnv: async () => ({ ...process.env }), idleMs: 30_000 } });
  t.after(() => app.close());
  const { port } = await app.listen(0, '127.0.0.1');
  const base = `http://127.0.0.1:${port}`;
  const cookie = (await request(base, 'POST', '/api/login', { password: 'pw-for-tests' })).cookie;
  const owner = (m, p, b) => request(base, m, p, b, cookie);
  const helpersOf = async (dir, b = {}) => {
    const r = await owner('POST', '/api/chats', { dir, profile: 'max', ...b });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    return { id: r.json.id, helpers: (await owner('GET', `/api/chats/${r.json.id}`)).json.helpers };
  };

  // Not chosen: a chat with Lead on and no helpers chosen, then one on Settings' value, leave no helpers in the folder's memory.
  assert.equal((await helpersOf(x, { lead: true })).helpers, null);
  await owner('POST', '/api/settings', { sessionDefaults: { lead: true, helpers: { provider: 'kimi' } } });
  assert.deepEqual((await helpersOf(x)).helpers, { provider: 'kimi' }, 'Settings reaches a folder where a Lead chat ran without a choice of helpers');
  await owner('POST', '/api/settings', { sessionDefaults: { lead: true, helpers: { provider: 'glm' } } });
  assert.deepEqual((await helpersOf(x)).helpers, { provider: 'glm' }, 'a changed Settings reaches it too');
  const mem = () => JSON.parse(fs.readFileSync(path.join(box.state, 'chat-folders.json'), 'utf8'));
  assert.ok(!('helpers' in mem()[x]), JSON.stringify(mem()[x]));

  // Chosen in the sheet: kept for the folder over Settings, also by a chat that took it from there.
  const inY = await helpersOf(y);
  assert.equal((await owner('POST', `/api/chats/${inY.id}/settings`, { helpers: { provider: 'kimi' } })).status, 200);
  assert.deepEqual((await helpersOf(y)).helpers, { provider: 'kimi' }, 'the folder\'s choice wins over Settings');
  assert.deepEqual((await helpersOf(y)).helpers, { provider: 'kimi' }, 'and stays after a chat that took it from the folder');

  // Chosen at the start: this chat's own provider, kept for the folder.
  assert.equal((await helpersOf(z, { lead: true, helpers: null })).helpers, null);
  assert.equal((await helpersOf(z)).helpers, null, 'the choice of the own provider is kept over Settings');
  assert.deepEqual(mem()[z].helpers, null);
});
