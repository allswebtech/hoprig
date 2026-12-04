// HANDSOFF-6: a folder a request names that the dashboard may not open is refused in the page's words, the same as the
// Hands-off route says it (src/server/handsoff.mjs): "outside the folders Hoprig may open (Settings → Security and
// sign-in)", never "the allowed roots", a name the page never uses. A folder that is not there is said apart.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { sandbox } from '../server/helpers.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const FAKE_CLAUDE = path.join(ROOT, 'test', 'chat', 'fixtures', 'fake-claude.mjs');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
// The Hands-off route's own sentence, read from its source, so the two cannot drift apart.
const OUTSIDE = /'(This folder is outside the folders Hoprig may open[^']*)'/.exec(read('src/server/handsoff.mjs'))[1];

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

test('HANDSOFF-6: no refusal a person reads in the chat routes or in Tia\'s runs names "the allowed roots"', () => {
  for (const f of ['src/chat/feature.mjs', 'src/chat/deletes.mjs', 'src/assistant/ops.mjs']) {
    const code = read(f).split('\n').filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l)).join('\n');
    assert.doesNotMatch(code, /['`"][^'`"\n]*allowed roots/, `${f}: a string a person reads`);
  }
});

test('HANDSOFF-6: a chat outside the folders, or in a folder that is not there, is refused in plain words', { timeout: 60_000, skip: process.platform === 'win32' && 'the stand-ins are POSIX' }, async (t) => {
  const box = sandbox('handsoff6');
  const work = path.join(box.root, 'work');
  const outside = path.join(box.root, 'elsewhere');
  fs.mkdirSync(path.join(work, 'proj'), { recursive: true });
  fs.mkdirSync(outside, { recursive: true });
  const { saveConfig } = await import('../../src/config.mjs');
  const { writeProfile } = await import('../../src/profiles.mjs');
  const { hashPassword } = await import('../../src/server/auth.mjs');
  const { createServer } = await import('../../src/server/server.mjs');
  const { createOps } = await import('../../src/assistant/ops.mjs');
  saveConfig({ server: { backend: 'pty', roots: [work], passwordHash: await hashPassword('pw-for-tests') } });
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
  const cookie = login.headers['set-cookie'][0].split(';')[0];
  const owner = (method, p, body) => request(base, method, p, { body, headers: { Cookie: cookie } });

  const out = await owner('POST', '/api/chats', { dir: outside, profile: 'sub' });
  assert.deepEqual([out.status, out.json && out.json.error], [400, OUTSIDE]);
  const lead = await owner('GET', `/api/chats/lead?dir=${encodeURIComponent(outside)}`);
  assert.deepEqual([lead.status, lead.json && lead.json.error], [400, OUTSIDE]);
  const gone = path.join(work, 'not-there');
  const miss = await owner('POST', '/api/chats', { dir: gone, profile: 'sub' });
  assert.deepEqual([miss.status, miss.json && miss.json.error], [400, `There is no folder at ${gone}.`], 'a folder that is not there is not called outside');
  const del = await owner('POST', '/api/chats/delete', { conversations: [{ dir: outside, id: '00000000-0000-4000-8000-000000000000' }] });
  assert.deepEqual([del.status, del.json && del.json.error], [400, OUTSIDE]);

  // Tia's command runs on this computer (ops.mjs): the same words; nothing runs.
  const ops = createOps({ ctx: { config: () => ({ server: { roots: [work] } }) }, runShell: () => assert.fail('nothing runs'), runAdmin: () => assert.fail('nothing runs') });
  await assert.rejects(() => ops.runHere({ command: 'true', cwd: outside }), (e) => e.status === 400 && e.message === OUTSIDE);
  await assert.rejects(() => ops.runAdmin({ computer: 'this', argv: ['sudo', 'id'], cwd: outside }), (e) => e.status === 400 && e.message === OUTSIDE);
});
