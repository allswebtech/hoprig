// M2 of helpers on another provider: the record. "Helpers run on" ({ provider, models? }) is one more value beside Lead
// and its ticks: on the chat, in the folder's memory, in Settings' new-session defaults (the owner's, carried along
// unchanged by Tia), in the chat's settings route and at a start. Only an API key or a gateway can take them; a Claude
// sign-in (or a key that is a subscription token) is refused in plain words, and helpers without Lead are refused.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { sandbox } from '../server/helpers.mjs';
import { SHELL_STANDINS } from '../seal.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FAKE_CLAUDE = path.join(HERE, '..', 'chat', 'fixtures', 'fake-claude.mjs');
const FAKE_SESSION = path.join(HERE, '..', 'assistant', 'fixtures', 'fake-session.mjs');

const box = sandbox('helpers-record');
test.after(() => box.cleanup());
const { writeProfile } = await import('../../src/profiles.mjs');
const { HELPERS_NEED_LEAD, SIGNIN_WHY, cleanHelpers, helperProviders, helpersOf, signinRefusal } = await import('../../src/models/helpers.mjs');
const { modelsFor } = await import('../../src/models/catalog.mjs');
const { cleanSessionDefaults } = await import('../../src/config.mjs');
const { folderMemory } = await import('../../src/chat/folders.mjs');
const { checkRoute } = await import('../../src/assistant/door.mjs');

// Made-up providers; stand-in addresses nothing here asks (the list of kimi is given by hand below).
writeProfile('max', { label: 'Max', env: { CLAUDE_CODE_OAUTH_TOKEN: 'sk-' + 'ant-oat-test-abcdefghij' } });
writeProfile('max2', { label: 'Max two', env: { CLAUDE_CODE_OAUTH_TOKEN: 'sk-' + 'ant-oat-test-klmnopqrst' } });
writeProfile('kimi', { label: 'Kimi', env: { ANTHROPIC_BASE_URL: 'http://127.0.0.1:8251', ANTHROPIC_AUTH_TOKEN: 'sk-' + 'kimi-test-0123456789' } });
writeProfile('paid', { label: 'Paid key', env: { ANTHROPIC_API_KEY: 'sk-' + 'ant-api-test-abcdefghij' } });
writeProfile('pasted', { label: 'Pasted', env: { ANTHROPIC_BASE_URL: 'http://127.0.0.1:8252', ANTHROPIC_AUTH_TOKEN: 'sk-' + 'ant-oat-test-uvwxyzabcd' } });

test('M2: the list of Helpers run on: keys and gateways can, a Claude sign-in and a pasted sign-in token cannot, with why', () => {
  const list = helperProviders('max');
  const by = Object.fromEntries(list.map((p) => [p.name, p]));
  assert.deepEqual(Object.keys(by).sort(), ['kimi', 'max2', 'paid', 'pasted']);
  assert.deepEqual([by.kimi.can, by.kimi.why, by.kimi.label, by.kimi.paid], [true, null, 'Kimi', false]);
  assert.deepEqual([by.paid.can, by.paid.paid], [true, true], 'a key straight to the vendor is billed by use');
  assert.deepEqual([by.max2.can, by.max2.why], [false, SIGNIN_WHY]);
  assert.equal(by.pasted.can, false, 'a subscription token pasted as a key is never sent');
  const all = JSON.stringify(list);
  for (const bit of ['sk-', '127.0.0.1', '8251']) assert.ok(!all.includes(bit), bit);
});

test('M2: cleanHelpers keeps a key or gateway provider, drops the own one, refuses a sign-in and a model not served', async () => {
  assert.equal(cleanHelpers(undefined, 'max'), null);
  assert.equal(cleanHelpers(null, 'max'), null);
  assert.deepEqual(cleanHelpers({ provider: 'kimi' }, 'max'), { provider: 'kimi' });
  assert.equal(cleanHelpers({ provider: 'kimi' }, 'kimi'), null, 'the chat\'s own provider: Lead as today');
  assert.throws(() => cleanHelpers({ provider: 'max2' }, 'max'), (e) => e.message === signinRefusal('Max two'));
  assert.equal(signinRefusal('Max two'), 'Helpers cannot run on Max two inside this chat: a Claude sign-in is used only by Claude Code signed in as it. Tick Max two under Use other providers: a part then runs there as a session of its own.');
  assert.throws(() => cleanHelpers({ provider: 'pasted' }, 'max'), /cannot run on Pasted/);
  assert.throws(() => cleanHelpers({ provider: 'nobody' }, 'max'), /no provider "nobody"/);
  assert.throws(() => cleanHelpers('kimi', 'max'), /provider/);
  assert.throws(() => cleanHelpers({ provider: 'kimi', extra: 1 }, 'max'), /"extra"/);
  assert.throws(() => cleanHelpers({ provider: 'kimi', models: { boss: 'x' } }, 'max'), /"boss" is not a kind/);
  // A model named for a kind is checked against the provider's list as known now.
  await modelsFor('kimi', { fetchImpl: async () => new Response(JSON.stringify({ data: [{ id: 'kimi-k2' }, { id: 'glm-4.6' }] })) });
  assert.deepEqual(cleanHelpers({ provider: 'kimi', models: { coder: 'glm-4.6', runner: null } }, 'max'), { provider: 'kimi', models: { coder: 'glm-4.6' } });
  assert.throws(() => cleanHelpers({ provider: 'kimi', models: { coder: 'gpt-9' } }, 'max'), /Kimi: the provider does not serve "gpt-9"/);
  assert.deepEqual(helpersOf({ provider: 'kimi', models: { coder: 'glm-4.6', boss: 'x' } }), { provider: 'kimi', models: { coder: 'glm-4.6' } }, 'an old record: the shape only');
  assert.equal(helpersOf('kimi'), null);
});

test('M2: Settings keeps helpers as a new-session default; the folder memory keeps it; Tia carries it along unchanged', () => {
  assert.deepEqual(cleanSessionDefaults({ lead: true, helpers: { provider: 'kimi', models: { coder: 'glm-4.6' } } }), { lead: true, helpers: { provider: 'kimi', models: { coder: 'glm-4.6' } } });
  assert.deepEqual(cleanSessionDefaults({ helpers: null }), {}, 'not set');
  for (const bad of ['kimi', { provider: '../x' }, { provider: 'kimi', models: { boss: 'x' } }, { provider: 'kimi', models: { coder: 'a b' } }]) assert.throws(() => cleanSessionDefaults({ helpers: bad }), /Helpers must be/, JSON.stringify(bad));
  const file = path.join(box.state, 'mem-helpers.json');
  const mem = folderMemory(() => file);
  const dir = path.join(box.root, 'proj');
  mem.remember({ cwd: dir, profile: 'max', lead: true, helpers: { provider: 'kimi' }, helpersChosen: true });
  assert.deepEqual(mem.last(dir).helpers, { provider: 'kimi' });
  const before = fs.readFileSync(file, 'utf8');
  mem.remember({ cwd: dir, profile: 'max', lead: true, helpers: { provider: 'kimi' }, helpersChosen: true });
  assert.equal(fs.readFileSync(file, 'utf8'), before, 'the same settings are not written again');
  mem.forget(['helpers']);
  assert.ok(!('helpers' in mem.last(dir)), 'forgotten: a new chat there takes Settings\' value');
  const cur = { model: 'sonnet', lead: true, helpers: { provider: 'kimi' } };
  const ctx = { config: () => ({ sessionDefaults: cur }), poke() {}, notify: async () => ({ sent: false }) };
  const refused = (fn) => assert.throws(fn, (e) => e.status === 403 && e.code === 'tia-route');
  assert.ok(checkRoute('POST', '/api/settings', { sessionDefaults: { ...cur, effort: 'high' } }, ctx), 'carried along unchanged');
  refused(() => checkRoute('POST', '/api/settings', { sessionDefaults: { ...cur, helpers: { provider: 'paid' } } }, ctx));
  refused(() => checkRoute('POST', '/api/settings', { sessionDefaults: { model: 'sonnet', lead: true, helpers: { provider: 'kimi' } } }, { ...ctx, config: () => ({ sessionDefaults: { lead: true } }) }));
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

async function dashboard() {
  const { createServer } = await import('../../src/server/server.mjs');
  const app = createServer({
    watchTickMs: 300, dashboardFile: false,
    chat: { command: { command: process.execPath, args: [FAKE_CLAUDE] }, resolveEnv: async () => ({ ...process.env }), idleMs: 30_000 },
  });
  const { port } = await app.listen(0, '127.0.0.1');
  const base = `http://127.0.0.1:${port}`;
  const cookie = await new Promise((resolve) => {
    const req = http.request(new URL('/api/login', base), { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base } }, (res) => {
      res.resume();
      resolve(res.headers['set-cookie'][0].split(';')[0]);
    });
    req.end(JSON.stringify({ password: 'pw-for-tests' }));
  });
  return { app, owner: (method, p, b) => request(base, method, p, { body: b, headers: { Cookie: cookie } }) };
}

test('M2: through the routes: chosen with the chat, the folder\'s last, Settings; refused without Lead or on a sign-in; kept over a restart', { timeout: 120_000, skip: SHELL_STANDINS.skip }, async (t) => {
  const work = path.join(box.root, 'work');
  const shop = path.join(work, 'shop');
  const fresh = path.join(work, 'fresh');
  for (const d of [shop, fresh]) fs.mkdirSync(d, { recursive: true });
  const { saveConfig } = await import('../../src/config.mjs');
  const { hashPassword } = await import('../../src/server/auth.mjs');
  saveConfig({ launcher: [process.execPath, FAKE_SESSION], server: { backend: 'pty', roots: [work], passwordHash: await hashPassword('pw-for-tests') } });
  let d = await dashboard();
  const view = async (id) => (await d.owner('GET', `/api/chats/${id}`)).json;

  // Lead off, nothing chosen: no helpers anywhere, the settings answer as before.
  const plain = (await d.owner('POST', '/api/chats', { dir: shop, profile: 'max' })).json.id;
  assert.equal((await view(plain)).helpers, null);
  assert.deepEqual(Object.keys((await d.owner('POST', `/api/chats/${plain}/settings`, { effort: 'high' })).json).sort(), ['effort', 'model', 'restart', 'ultracode']);
  const noLead = await d.owner('POST', `/api/chats/${plain}/settings`, { helpers: { provider: 'kimi' } });
  assert.deepEqual([noLead.status, noLead.json && noLead.json.error], [400, HELPERS_NEED_LEAD]);
  assert.equal((await d.owner('POST', '/api/chats', { dir: shop, profile: 'max', helpers: { provider: 'kimi' } })).status, 400, 'helpers without Lead at a start');

  // Chosen with Lead on: kept on the chat, said back; a sign-in refused with M7's sentence.
  const on = await d.owner('POST', `/api/chats/${plain}/settings`, { lead: true, helpers: { provider: 'kimi' } });
  assert.equal(on.status, 200, JSON.stringify(on.json));
  assert.deepEqual(on.json.helpers, { provider: 'kimi' });
  assert.deepEqual((await view(plain)).helpers, { provider: 'kimi' });
  const sign = await d.owner('POST', `/api/chats/${plain}/settings`, { helpers: { provider: 'max2' } });
  assert.deepEqual([sign.status, sign.json && sign.json.error], [400, signinRefusal('Max two')]);
  assert.deepEqual((await view(plain)).helpers, { provider: 'kimi' }, 'a refusal changes nothing');
  // The folder's next chat takes the last one's; a choice wins; the own provider is Lead as today.
  assert.deepEqual((await view((await d.owner('POST', '/api/chats', { dir: shop })).json.id)).helpers, { provider: 'kimi' }, 'as the last chat in the folder');
  assert.equal((await view((await d.owner('POST', '/api/chats', { dir: shop, helpers: null })).json.id)).helpers, null, 'a choice wins');
  assert.equal((await view((await d.owner('POST', '/api/chats', { dir: shop, profile: 'kimi', lead: true, helpers: { provider: 'kimi' } })).json.id)).helpers, null, 'the chat\'s own provider');

  // Settings → New sessions: a folder never chosen in takes it; a start the owner does not make himself never does.
  const saved = await d.owner('POST', '/api/settings', { sessionDefaults: { lead: true, helpers: { provider: 'paid' } } });
  assert.equal(saved.status, 200, JSON.stringify(saved.json));
  const fromDefault = (await d.owner('POST', '/api/chats', { dir: fresh, profile: 'max' })).json.id;
  assert.deepEqual((await view(fromDefault)).helpers, { provider: 'paid' }, 'the default of Settings');
  assert.equal((await view((await d.owner('POST', '/api/chats', { dir: fresh, profile: 'max', defaults: true, lead: true })).json.id)).helpers, null, 'a start of a schedule or Tia');
  assert.equal((await view((await d.owner('POST', '/api/chats', { dir: path.join(work), profile: 'paid' })).json.id)).helpers, null, 'Settings\' choice on its own provider: Lead as today');

  // A restart: read back from the saved chats.
  await d.app.close();
  d = await dashboard();
  t.after(() => d.app.close());
  assert.deepEqual((await view(plain)).helpers, { provider: 'kimi' }, 'survives a restart');
  const rec = JSON.parse(fs.readFileSync(path.join(box.state, 'chats.json'), 'utf8'));
  assert.doesNotMatch(JSON.stringify(rec), /\bsk-[A-Za-z0-9_-]{8,}/, 'no key in the saved chats');
});

test('Settings helpers on a provider that was removed: a new chat says why in its first line, once, and its helpers stay on its own provider', { timeout: 120_000, skip: SHELL_STANDINS.skip }, async (t) => {
  const work = path.join(box.root, 'work-gone');
  const later = path.join(work, 'later');
  fs.mkdirSync(later, { recursive: true });
  const { saveConfig } = await import('../../src/config.mjs');
  const { deleteProfile } = await import('../../src/profiles.mjs');
  const { hashPassword } = await import('../../src/server/auth.mjs');
  saveConfig({ launcher: [process.execPath, FAKE_SESSION], server: { backend: 'pty', roots: [work], passwordHash: await hashPassword('pw-for-tests') } });
  writeProfile('gone', { label: 'Gone', env: { ANTHROPIC_BASE_URL: 'http://127.0.0.1:8253', ANTHROPIC_AUTH_TOKEN: 'sk-' + 'gone-test-0123456789' } });
  const d = await dashboard();
  t.after(() => d.app.close());
  const saved = await d.owner('POST', '/api/settings', { sessionDefaults: { lead: true, helpers: { provider: 'gone' } } });
  assert.equal(saved.status, 200, JSON.stringify(saved.json));
  deleteProfile('gone');
  const LINE = 'Helpers run on this chat\'s provider: there is no provider "gone" that serves Claude Code.';
  // The sheet's question for the folder names no new field: the reason is the chat's to say.
  const asked = (await d.owner('GET', `/api/chats/lead?dir=${encodeURIComponent(later)}&profile=max`)).json;
  assert.deepEqual([asked.lead, asked.helpers, 'helpersDropped' in asked], [true, undefined, false]);
  const id = (await d.owner('POST', '/api/chats', { dir: later, profile: 'max' })).json.id;
  const v = (await d.owner('GET', `/api/chats/${id}`)).json;
  assert.deepEqual([v.lead, v.helpers], [true, null], 'Lead on, the helpers on its own provider');
  const notices = v.events.filter((e) => e.kind === 'notice');
  assert.deepEqual(notices.map((e) => e.text), [LINE], 'one line, the first');
  assert.equal(v.events.find((e) => e.kind === 'notice'), v.events.find((e) => e.kind === 'notice' || e.kind === 'user'));
  // A choice given with the start that cannot stand is refused as before, not dropped.
  assert.equal((await d.owner('POST', '/api/chats', { dir: later, profile: 'max', lead: true, helpers: { provider: 'gone' } })).status, 400);
  // Settings that can stand: no line.
  await d.owner('POST', '/api/settings', { sessionDefaults: { lead: true, helpers: { provider: 'kimi' } } });
  const ok = (await d.owner('GET', `/api/chats/${(await d.owner('POST', '/api/chats', { dir: later, profile: 'max' })).json.id}`)).json;
  assert.deepEqual([ok.helpers, ok.events.filter((e) => e.kind === 'notice').length], [{ provider: 'kimi' }, 0]);
});
