// The tool config of a chat (src/chat/setupconfig.mjs) through a real dashboard: the owner's own request of one day
// (a provider's model, every other name to it, one more model beside it, the map on, then Check this provider) is one
// call and one yes; no key is shown; a call outside his turn, a key in a value and a write without the card change
// nothing.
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
const KEY = 'sk-' + 'gate-test-0123456789';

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
        } catch { /* not JSON */ }
        resolve({ status: res.statusCode, json, text: t });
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

async function dashboard(t) {
  const asked = [];
  const fetchImpl = async (url, init) => {
    if (init && init.body) asked.push(JSON.parse(init.body).model);
    return new Response(JSON.stringify({ type: 'message', content: [] }), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  const box = sandbox('setupconfig');
  const shop = path.join(box.root, 'work', 'shop');
  fs.mkdirSync(shop, { recursive: true });
  const { saveConfig } = await import('../../src/config.mjs');
  const { writeProfile, readProfile } = await import('../../src/profiles.mjs');
  const { hashPassword } = await import('../../src/server/auth.mjs');
  const { createServer } = await import('../../src/server/server.mjs');
  saveConfig({ launcher: [process.execPath, FAKE_SESSION], server: { backend: 'pty', roots: [path.join(box.root, 'work')], passwordHash: await hashPassword('pw-for-tests') }, assistant: { enabled: true } });
  writeProfile('api', { label: 'api', env: { ANTHROPIC_BASE_URL: 'http://127.0.0.1:9', ANTHROPIC_AUTH_TOKEN: KEY, ANTHROPIC_MODEL: 'old-model' } });
  const app = createServer({
    watchTickMs: 300, dashboardFile: false, providers: { fetchImpl, version: () => '99.0.0' },
    chat: { command: { command: process.execPath, args: [FAKE_CLAUDE] }, resolveEnv: async () => ({ ...process.env }), idleMs: 30_000 },
  });
  const { port } = await app.listen(0, '127.0.0.1');
  const base = `http://127.0.0.1:${port}`;
  t.after(async () => {
    await app.close();
    box.cleanup();
  });
  app.features.find((f) => f.name === 'chat-setup').setAddress(base);
  const cookie = await new Promise((resolve) => {
    const req = http.request(new URL('/api/login', base), { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base } }, (res) => {
      res.resume();
      resolve(res.headers['set-cookie'][0].split(';')[0]);
    });
    req.end(JSON.stringify({ password: 'pw-for-tests' }));
  });
  const owner = (method, p, body) => request(base, method, p, { body, headers: { Cookie: cookie } });
  // A chat of his whose turn runs, and its token.
  const id = (await owner('POST', '/api/chats', { dir: shop, profile: 'api', permissionMode: 'manual', text: 'sleep' })).json.id;
  const file = path.join(box.state, 'setup-servers', `${id}.token`);
  await until('its token', () => fs.existsSync(file));
  const token = fs.readFileSync(file, 'utf8').trim();
  const config = async (body) => (await request(base, 'POST', '/api/chat-setup/config', { body, headers: { Authorization: `Bearer ${token}` } })).json;
  const events = async () => (await owner('GET', `/api/chats/${id}`)).json.events;
  return { base, owner, id, config, events, asked, readProfile, token, app };
}

test('his words set a provider with one yes, and Check this provider shows every name served', { timeout: 120_000, skip: SHELL_STANDINS.skip }, async (t) => {
  const d = await dashboard(t);
  const before = JSON.stringify(d.readProfile('api'));
  const value = { model: 'claude-sonnet-5-6', small_model: 'claude-sonnet-5-6', models: 'gpt-6.3-astra=gpt-6.3-astra,*=claude-sonnet-5-6', map_on: true };
  const r = await d.config({ act: 'provider-set', item: 'api', value });
  assert.equal(r.isError, false, r.text);
  assert.match(r.text, /asked on a card/);
  assert.ok(!r.text.includes(KEY));
  assert.equal(JSON.stringify(d.readProfile('api')), before, 'nothing before his yes');
  const card = await until('the card', async () => (await d.events()).find((e) => e.kind === 'setup-ask'));
  assert.ok(card.lines.includes('model: old-model → claude-sonnet-5-6'), card.lines.join('\n'));
  // The chat's token cannot answer its own card.
  assert.ok((await request(d.base, 'POST', `/api/chat-setup/${card.id}/answer`, { body: { allow: true }, headers: { Authorization: `Bearer ${d.token}` } })).status >= 400);
  const yes = await d.owner('POST', `/api/chat-setup/${card.id}/answer`, { allow: true });
  assert.equal(yes.json.changed, true, yes.text);
  const p = d.readProfile('api');
  assert.equal(p.env.ANTHROPIC_MODEL, 'claude-sonnet-5-6');
  assert.equal(p.env.ANTHROPIC_DEFAULT_HAIKU_MODEL, 'claude-sonnet-5-6');
  assert.equal(p.env.ANTHROPIC_AUTH_TOKEN, KEY, 'the key stays');
  assert.equal(p.models, value.models);
  assert.equal(p.mapSessions, true);
  assert.deepEqual([...new Set(d.asked)].sort(), ['claude-sonnet-5-6'], 'every name Claude Code sends goes to the model');
  const line = (await d.events()).filter((e) => e.kind === 'setup-line').pop();
  assert.match(line.text, /Provider api was changed\. Check this provider: (\d+) of \1 names served\./);
  assert.ok(!JSON.stringify(await d.events()).includes(KEY));
});

test('a key, a write with no card, and a call outside his turn change nothing', { timeout: 120_000, skip: SHELL_STANDINS.skip }, async (t) => {
  const d = await dashboard(t);
  const before = JSON.stringify(d.readProfile('api'));
  const secret = await d.config({ act: 'provider-set', item: 'api', value: { label: 'sk-' + 'ant-api03-abcdefghijklmnop' } });
  assert.equal(secret.isError, true);
  assert.match(secret.text, /key, token or password/);
  // Her door without the card of that act: the write is refused whoever asks it.
  const assistant = d.app.features.find((f) => f.name === 'assistant');
  await assert.rejects(() => assistant.ops.route({ computer: 'this', method: 'POST', path: '/api/providers/api/set', body: { model: 'x' } }), /owner|card|only/i);
  const open = await d.config({ act: 'open', value: { screen: 'providers' } });
  assert.equal(open.isError, false, open.text);
  assert.equal((await d.events()).filter((e) => e.kind === 'setup-line').pop().open, '#/providers');
  const list = await d.config({ act: 'list', word: 'provider' });
  assert.match(list.text, /provider-set/);
  await d.owner('POST', `/api/chats/${d.id}/stop`, {});
  await until('the turn ended', async () => (await d.owner('GET', '/api/chats')).json.chats.find((c) => c.chatId === d.id)?.status === 'waiting');
  const late = await d.config({ act: 'provider-set', item: 'api', value: { model: 'x' } });
  assert.equal(late.isError, true);
  assert.equal(JSON.stringify(d.readProfile('api')), before);
});

test('a money setting changes on his card and is not offered an Undo that her door would refuse', { timeout: 120_000, skip: SHELL_STANDINS.skip }, async (t) => {
  const d = await dashboard(t);
  const r = await d.config({ act: 'change-setting', item: 'new_session_lead', value: 'true' });
  assert.equal(r.isError, false, r.text);
  const card = await until('the card', async () => (await d.events()).find((e) => e.kind === 'setup-ask'));
  const yes = await d.owner('POST', `/api/chat-setup/${card.id}/answer`, { allow: true });
  assert.equal(yes.json.changed, true, yes.text);
  assert.equal((await d.owner('GET', '/api/settings')).json.sessionDefaults.lead, true);
  const assistant = d.app.features.find((f) => f.name === 'assistant');
  await assert.rejects(() => assistant.ops.changeSettings({ computer: 'this', patch: { sessionDefaults: {} , autoSwitch: { payPerUse: true } } }), /money/);
});

test('Tia does the same with one card: her door lets the write through as that card\'s act', { timeout: 120_000, skip: SHELL_STANDINS.skip }, async (t) => {
  const d = await dashboard(t);
  const { core } = d.app.features.find((f) => f.name === 'assistant');
  const r = await core.call('hoprig_act', { act: 'provider-set', item: 'api', value: { model: 'claude-sonnet-5-6', map_on: true } }, { conversation: 'c1' });
  assert.equal(r.isError, false, r.text);
  assert.ok(r.card, r.text);
  assert.equal(d.readProfile('api').env.ANTHROPIC_MODEL, 'old-model');
  const tap = await core.confirm(r.card.id);
  assert.equal(tap.ok, true, JSON.stringify(tap));
  assert.equal(d.readProfile('api').env.ANTHROPIC_MODEL, 'claude-sonnet-5-6');
  assert.equal(d.readProfile('api').models, '*=claude-sonnet-5-6');
  assert.ok(!JSON.stringify(tap).includes(KEY));
});

test('holding or releasing starts and a plan wait for his yes: nothing but a read runs at once from a chat', { timeout: 120_000, skip: SHELL_STANDINS.skip }, async (t) => {
  const d = await dashboard(t);
  for (const [body, line] of [[{ act: 'hold-starts', value: false }, /^Release the held starts/], [{ act: 'change-plan', value: { title: 'Launch', goal: 'Ship it' } }, /^Make a plan\?/]]) {
    const r = await d.config(body);
    assert.match(r.text, /asked on a card/, body.act);
    const card = await until('the card', async () => (await d.events()).filter((e) => e.kind === 'setup-ask').find((e) => line.test(e.lines[0])));
    assert.ok(card, body.act);
  }
  assert.ok(!(await d.events()).some((e) => e.kind === 'setup-line'), 'nothing ran');
});
