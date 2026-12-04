// HANDSOFF-6: a new session in a folder outside the folders Hoprig may open is refused in the words the rest of the
// product says it (src/server/handsoff.mjs): where that list is and what to do, not "the allowed roots".
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { sandbox } from './helpers.mjs';

const box = sandbox('outside-roots');
test.after(() => box.cleanup());
const inside = path.join(box.root, 'in');
const outside = path.join(box.home, 'out');
fs.mkdirSync(inside);
fs.mkdirSync(outside);
const { saveConfig } = await import('../../src/config.mjs');
const { writeProfile } = await import('../../src/profiles.mjs');
const { hashPassword } = await import('../../src/server/auth.mjs');
const { createServer } = await import('../../src/server/server.mjs');

const WORDS = 'This folder is outside the folders Hoprig may open (Settings → Security and sign-in). Pick a project inside them, or add its folder there.';

test('HANDSOFF-6: a start outside the folders Hoprig may open says where that list is and what to do', async (t) => {
  saveConfig({ launcher: ['launcher'], server: { roots: [inside], passwordHash: await hashPassword('right-password') } });
  writeProfile('plana', { label: 'Plan A' });
  const created = [];
  const app = createServer({ backend: { list: async () => [], capture: async () => '', kind: 'pty', capabilities: {}, create: async (o) => (created.push(o), { name: o.name }) }, watch: false, dashboardFile: false });
  const { port } = await app.listen(0, '127.0.0.1');
  t.after(() => app.close());
  const base = `http://127.0.0.1:${port}`;
  const login = await fetch(`${base}/api/login`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base }, body: JSON.stringify({ password: 'right-password' }) });
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const r = await fetch(`${base}/api/sessions`, { method: 'POST', headers: { Origin: base, Cookie: cookie, 'Content-Type': 'application/json' }, body: JSON.stringify({ dir: outside, mode: 'new', profile: 'plana' }) });
  assert.equal(r.status, 400);
  assert.equal((await r.json()).error, WORDS);
  assert.equal(created.length, 0, 'nothing was started');
  // The terminal pane's plain shell (POST /api/shells) says the same.
  const sh = await fetch(`${base}/api/shells`, { method: 'POST', headers: { Origin: base, Cookie: cookie, 'Content-Type': 'application/json' }, body: JSON.stringify({ dir: outside }) });
  assert.equal(sh.status, 400);
  assert.equal((await sh.json()).error, WORDS);
  assert.equal(created.length, 0, 'no shell was made');
});
