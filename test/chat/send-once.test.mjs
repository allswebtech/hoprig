// A message sent twice after a lost connection is taken once: POST /api/chats/<id>/send { text, clientId } with the
// same clientId inside 10 minutes answers what the first one answered and adds nothing. The user event carries the
// clientId, so the phone app can tell a message that arrived from one that was lost.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { sandbox } from '../server/helpers.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FAKE_CLAUDE = path.join(HERE, 'fixtures', 'fake-claude.mjs');
const FAKE_SESSION = path.join(HERE, '..', 'assistant', 'fixtures', 'fake-session.mjs');

const { SendOnce } = await import('../../src/chat/sendonce.mjs');

test('SendOnce: the first run counts, the same key inside the window gives its answer, after the window it runs again', async () => {
  let now = 1000;
  const once = new SendOnce({ ms: 600_000, max: 3, now: () => now });
  let runs = 0;
  const run = async () => ({ n: ++runs });
  assert.deepEqual(await once.run('c1', 'key-aaaaaaaa', run), { n: 1 });
  assert.deepEqual(await once.run('c1', 'key-aaaaaaaa', run), { n: 1 }, 'same answer, not run again');
  assert.deepEqual(await once.run('c2', 'key-aaaaaaaa', run), { n: 2 }, 'the key belongs to its chat');
  now += 599_000;
  assert.deepEqual(await once.run('c1', 'key-aaaaaaaa', run), { n: 1 });
  now += 2_000;
  assert.deepEqual(await once.run('c1', 'key-aaaaaaaa', run), { n: 3 }, 'after ten minutes it is a new message');
  assert.deepEqual(await once.run('c1', null, run), { n: 4 }, 'no key: always runs');
  assert.deepEqual(await once.run('c1', null, run), { n: 5 });
});

test('SendOnce: two at the same time run once; a failed run is not remembered; the list stays small', async () => {
  const once = new SendOnce({ max: 3 });
  let runs = 0;
  let release;
  const gate = new Promise((r) => (release = r));
  const slow = async () => {
    runs++;
    await gate;
    return { ok: true };
  };
  const a = once.run('c', 'key-bbbbbbbb', slow);
  const b = once.run('c', 'key-bbbbbbbb', slow);
  release();
  assert.deepEqual([await a, await b], [{ ok: true }, { ok: true }]);
  assert.equal(runs, 1);
  let tries = 0;
  const flaky = async () => {
    if (++tries === 1) throw new Error('could not send');
    return { ok: true };
  };
  await assert.rejects(once.run('c', 'key-cccccccc', flaky), /could not send/);
  assert.deepEqual(await once.run('c', 'key-cccccccc', flaky), { ok: true }, 'a failed send added nothing: the resend goes through');
  for (let i = 0; i < 10; i++) await once.run('c', `key-fill-${i}0000`, async () => ({ i }));
  assert.ok(once.size() <= 3, String(once.size()));
});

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
        resolve({ status: res.statusCode, json });
      });
    });
    req.on('error', reject);
    if (data) req.write(data);
    req.end();
  });
}
const until = async (what, fn, ms = 15_000) => {
  const end = Date.now() + ms;
  let last;
  while (Date.now() < end) {
    try {
      last = await fn();
      if (last) return last;
    } catch (e) {
      last = e;
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`timed out waiting for ${what}`);
};

test('the send route takes a message with the same clientId once', { timeout: 120_000, skip: process.platform === 'win32' && 'the stand-ins are POSIX' }, async (t) => {
  const box = sandbox('sendonce');
  const proj = path.join(box.root, 'work', 'proj');
  fs.mkdirSync(proj, { recursive: true });
  const { saveConfig } = await import('../../src/config.mjs');
  const { writeProfile } = await import('../../src/profiles.mjs');
  const { hashPassword } = await import('../../src/server/auth.mjs');
  const { createServer } = await import('../../src/server/server.mjs');
  saveConfig({ launcher: [process.execPath, FAKE_SESSION], server: { backend: 'pty', roots: [path.join(box.root, 'work')], passwordHash: await hashPassword('pw-for-tests') }, sessionDefaults: { permissionMode: 'manual' } });
  writeProfile('sub', { label: 'Main' });
  const app = createServer({ watchTickMs: 300, dashboardFile: false, chat: { command: { command: process.execPath, args: [FAKE_CLAUDE] }, resolveEnv: async () => ({ ...process.env }), idleMs: 400 } });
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
  const id = (await owner('POST', '/api/chats', { dir: proj, profile: 'sub', text: 'first words' })).json.id;
  const view = async () => (await owner('GET', `/api/chats/${id}`)).json;
  const users = async () => (await view()).events.filter((e) => e.kind === 'user');
  const ends = async () => (await view()).events.filter((e) => e.kind === 'turn-end').length;
  await until('the first turn', async () => (await ends()) >= 1);

  const key = 'phone-0001-aaaa';
  const first = await owner('POST', `/api/chats/${id}/send`, { text: 'one apple', clientId: key });
  assert.equal(first.status, 200);
  const again = await owner('POST', `/api/chats/${id}/send`, { text: 'one apple', clientId: key });
  assert.deepEqual(again.json, first.json, 'the first answer, with the same message id');
  await until('the turn to end', async () => (await ends()) >= 2);
  const mine = (await users()).filter((e) => e.text === 'one apple');
  assert.equal(mine.length, 1, 'taken once');
  assert.equal(mine[0].clientId, key, 'the user event carries it');
  assert.equal(mine[0].messageId, first.json.id);

  // The same key sent twice at the same moment is also one message.
  await until('idle', async () => (await view()).status === 'waiting');
  const key2 = 'phone-0002-bbbb';
  const [a, b] = await Promise.all([owner('POST', `/api/chats/${id}/send`, { text: 'two pears', clientId: key2 }), owner('POST', `/api/chats/${id}/send`, { text: 'two pears', clientId: key2 })]);
  assert.deepEqual(a.json, b.json);
  await until('the second turn', async () => (await ends()) >= 3);
  assert.equal((await users()).filter((e) => e.text === 'two pears').length, 1);

  // Without a clientId nothing changes: each is a message; a new clientId is a new message.
  await until('idle again', async () => (await view()).status === 'waiting');
  assert.equal((await owner('POST', `/api/chats/${id}/send`, { text: 'plain' })).status, 200);
  await until('plain taken', async () => (await users()).some((e) => e.text === 'plain'));
  assert.equal('clientId' in (await users()).find((e) => e.text === 'plain'), false);
  await until('idle 3', async () => (await view()).status === 'waiting');
  assert.equal((await owner('POST', `/api/chats/${id}/send`, { text: 'one apple', clientId: 'phone-0003-cccc' })).status, 200);
  await until('a new key is a new message', async () => (await users()).filter((e) => e.text === 'one apple').length === 2);

  // A key must be plain and short; a refused message with a key is not remembered.
  await until('idle 4', async () => (await view()).status === 'waiting');
  for (const bad of ['x', 'a'.repeat(65), 'has space in it', 'new\nline-abcdef', 42, ['phone-0004-dddd']]) {
    assert.equal((await owner('POST', `/api/chats/${id}/send`, { text: 'never', clientId: bad })).status, 400, JSON.stringify(bad));
  }
  assert.equal((await owner('POST', `/api/chats/${id}/send`, { text: '', clientId: 'phone-0005-eeee' })).status, 400);
  assert.equal((await owner('POST', `/api/chats/${id}/send`, { text: 'now valid', clientId: 'phone-0005-eeee' })).status, 200, 'the refused one left no mark');
});
