// Claude Code's own words at a plan limit ("You've hit your 5-hour limit", "You've hit your weekly limit") end a chat
// turn as a usage limit, so the provider is marked with the reset time the words give and the chat goes on under the
// next provider by itself. Through the real routes of a dashboard; Claude Code is the stand-in, which prints those
// words for "limit5h" and "limitweek" (test/chat/fixtures/fake-claude.mjs).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { sandbox } from '../server/helpers.mjs';

const FAKE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'fake-claude.mjs');

export async function dashboard(t, name, order) {
  const box = sandbox(name);
  t.after(() => box.cleanup());
  const work = path.join(box.root, 'work');
  const proj = path.join(work, 'proj');
  fs.mkdirSync(proj, { recursive: true });
  const { writeProfile } = await import('../../src/profiles.mjs');
  const A = await import('../../src/autoswitch.mjs');
  writeProfile('sub', { label: 'Max' });
  writeProfile('sub2', { label: 'Max 2' });
  A.setAutoSwitch({ enabled: true, order });
  const { saveConfig } = await import('../../src/config.mjs');
  const { hashPassword } = await import('../../src/server/auth.mjs');
  const { createServer } = await import('../../src/server/server.mjs');
  saveConfig({ server: { backend: 'pty', roots: [work], passwordHash: await hashPassword('pw-for-tests') } });
  const start = async () => {
    const app = createServer({ watchTickMs: 300, dashboardFile: false, chat: { command: { command: process.execPath, args: [FAKE] }, resolveEnv: async () => ({ ...process.env }), idleMs: 400 } });
    const { port } = await app.listen(0, '127.0.0.1');
    const base = `http://127.0.0.1:${port}`;
    const call = (method, p, body, cookie) => new Promise((resolve, reject) => {
      const data = body === undefined ? null : JSON.stringify(body);
      const req = http.request(new URL(p, base), { method, headers: { ...(data ? { 'Content-Type': 'application/json', Origin: base } : {}), ...(cookie ? { Cookie: cookie } : {}) } }, (res) => {
        let x = '';
        res.on('data', (d) => (x += d));
        res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, json: (() => { try { return JSON.parse(x); } catch { return null; } })() }));
      });
      req.on('error', reject);
      if (data) req.write(data);
      req.end();
    });
    const cookie = (await call('POST', '/api/login', { password: 'pw-for-tests' })).headers['set-cookie'][0].split(';')[0];
    return { app, owner: (m, p, b) => call(m, p, b, cookie) };
  };
  let now = await start();
  t.after(() => now.app.close());
  const owner = (m, p, b) => now.owner(m, p, b);
  const restart = async () => {
    await now.app.close();
    now = await start();
  };
  const until = async (what, fn, ms = 20_000) => {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      const r = await fn().catch(() => null);
      if (r) return r;
      await new Promise((r2) => setTimeout(r2, 100));
    }
    throw new Error(`timed out waiting for ${what}`);
  };
  return { A, box, proj, owner, until, restart };
}

for (const [word, resets] of [['limit5h', /10:50|22:50/], ['limitweek', null]]) {
  test(`Claude Code's real words (${word}) end the turn as a usage limit: marked, and the chat goes on by itself`, { timeout: 90_000, skip: process.platform === 'win32' && 'the stand-ins are POSIX' }, async (t) => {
    const { A, proj, owner, until } = await dashboard(t, 'reallimit', ['sub2', 'sub']);
    const made = await owner('POST', '/api/chats', { dir: proj, profile: 'sub2', text: word });
    assert.equal(made.status, 200);
    const id = made.json.id;
    const c = await until('the move', async () => {
      const x = (await owner('GET', `/api/chats/${id}`)).json;
      return x.profile.name === 'sub' && x.lastEnd === 'ok' && x;
    });
    const mark = A.limitedProfiles().sub2;
    assert.ok(mark, 'the provider that hit its limit is marked');
    assert.ok(Number.isFinite(mark.until) && mark.until > Date.now(), 'with the reset the words give');
    if (resets) assert.ok(mark.until - Date.now() < 25 * 3600_000);
    const lines = (c.events || []).filter((e) => e.kind === 'notice').map((e) => e.text);
    assert.ok(lines.includes('Moved to Max at the end of this reply: Max 2 reached its limit.'), `the one plain line, got: ${JSON.stringify(lines)}`);
    await owner('POST', `/api/chats/${id}/close`, {});
  });
}

test('a refused sign-in ends the turn, marks the provider as needing a sign-in, and the chat goes on under the next one', { timeout: 90_000, skip: process.platform === 'win32' && 'the stand-ins are POSIX' }, async (t) => {
  const { A, proj, owner, until } = await dashboard(t, 'revoked', ['sub2', 'sub']);
  const S = await import('../../src/routerstate.mjs');
  const made = await owner('POST', '/api/chats', { dir: proj, profile: 'sub2', text: 'revoked' });
  const id = made.json.id;
  const c = await until('the move', async () => {
    const x = (await owner('GET', `/api/chats/${id}`)).json;
    return x.profile.name === 'sub' && x.lastEnd === 'ok' && x;
  });
  assert.ok(S.refusedOf('sub2'), 'the refusal is noted');
  assert.equal(A.nextProfile('sub'), null, 'and no chooser moves onto it');
  const lines = (c.events || []).filter((e) => e.kind === 'notice').map((e) => e.text);
  assert.ok(lines.includes('Moved to Max at the end of this reply: Max 2 refused its sign-in.'), `got: ${JSON.stringify(lines)}`);
  await owner('POST', `/api/chats/${id}/close`, {});
});

test('a token written after the process started is noticed', async (t) => {
  const box = sandbox('tokenrenewed');
  t.after(() => box.cleanup());
  const { writeProfile } = await import('../../src/profiles.mjs');
  const { profilesDir } = await import('../../src/paths.mjs');
  const { tokenRenewed } = await import('../../src/chat/providerlimit.mjs');
  writeProfile('sub2', { label: 'Max 2' });
  const c = { session: {}, profile: 'sub2', envStamp: Date.now() + 1000 };
  assert.equal(tokenRenewed(c), false);
  const later = new Date(Date.now() + 5000);
  fs.utimesSync(path.join(profilesDir(), 'sub2.env'), later, later);
  assert.equal(tokenRenewed(c), true);
  assert.equal(tokenRenewed({ ...c, profile: 'auto' }), false);
  assert.equal(tokenRenewed({ ...c, session: null }), false, 'no process: the next start reads the file anyway');
});

test('a restart of the dashboard in the middle of a turn, Carry on after a restart off: one plain line, nothing is sent by itself', { timeout: 90_000, skip: process.platform === 'win32' && 'the stand-ins are POSIX' }, async (t) => {
  const { A, proj, owner, until, restart } = await dashboard(t, 'restartcut', ['sub2', 'sub']);
  A.setAutoSwitch({ carryRestart: false }); // on, the chat goes on by itself (test/chat/restart-carry.test.mjs)
  const made = await owner('POST', '/api/chats', { dir: proj, profile: 'sub2', text: 'sleep' });
  const id = made.json.id;
  await until('the long command runs', async () => ((await owner('GET', `/api/chats/${id}`)).json.events || []).some((e) => e.kind === 'tool' && e.name === 'Bash'));
  await restart();
  const c = await until('the line is there', async () => {
    const x = (await owner('GET', `/api/chats/${id}`)).json;
    return x && (x.events || []).some((e) => e.kind === 'notice' && /^The dashboard restarted at \d\d:\d\d during this turn\.$/.test(e.text || '')) && x;
  });
  await new Promise((r) => setTimeout(r, 4000)); // longer than the old automatic resume waited
  const after = (await owner('GET', `/api/chats/${id}`)).json;
  assert.ok(!(after.events || []).some((e) => e.kind === 'user' && /Continue from where you stopped/.test(e.text || '')), 'no message is sent by itself');
  assert.ok(c);
  await owner('POST', `/api/chats/${id}/close`, {});
});
