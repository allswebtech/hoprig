// A change of "say how to work, in the chat" that waits for the reply's end (src/chat/setupdoor.mjs), through a real
// dashboard (createServer; Claude Code a stand-in): it is kept in the state folder, so a restart of the dashboard
// during the reply applies it; it is applied at every way a turn ends (its result, the stop timer, the process's
// exit); Undo during a reply waits for its end; Undo after a restart works on a chat that has not started again; a
// change for this chat is its folder's last choice, as the session sheet's.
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
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 100));
  }
};

/** A sandbox with two providers; boot() starts a dashboard on it (again after a stop: the same folders). */
async function bench(t, name) {
  const box = sandbox(name);
  const shop = path.join(box.root, 'work', 'shop');
  fs.mkdirSync(shop, { recursive: true });
  const { saveConfig } = await import('../../src/config.mjs');
  const { writeProfile } = await import('../../src/profiles.mjs');
  const { hashPassword } = await import('../../src/server/auth.mjs');
  const { createServer } = await import('../../src/server/server.mjs');
  saveConfig({ launcher: [process.execPath, FAKE_SESSION], server: { backend: 'pty', roots: [path.join(box.root, 'work')], passwordHash: await hashPassword('pw-for-tests') } });
  writeProfile('max', { label: 'Max', env: { CLAUDE_CODE_OAUTH_TOKEN: 'sk-' + 'ant-oat-test-abcdefghij' } });
  writeProfile('gate', { label: 'Gate', env: { ANTHROPIC_BASE_URL: 'http://127.0.0.1:9', ANTHROPIC_AUTH_TOKEN: 'sk-' + 'gate-test-0123456789' } });
  let app = null;
  t.after(async () => {
    if (app) await app.close();
    box.cleanup();
  });
  async function boot() {
    app = createServer({
      watchTickMs: 300, dashboardFile: false,
      chat: { command: { command: process.execPath, args: [FAKE_CLAUDE] }, resolveEnv: async () => ({ ...process.env, FAKE_CLAUDE_RECORD: '1' }), idleMs: 30_000, stopGraceMs: 400 },
    });
    const { port } = await app.listen(0, '127.0.0.1');
    const base = `http://127.0.0.1:${port}`;
    app.features.find((f) => f.name === 'chat-setup').setAddress(base);
    const cookie = await new Promise((resolve) => {
      const req = http.request(new URL('/api/login', base), { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base } }, (res) => {
        res.resume();
        resolve(res.headers['set-cookie'][0].split(';')[0]);
      });
      req.end(JSON.stringify({ password: 'pw-for-tests' }));
    });
    const owner = (method, p, body) => request(base, method, p, { body, headers: { Cookie: cookie } });
    const chatF = app.features.find((f) => f.name === 'chat');
    const tokenOf = async (id) => {
      const f = path.join(box.state, 'setup-servers', `${id}.token`);
      await until('its token', () => fs.existsSync(f));
      return fs.readFileSync(f, 'utf8').trim();
    };
    const setup = async (id, body) => (await request(base, 'POST', '/api/chat-setup', { body, headers: { Authorization: `Bearer ${await tokenOf(id)}` } })).json;
    const lines = async (id) => (await owner('GET', `/api/chats/${id}`)).json.events.filter((e) => e.kind === 'setup-line');
    const status = async (id) => ((await owner('GET', '/api/chats')).json.chats.find((c) => c.chatId === id) || {}).status;
    return { base, owner, chatF, setup, lines, status };
  }
  const stop = async () => {
    await app.close();
    app = null;
  };
  const kept = () => {
    try {
      return JSON.parse(fs.readFileSync(path.join(box.state, 'chat-setup.json'), 'utf8'));
    } catch {
      return {};
    }
  };
  return { box, shop, boot, stop, kept };
}

const opts = { timeout: 120_000, skip: SHELL_STANDINS.skip };

test('z2-2: a change that waits is kept in the state folder, and a restart of the dashboard during the reply applies it', opts, async (t) => {
  const b = await bench(t, 'setup-wait-restart');
  let d = await b.boot();
  const release = path.join(b.box.root, 'release-r');
  const id = (await d.owner('POST', '/api/chats', { dir: b.shop, profile: 'max', model: 'opus', permissionMode: 'manual', text: `waitfor ${release}` })).json.id;
  assert.match((await d.setup(id, { scope: 'chat', lead_provider: 'gate' })).text, /^Saved\./);
  assert.ok(b.kept().wait && b.kept().wait[id], 'the waiting change is on disk');
  await b.stop();
  d = await b.boot();
  await until('the change applied after the restart', () => d.chatF.recordOf(id) && d.chatF.recordOf(id).profile === 'gate');
  assert.ok(!(b.kept().wait || {})[id], 'nothing waits any more');
  const last = await until('its line', async () => (await d.lines(id)).filter((l) => l.text === 'Changed for this chat: provider Gate.').at(-1));
  assert.equal(last.undo, true);
  fs.writeFileSync(release, '');
});

test('z2-2: a turn ended by the stop timer, or by the process exit, applies the waiting change at once', opts, async (t) => {
  const b = await bench(t, 'setup-wait-ends');
  const d = await b.boot();
  // A turn that does not end at the interrupt: Stop ends it by the stop timer, with no turn event.
  const never = path.join(b.box.root, 'never');
  const one = (await d.owner('POST', '/api/chats', { dir: b.shop, profile: 'max', model: 'opus', permissionMode: 'manual', text: `waitfor ${never}` })).json.id;
  assert.match((await d.setup(one, { scope: 'chat', lead_provider: 'gate' })).text, /^Saved\./);
  await d.owner('POST', `/api/chats/${one}/stop`, {});
  await until('applied at the stop timer', () => d.chatF.recordOf(one).profile === 'gate', 5000);
  // The process ends in the middle of a turn.
  const two = (await d.owner('POST', '/api/chats', { dir: b.shop, profile: 'max', model: 'opus', permissionMode: 'manual', text: `waitfor ${never}` })).json.id;
  assert.match((await d.setup(two, { scope: 'chat', lead_provider: 'gate' })).text, /^Saved\./);
  const conv = d.chatF.recordOf(two).conversationId || two;
  const rec = await until('its process record', () => {
    const dir = path.join(b.box.claude, 'sessions');
    for (const n of fs.existsSync(dir) ? fs.readdirSync(dir) : []) {
      try {
        const r = JSON.parse(fs.readFileSync(path.join(dir, n), 'utf8'));
        if (r.sessionId === conv) return r;
      } catch {
        /* half written */
      }
    }
    return null;
  });
  process.kill(rec.pid, 'SIGKILL'); // the stand-in of this test, by its own pid
  await until('applied at the exit', () => d.chatF.recordOf(two).profile === 'gate', 5000);
  assert.ok(!(b.kept().wait || {})[two]);
});

test('z2-3: Undo during a reply waits for its end; Undo after a restart works on a chat that has not started again', opts, async (t) => {
  const b = await bench(t, 'setup-wait-undo');
  let d = await b.boot();
  const r1 = path.join(b.box.root, 'r1');
  const id = (await d.owner('POST', '/api/chats', { dir: b.shop, profile: 'max', model: 'opus', permissionMode: 'manual', text: `waitfor ${r1}` })).json.id;
  assert.match((await d.setup(id, { scope: 'chat', lead_provider: 'gate' })).text, /^Saved\./);
  fs.writeFileSync(r1, '');
  await until('applied', () => d.chatF.recordOf(id).profile === 'gate');
  const line = (await d.lines(id)).at(-1);
  assert.equal(line.undo, true);
  await until('at rest', async () => (await d.status(id)) === 'waiting');
  const r2 = path.join(b.box.root, 'r2');
  await d.owner('POST', `/api/chats/${id}/send`, { text: `waitfor ${r2}` });
  await until('the second reply runs', async () => (await d.status(id)) === 'working');
  const back = await d.owner('POST', `/api/chat-setup/${id}/undo`, { line: line.id });
  assert.equal(back.status, 200, JSON.stringify(back.json));
  assert.deepEqual(back.json, { ok: true, text: 'Put back when this reply ends.' });
  assert.equal(d.chatF.recordOf(id).profile, 'gate', 'nothing moves in the middle of a reply');
  fs.writeFileSync(r2, '');
  await until('put back at its end', () => d.chatF.recordOf(id).profile === 'max');
  const done = (await d.lines(id)).filter((l) => l.id === line.id).at(-1);
  assert.deepEqual([done.text, done.undo], ['Put back.', false]);

  // A change applied at rest, then a restart with the chat at rest: its Undo works with no new start of the chat.
  await until('at rest again', async () => (await d.status(id)) === 'waiting');
  const r3 = path.join(b.box.root, 'r3');
  await d.owner('POST', `/api/chats/${id}/send`, { text: `waitfor ${r3}` });
  assert.match((await d.setup(id, { scope: 'chat', lead_provider: 'gate' })).text, /^Saved\./);
  fs.writeFileSync(r3, '');
  await until('applied again', () => d.chatF.recordOf(id).profile === 'gate');
  await until('at rest', async () => (await d.status(id)) === 'waiting');
  const l2 = (await d.lines(id)).at(-1);
  await b.stop();
  d = await b.boot();
  const again = await d.owner('POST', `/api/chat-setup/${id}/undo`, { line: l2.id });
  assert.deepEqual([again.status, again.json], [200, { ok: true, text: 'Put back.' }]);
  assert.equal(d.chatF.recordOf(id).profile, 'max');
});

test('z2-4: a change for this chat is the folder last choice, as the session sheet makes it: a new chat there takes it', opts, async (t) => {
  const b = await bench(t, 'setup-wait-folder');
  const d = await b.boot();
  const id = (await d.owner('POST', '/api/chats', { dir: b.shop, profile: 'max', model: 'opus', permissionMode: 'manual', text: 'sleep' })).json.id;
  assert.equal((await d.setup(id, { scope: 'chat', lead_model: 'sonnet', lead_effort: 'high' })).text, 'Applied. Go on.');
  await d.owner('POST', `/api/chats/${id}/stop`, {});
  const next = (await d.owner('POST', '/api/chats', { dir: b.shop })).json.id;
  assert.deepEqual([d.chatF.recordOf(next).model, d.chatF.recordOf(next).effort], ['sonnet', 'high']);
});
