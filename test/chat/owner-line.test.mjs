// The quiet skill line (src/skillhub/chatline.mjs) speaks only in an App chat the owner started on his own page: openChat
// marks that chat `owner`. A chat of Tia's and a chat Hoprig opens itself (a part, Work, a schedule: defaults, no page)
// are not marked, so they say nothing. The real dashboard on the stand-in of Claude Code (fixtures/fake-claude.mjs).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { sandbox } from '../server/helpers.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FAKE_CLAUDE = path.join(HERE, 'fixtures', 'fake-claude.mjs');
const box = sandbox('ownerline');
const work = path.join(box.root, 'work');
const folder = (name) => {
  const dir = path.join(work, name);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'Dockerfile'), 'FROM scratch\n');
  return dir;
};

const { saveConfig } = await import('../../src/config.mjs');
const { writeProfile } = await import('../../src/profiles.mjs');
const { hashPassword } = await import('../../src/server/auth.mjs');
const { createServer } = await import('../../src/server/server.mjs');
const { TOPIC } = await import('../../src/skillhub/chatline.mjs');
saveConfig({ usage: false, server: { backend: 'pty', roots: [work], passwordHash: await hashPassword('pw-for-tests') } });
writeProfile('sub', { label: 'Main' });
const app = createServer({ watchTickMs: 300, dashboardFile: false, chat: { command: { command: process.execPath, args: [FAKE_CLAUDE] }, resolveEnv: async () => ({ ...process.env }), idleMs: 60_000 } });
const { port } = await app.listen(0, '127.0.0.1');
const base = `http://127.0.0.1:${port}`;
// The dashboard (and the chats' processes) end before the sandbox goes.
test.after(async () => {
  await app.close();
  box.cleanup();
});
const login = await fetch(`${base}/api/login`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base }, body: JSON.stringify({ password: 'pw-for-tests' }) });
const cookie = login.headers.get('set-cookie').split(';')[0];
const owner = async (method, p, body) => {
  const r = await fetch(base + p, { method, headers: { Origin: base, Cookie: cookie, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: r.status, json: await r.json().catch(() => null) };
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** The chat's events once its first turn ended, and a moment more (the line comes after the session's event). */
const afterTurn = async (id) => {
  for (let i = 0; i < 150; i++) {
    const evs = (await owner('GET', `/api/chats/${id}`)).json.events || [];
    if (evs.some((e) => e.kind === 'turn-end')) {
      await sleep(300);
      return (await owner('GET', `/api/chats/${id}`)).json.events || [];
    }
    await sleep(100);
  }
  throw new Error(`chat ${id}: no turn end`);
};
const lines = (evs) => evs.filter((e) => e.kind === 'notice' && e.topic === TOPIC);
const POSIX = { skip: process.platform === 'win32' && 'the stand-ins are POSIX' };

test('the owner flag: his chat from the page gets the line; a chat of Tia\'s and a part\'s chat do not', POSIX, async () => {
  const chat = app.features.find((f) => f.name === 'chat');
  // Hoprig's own starts first, each in a folder of its own, so the line said once per project cannot hide a wrong one.
  const tia = await chat.open({ dir: folder('tia'), profile: 'sub', defaults: true, hers: true, text: 'hello' }, { page: true });
  const byTia = await chat.open({ dir: folder('bytia'), profile: 'sub', defaults: true, byTia: true, text: 'hello' }, { page: true });
  const part = await chat.open({ dir: folder('part'), tool: 'claude', profile: 'sub', defaults: true, lead: false, text: 'hello', title: 'Part: hello' });
  for (const [who, r] of [['a chat Tia opened through her door', tia], ['a chat Tia started', byTia], ['a part (Hoprig opens it, no page)', part]]) {
    assert.ok(r.id, who);
    assert.deepEqual(lines(await afterTurn(r.id)), [], `${who}: no line`);
  }
  const his = await owner('POST', '/api/chats', { dir: folder('his'), profile: 'sub', text: 'hello' });
  assert.equal(his.status, 200, JSON.stringify(his.json));
  const said = lines(await afterTurn(his.json.id));
  assert.equal(said.length, 1, 'his own chat says the line once');
  assert.match(said[0].text, /docker-build-strategies/);
  assert.equal(said[0].link.text, 'Review');
});
