// The phone app answers Tia's cards: with its device key (the owner's own login, src/server/devices.mjs) it reads the
// cards that wait, confirms or declines one, and reads what a card is (cardkinds.json). Nothing else of hers: her other
// screens stay the browser's, and a computer's token or her own is refused on the cards as before.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { sandbox } from '../server/helpers.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FAKE_SESSION = path.join(HERE, 'fixtures', 'fake-session.mjs');
const KINDS_FILE = path.join(HERE, '..', '..', 'src', 'assistant', 'cardkinds.json');

test('a phone reads her cards, declines one and confirms another; her other screens stay the browser\'s', { timeout: 60_000, skip: process.platform === 'win32' && 'the fake launcher is POSIX' }, async (t) => {
  const box = sandbox('tia-phone');
  const work = path.join(box.root, 'work');
  fs.mkdirSync(path.join(work, 'shop'), { recursive: true });
  const { saveConfig } = await import('../../src/config.mjs');
  const { writeProfile } = await import('../../src/profiles.mjs');
  const { hashPassword } = await import('../../src/server/auth.mjs');
  const { createServer } = await import('../../src/server/server.mjs');
  const { stateDir } = await import('../../src/paths.mjs');
  const tokens = await import('../../src/machines/tokens.mjs');
  saveConfig({ launcher: [process.execPath, FAKE_SESSION], server: { backend: 'pty', roots: [work], passwordHash: await hashPassword('pw-for-tests') }, assistant: { enabled: true, level: 'ask' } });
  writeProfile('sub', { label: 'Main' });
  const app = createServer({ watch: false, dashboardFile: false });
  const base = `http://127.0.0.1:${(await app.listen(0, '127.0.0.1')).port}`;
  t.after(async () => {
    await app.close();
    box.cleanup();
  });
  // The app's way: JSON, a bearer, no Origin and no cookie.
  const call = async (method, p, { body, bearer, headers = {} } = {}) => {
    const r = await fetch(base + p, { method, headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}), ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: r.status, json: await r.json().catch(() => null) };
  };
  const phone = (await call('POST', '/api/devices/signin', { body: { password: 'pw-for-tests', name: 'Pixel 8', platform: 'android' } })).json.key;
  assert.match(phone, /^hpd_/);
  const tia = fs.readFileSync(path.join(stateDir(), 'assistant-token'), 'utf8').trim();
  const stage = async (message) => {
    const r = await call('POST', '/api/assistant/call', { bearer: tia, headers: { 'X-Hoprig-Conversation': 'phone' }, body: { tool: 'start_session', args: { folder: path.join(work, 'shop'), account: 'sub', message } } });
    return /card (c_[0-9a-f]{12})/.exec(r.json.text)[1];
  };
  const first = await stage('run the tests');
  const second = await stage('write the changelog');

  // Read: both cards, with the fields the app draws.
  const list = await call('GET', '/api/assistant/cards', { bearer: phone });
  assert.equal(list.status, 200, JSON.stringify(list.json));
  assert.deepEqual(list.json.cards.map((c) => c.id).sort(), [first, second].sort());
  const doc = JSON.parse(fs.readFileSync(KINDS_FILE, 'utf8'));
  for (const c of list.json.cards) for (const [k, d] of Object.entries(doc.confirm)) if (!d.optional) assert.ok(Object.hasOwn(c, k), `a card has ${k}`);
  const kinds = await call('GET', '/api/assistant/cardkinds', { bearer: phone });
  assert.equal(kinds.status, 200);
  assert.deepEqual(kinds.json, doc, 'the served description is the file');

  // Answer: decline one, confirm the other; each as the browser would.
  const no = await call('POST', `/api/assistant/cards/${first}/reject`, { bearer: phone, body: {} });
  assert.equal(no.status, 200, JSON.stringify(no.json));
  assert.equal(no.json.card.status, 'rejected');
  const yes = await call('POST', `/api/assistant/cards/${second}/confirm`, { bearer: phone, body: {} });
  assert.equal(yes.status, 200, JSON.stringify(yes.json));
  assert.equal(yes.json.card.status, 'done');
  assert.deepEqual((await call('GET', '/api/assistant/cards', { bearer: phone })).json.cards, []);

  // Nothing else of hers: her overview, a message to her, her settings, her activity.
  for (const [m, p, body] of [['GET', '/api/assistant'], ['POST', '/api/assistant/chat', { text: 'hello' }], ['GET', '/api/assistant/settings'], ['POST', '/api/assistant/settings', { enabled: false }], ['GET', '/api/assistant/audit'], ['POST', '/api/assistant/client-token', {}]]) {
    assert.equal((await call(m, p, { bearer: phone, body })).status, 403, `${m} ${p}`);
  }
  // A computer's token and her own token are not a phone.
  const { token } = tokens.createToken('office');
  assert.equal((await call('GET', '/api/assistant/cards', { bearer: token })).status, 403);
  assert.equal((await call('GET', '/api/assistant/cards', { bearer: tia })).status, 403);
  assert.equal((await call('GET', '/api/assistant/cards')).status, 401);
});
