// Settings → Skills on the server: owner-only (no login, a wrong token or Tia's token is refused over real HTTP),
// project folders must be inside the dashboard's folders, and the routes answer with the review flow.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import test from 'node:test';
import { sandbox, writeTree } from './helpers.mjs';

const box = sandbox('skills-feature');
test.after(() => box.cleanup());
const { saveConfig } = await import('../../src/config.mjs');
const { hashPassword } = await import('../../src/server/auth.mjs');
const { createServer } = await import('../../src/server/server.mjs');
const { skillhubFeature } = await import('../../src/skillhub/feature.mjs');

const inside = writeTree(path.join(box.home, 'proj'), { 'package.json': JSON.stringify({ dependencies: { next: '16.0.0' } }) });
const outside = writeTree(path.join(box.root, 'elsewhere'), { 'README.md': 'x' });

test('owner-only over real HTTP: no login, a wrong bearer or Tia\'s token gets nothing', async () => {
  saveConfig({ server: { passwordHash: await hashPassword('pw'), roots: [box.home] } });
  const app = createServer({ backend: { list: async () => [], capture: async () => '' }, watch: false, dashboardFile: false });
  const { port } = await app.listen(0, '127.0.0.1');
  const origin = `http://127.0.0.1:${port}`;
  try {
    for (const p of ['/api/skillhub', '/api/skillhub/suggest?project=/', '/api/skillhub/tools']) {
      assert.equal((await fetch(origin + p)).status, 401, p);
      assert.equal((await fetch(origin + p, { headers: { Authorization: 'Bearer tia_0123456789abcdef' } })).status, 401, p);
      assert.equal((await fetch(origin + p, { headers: { Authorization: 'Bearer not-a-token' } })).status, 401, p);
    }
    const post = await fetch(`${origin}/api/skillhub/review`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin }, body: JSON.stringify({ spec: 'hoprig' }) });
    assert.equal(post.status, 401);
    const login = await fetch(`${origin}/api/login`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin }, body: JSON.stringify({ password: 'pw' }) });
    const cookie = login.headers.get('set-cookie').split(';')[0];
    const ok = await fetch(`${origin}/api/skillhub`, { headers: { Cookie: cookie } });
    assert.equal(ok.status, 200);
    assert.equal((await ok.json()).user.dir, path.join(box.claude, 'skills'));
    const cross = await fetch(`${origin}/api/skillhub/review`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'http://evil.example', Cookie: cookie }, body: JSON.stringify({ spec: 'hoprig' }) });
    assert.equal(cross.status, 403);
  } finally {
    await app.close();
  }
});

function harness() {
  const sctx = {
    config: () => ({ server: { roots: [box.home] } }),
    readJson: async (req) => req.body || {},
    notify: async () => ({ sent: false }),
  };
  const f = skillhubFeature(sctx, { toolRun: async () => ({ ok: true, code: 0, stdout: '1.0.0\n', stderr: '' }) });
  const call = async (method, p, body, headers = {}) => {
    const u = new URL(p, 'http://x');
    for (const [m, re, fn] of f.routes) {
      const match = re.exec(u.pathname);
      if (match && m === method) return fn(Object.assign(Readable.from([]), { body, headers }), match, u.searchParams);
    }
    throw new Error(`no route ${method} ${p}`);
  };
  return { f, call };
}

test('routes: suggest inside the roots only; review → approve → list → remove → undo; Tia refused in the feature too', async () => {
  const { call } = harness();
  await assert.rejects(call('GET', `/api/skillhub/suggest?project=${encodeURIComponent(outside)}`), (e) => e.status === 403);
  await assert.rejects(call('GET', '/api/skillhub/suggest?project=relative/x'), (e) => e.status === 400);
  await assert.rejects(call('GET', '/api/skillhub', undefined, { authorization: 'Bearer tia_abc' }), (e) => e.status === 403);
  const s = await call('GET', `/api/skillhub/suggest?project=${encodeURIComponent(inside)}`);
  assert.equal(s.suggestions[0].id, 'hoprig');
  assert.deepEqual(s.suggestions.find((x) => x.id === 'next-bundle-optimizer').why, ['package.json has next 16.0.0']);

  const r = await call('POST', '/api/skillhub/review', { spec: 'hoprig', project: inside, scope: 'user' });
  assert.equal(r.folder, undefined, 'the quarantine path stays on the server');
  assert.equal(r.pinned, true);
  assert.match(r.skillMd, /^---\nname: hoprig/);
  await call('POST', '/api/skillhub/approve', { id: r.id });
  const list = await call('GET', `/api/skillhub?project=${encodeURIComponent(inside)}`);
  assert.deepEqual(list.user.skills.map((x) => x.name), ['hoprig']);
  assert.deepEqual(list.project.skills, []);
  await assert.rejects(call('POST', '/api/skillhub/remove', { name: '../x' }), (e) => e.status === 400);
  await call('POST', '/api/skillhub/remove', { name: 'hoprig' });
  await call('POST', '/api/skillhub/undo', { name: 'hoprig' });
  assert.equal((await call('GET', '/api/skillhub')).user.skills.length, 1);
  const tools = await call('GET', '/api/skillhub/tools');
  assert.equal(tools.tools[0].npm, 'rea-agents');
  await assert.rejects(call('POST', '/api/skillhub/settings', { weekly: 'yes' }), (e) => e.status === 400);
  assert.equal((await call('POST', '/api/skillhub/settings', { weekly: true })).weekly, true);
});

test('the weekly check only tells: a notification, never an install', async () => {
  const notes = [];
  const sctx = { config: () => ({ server: { roots: [box.home] } }), readJson: async () => ({}), notify: async (ev) => notes.push(ev) };
  // No hub here: the scout of the real hubs would reach the network (hubs.test.mjs covers it with a local mirror).
  const f = skillhubFeature(sctx, { now: () => Date.now() + 8 * 24 * 3600_000, hubs: [] });
  const found = await f.weeklyCheck();
  assert.deepEqual(found, []); // the bundled skill is current
  assert.equal(notes.length, 0);
  assert.equal(await f.weeklyCheck(), null, 'not again within a week');
});

// SKILLS-20: turning "Fits its technology" on for a project with code only set the choice; the page said "Hoprig looks
// once the project has code" and nothing looked until the hourly timer. The switch starts the look at once.
test('SKILLS-20: the fit switch turned on for a project with code looks at once, and says it looks', async () => {
  let end;
  const looked = [];
  const sctx = { config: () => ({ server: { roots: [box.home] } }), readJson: async (req) => req.body || {}, notify: async () => ({ sent: false }) };
  const f = skillhubFeature(sctx, { fit: ({ dir }) => (looked.push(dir), new Promise((r) => (end = () => r({ project: dir, at: '2026-12-04T00:00:00.000Z', code: true, mine: [], added: [], waiting: [] })))) });
  const call = async (method, p, body) => {
    const u = new URL(p, 'http://x');
    for (const [m, re, fn] of f.routes) {
      const match = re.exec(u.pathname);
      if (match && m === method) return fn(Object.assign(Readable.from([]), { body, headers: {} }), match, u.searchParams);
    }
    throw new Error(`no route ${method} ${p}`);
  };
  const on = await call('POST', '/api/skillhub/fit/choice', { project: inside, fit: true });
  assert.equal(on.fit, true);
  assert.equal(on.looking, true, 'the look runs now');
  assert.equal(on.hasCode, true);
  assert.deepEqual(looked, [fs.realpathSync(inside)]);
  assert.equal((await call('GET', `/api/skillhub/fit?project=${encodeURIComponent(inside)}`)).looking, true);
  end();
  await new Promise((r) => setTimeout(r, 20));
  const after = await call('GET', `/api/skillhub/fit?project=${encodeURIComponent(inside)}`);
  assert.equal(after.looking, false);
  assert.equal(after.at, '2026-12-04T00:00:00.000Z', 'its result is kept');
  await call('POST', '/api/skillhub/fit/choice', { project: inside, fit: false });
  await call('POST', '/api/skillhub/fit/choice', { project: inside, fit: true });
  assert.equal(looked.length, 1, 'once: the first-code look is done');
  await call('POST', '/api/skillhub/fit/choice', { project: inside, fit: false });
});

// SKILLS-4: after Remove and a reload the page had no way to bring the kept copy back. The list names the removed skills
// whose copy is still kept; Put back (undo) brings one in and it leaves that list.
test('SKILLS-4: the list names removed skills that can still come back', async () => {
  const { call } = harness();
  if (!(await call('GET', '/api/skillhub')).user.skills.some((s) => s.name === 'hoprig')) {
    const r = await call('POST', '/api/skillhub/review', { spec: 'hoprig', scope: 'user' });
    await call('POST', '/api/skillhub/approve', { id: r.id });
  }
  assert.deepEqual((await call('GET', '/api/skillhub')).user.removed, [], 'nothing removed yet');
  await call('POST', '/api/skillhub/remove', { name: 'hoprig' });
  const after = await call('GET', '/api/skillhub');
  assert.deepEqual(after.user.skills.map((s) => s.name), []);
  assert.deepEqual(after.user.removed.map((s) => s.name), ['hoprig']);
  assert.ok(after.user.removed[0].removedAt, 'when');
  await call('POST', '/api/skillhub/undo', { name: 'hoprig' });
  const back = await call('GET', '/api/skillhub');
  assert.deepEqual(back.user.skills.map((s) => s.name), ['hoprig']);
  assert.deepEqual(back.user.removed, [], 'put back: no longer under removed');
});

// SKILLS-24: "Another folder…" → /etc showed "That folder is outside the folders this dashboard may use" and Try again,
// which could only fail again. The refusal names the folders it may use; the list gives them to the page's sheet.
test('SKILLS-24: a folder outside is refused with the folders this dashboard may use; the list names them', async () => {
  const { call } = harness();
  const os = await import('node:os');
  const shown = (p) => (p === os.homedir() || p.startsWith(`${os.homedir()}${path.sep}`) ? `~${p.slice(os.homedir().length)}` : p);
  const roots = [fs.realpathSync(box.home)];
  await assert.rejects(call('GET', `/api/skillhub?project=${encodeURIComponent(outside)}`), (e) => e.status === 403
    && e.message === `that folder is outside the folders this dashboard may use: ${roots.map(shown).join(', ')}`);
  assert.deepEqual((await call('GET', '/api/skillhub')).roots, roots);
});

// SKILLS-8: "Just for me" said "Why: useful in every project", a project the same skills "Why: it comes with Hoprig and
// helps in every project". One wording, in both places and in the first run.
test('SKILLS-8: the bundled skills for you have one wording wherever they are suggested', async () => {
  const { call } = harness();
  const hubm = await import('../../src/skillhub/hub.mjs');
  // The bundled ones; the sixpanel entry (from its own repository) says for whom it is, where SixPanel is not used.
  const bundled = (x) => x.id !== 'sixpanel';
  const mine = (await call('GET', '/api/skillhub/suggest')).suggestions.filter(bundled).map((x) => x.why);
  const inProject = (await call('GET', `/api/skillhub/suggest?project=${encodeURIComponent(inside)}`)).suggestions.filter((x) => x.scope === 'user' && bundled(x)).map((x) => x.why);
  const WORDS = ['it comes with Hoprig and helps in every project'];
  for (const w of [...mine, ...inProject]) assert.deepEqual(w, WORDS);
  const status = await hubm.skillsStatus({ check: false });
  for (const s of (status.user.suggested || []).filter(bundled)) assert.deepEqual(s.why, WORDS);
  // Not used here: one press away on the page, and not among the ones the set-up adds (test/skillhub/sixpanel-entry).
  const sp = (await call('GET', '/api/skillhub/suggest')).suggestions.find((x) => x.id === 'sixpanel');
  const { which } = await import('../../src/setup/system.mjs');
  const why = which('sixpanel') ? 'the sixpanel command is on this computer' : 'add it if you use SixPanel';
  assert.deepEqual([sp.why, sp.command], [[why], 'hoprig skills add sixpanel --user']);
});
