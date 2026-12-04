// LOOK-LBL-44: Settings → Tia said "billed by use" for a key the Providers page marks as a plan. The page's words were
// right; the route never gave them the billing: /api/assistant/settings reads /api/state, whose provider rows
// (src/profiles.mjs publicProfile) had no billing. Read through the real routes here, never passed by hand.
import assert from 'node:assert/strict';
import test from 'node:test';
import { sandbox } from '../server/helpers.mjs';

const box = sandbox('lbl44');
test.after(() => box.cleanup());

test('LOOK-LBL-44: a key marked as a plan reaches Settings → Tia as a plan, through /api/state', async (t) => {
  const { saveConfig } = await import('../../src/config.mjs');
  const { writeProfile } = await import('../../src/profiles.mjs');
  const { hashPassword } = await import('../../src/server/auth.mjs');
  const { createServer } = await import('../../src/server/server.mjs');
  saveConfig({ server: { backend: 'pty', roots: [box.workspace], passwordHash: await hashPassword('pw-lbl44') }, assistant: { enabled: true, level: 'work' } });
  writeProfile('keyp', { label: 'Key P', billing: 'plan', env: { ANTHROPIC_BASE_URL: 'http://127.0.0.1:9' } });
  writeProfile('keyk', { label: 'Key K', env: { ANTHROPIC_BASE_URL: 'http://127.0.0.1:9' } });
  const app = createServer({ watch: false, dashboardFile: false });
  const { port } = await app.listen(0, '127.0.0.1');
  t.after(() => app.close());
  const base = `http://127.0.0.1:${port}`;
  const login = await fetch(`${base}/api/login`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base }, body: JSON.stringify({ password: 'pw-lbl44' }) });
  assert.equal(login.status, 200);
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const get = async (p) => (await fetch(base + p, { headers: { Cookie: cookie } })).json();
  const state = await get('/api/state');
  const row = (list, n) => (list || []).find((p) => p.name === n);
  assert.equal(row(state.profiles, 'keyp').billing, 'plan', '/api/state carries the billing of a key marked as a plan');
  const tia = await get('/api/assistant/settings');
  assert.equal(row(tia.accounts, 'keyp').billing, 'plan', 'Settings → Tia gets it');
  assert.equal(row(tia.accounts, 'keyk').billing, undefined, 'a key not marked carries none');
});
