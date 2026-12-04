// PROVIDERS-9: an address that does not answer is said in one plain sentence, and the key can still be saved (Save
// anyway), as docs/PROVIDERS.md says.
import assert from 'node:assert/strict';
import net from 'node:net';
import test from 'node:test';
import { KEY, setUp } from './r32-providers-setup.mjs';

const { call } = await setUp('r32dead');
const { readProfile } = await import('../../src/profiles.mjs');
const freePort = () => new Promise((done) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => done(p)); }); });

test('PROVIDERS-9: a dead address: a plain sentence at the check, at the test, and Save anyway saves it', async () => {
  const at = `127.0.0.1:${await freePort()}`;
  const p = await call('/api/accounts/probe', { baseUrl: `http://${at}`, key: KEY });
  assert.equal(p.status, 200, JSON.stringify(p.json));
  assert.equal(p.json.unreachable, `${at} does not answer from this computer. Check the address, or type the model and save it anyway.`);
  assert.equal(p.json.models, null);
  assert.doesNotMatch(JSON.stringify(p.json), /ECONNREFUSED/);
  const t = await call('/api/accounts/test', { probe: p.json.probe, model: 'claude-sonnet-4-5' });
  assert.deepEqual(t.json, { ok: false, error: `${at} does not answer from this computer. Check the address, or save it anyway.` });
  const s = await call('/api/accounts/save', { probe: p.json.probe, name: 'later', label: 'Later', model: 'claude-sonnet-4-5' });
  assert.equal(s.status, 200);
  assert.equal(readProfile('later').env.ANTHROPIC_BASE_URL, `http://${at}`);
});

test('PROVIDERS-9: the page offers Save anyway after it, and names its first press for what it does', async () => {
  const fs = await import('node:fs');
  const page = fs.readFileSync(new URL('../../web/accounts.js', import.meta.url), 'utf8');
  assert.match(page, /probe\.unreachable \? h\('div\.banner\.warn', icon\('alert', \{ size: 18 \}\), h\('span', probe\.unreachable\)\)/);
  assert.match(page, /h\('span', 'Check the key'\)/);
  assert.doesNotMatch(page, /'Find models'/);
});
