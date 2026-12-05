// C4, the tool preview through the set-up server (src/chat/setupmcp.mjs) and its door (src/chat/setupdoor.mjs): without
// the word HOPRIG_SETUP_TOOLS the catalog is today's bytes; with it, preview is listed and its calls go to
// /api/chat-setup/preview. Through a real dashboard (Claude Code a stand-in): a chat whose folder has a candidate gets the
// tool, its sentence and its rule; one without starts as today; a call in his own turn asks on a card, his press starts it.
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

test('C4: without HOPRIG_SETUP_TOOLS tools/list is today\'s bytes; with preview it lists it, closed input', async () => {
  const { handleMessage } = await import('../../src/assistant/mcp.mjs');
  const { SETUP_CATALOG, setupCatalog } = await import('../../src/chat/setupmcp.mjs');
  const { PREVIEW_DESCRIPTION } = await import('../../src/preview/chattool.mjs');
  const list = async (cat) => JSON.stringify(await handleMessage({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, { call: async () => ({}) }, cat));
  const today = await list(SETUP_CATALOG);
  assert.equal(await list(setupCatalog({})), today);
  const both = JSON.parse(await list(setupCatalog({ HOPRIG_SETUP_TOOLS: 'set_up,preview' }))).result.tools;
  assert.deepEqual(both.map((x) => x.name), ['set_up', 'preview']);
  assert.equal(both[1].description, PREVIEW_DESCRIPTION);
  assert.equal(both[1].inputSchema.additionalProperties, false);
  assert.deepEqual(both[1].inputSchema.required, ['action']);
  assert.deepEqual(both[1].inputSchema.properties.action.enum, ['list', 'start', 'stop', 'status']);
});

test('C4: the client posts a call of preview to /api/chat-setup/preview with the same token, set_up as before', async () => {
  const { setupClient } = await import('../../src/chat/setupmcp.mjs');
  const box = sandbox('setupmcp-tools');
  try {
    const tokenFile = path.join(box.root, 't.token');
    const made = 'hcs_' + 'a'.repeat(48);
    fs.writeFileSync(tokenFile, `${made}\n`);
    const seen = [];
    const f = async (url, init) => {
      seen.push([url, init.headers.Authorization, init.body]);
      return { status: 200, json: async () => ({ text: 'ok', isError: false }) };
    };
    const c = setupClient({ HOPRIG_DASHBOARD_URL: 'http://127.0.0.1:1/', HOPRIG_SETUP_TOKEN_FILE: tokenFile }, f);
    assert.deepEqual(await c.call('preview', { action: 'list' }), { text: 'ok', isError: false });
    await c.call('set_up', {});
    assert.deepEqual(seen, [['http://127.0.0.1:1/api/chat-setup/preview', `Bearer ${made}`, '{"action":"list"}'], ['http://127.0.0.1:1/api/chat-setup', `Bearer ${made}`, '{}']]);
  } finally {
    box.cleanup();
  }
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
        } catch { /* not JSON */ }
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

async function dashboard(t, name) {
  const box = sandbox(name);
  const work = path.join(box.root, 'work');
  const shop = path.join(work, 'shop');
  const bare = path.join(work, 'bare');
  fs.mkdirSync(path.join(shop, 'node_modules'), { recursive: true });
  fs.mkdirSync(bare, { recursive: true });
  fs.writeFileSync(path.join(shop, 'package.json'), JSON.stringify({ name: 'shop', scripts: { dev: 'vite' }, devDependencies: { vite: '^6' } }));
  const { saveConfig } = await import('../../src/config.mjs');
  const { writeProfile } = await import('../../src/profiles.mjs');
  const { hashPassword } = await import('../../src/server/auth.mjs');
  const { createServer } = await import('../../src/server/server.mjs');
  saveConfig({ launcher: [process.execPath, FAKE_SESSION], server: { backend: 'pty', roots: [work], passwordHash: await hashPassword('pw-for-tests') } });
  writeProfile('max', { label: 'Max', env: { CLAUDE_CODE_OAUTH_TOKEN: 'sk-' + 'ant-oat-test-abcdefghij' } });
  const argsFile = path.join(box.root, 'starts.args');
  // The units stand in for the engine: a start runs at once.
  const started = [];
  const units = { start: async (dir, o) => (started.push([dir, o]), { state: 'starting', needs: [] }), stop: async () => ({ state: 'stopped' }), view: () => ({ state: 'none' }), list: () => [] };
  let app = null;
  app = createServer({
    watchTickMs: 300, dashboardFile: false,
    chat: { command: { command: process.execPath, args: [FAKE_CLAUDE] }, resolveEnv: async () => ({ ...process.env, FAKE_CLAUDE_ARGS: argsFile }), idleMs: 30_000 },
    // The chat's folders reach the tool through the chat feature (server.mjs is to hand it over: the lead's line).
    previewTool: { units, chat: { recordOf: (id) => app.features.find((f) => f.name === 'chat').recordOf(id) } },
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
  const starts = () => (fs.existsSync(argsFile) ? fs.readFileSync(argsFile, 'utf8').trim().split('\n').map((l) => JSON.parse(l)).filter(Array.isArray) : []);
  return { box, shop: fs.realpathSync(shop), bare, base, owner, starts, started, app };
}

test('C4: a chat whose folder has a candidate gets preview, its sentence and its rule; one without starts as today', { timeout: 120_000, skip: SHELL_STANDINS.skip }, async (t) => {
  const { SETUP_WORDS } = await import('../../src/chat/setupdoor.mjs');
  const { SETUP_RULE } = await import('../../src/chat/setupmcp.mjs');
  const { PREVIEW_WORDS } = await import('../../src/preview/chattool.mjs');
  const d = await dashboard(t, 'setupmcp-preview-start');
  const confOf = (args) => JSON.parse(fs.readFileSync(args[args.indexOf('--mcp-config') + 1], 'utf8')).mcpServers['hoprig-setup'];
  await d.owner('POST', '/api/chats', { dir: d.bare, profile: 'max', permissionMode: 'manual', text: 'hello' });
  const plain = await until('the first start', () => d.starts()[0]);
  assert.equal(plain[plain.indexOf('--append-system-prompt') + 1], SETUP_WORDS);
  assert.equal(plain[plain.indexOf('--allowedTools') + 1], SETUP_RULE);
  assert.ok(!Object.hasOwn(confOf(plain).env, 'HOPRIG_SETUP_TOOLS'), 'today\'s server environment');
  await d.owner('POST', '/api/chats', { dir: d.shop, profile: 'max', permissionMode: 'manual', text: 'hello' });
  const given = await until('the second start', () => d.starts()[1]);
  assert.equal(given[given.indexOf('--append-system-prompt') + 1], `${SETUP_WORDS}\n\n${PREVIEW_WORDS}`);
  assert.equal(given[given.indexOf('--allowedTools') + 1], `${SETUP_RULE},mcp__hoprig-setup__preview`);
  assert.equal(confOf(given).env.HOPRIG_SETUP_TOOLS, 'set_up,preview');
});

test('C4: a call in his own turn asks on a card; his press starts it; outside his turn it is refused', { timeout: 120_000, skip: SHELL_STANDINS.skip }, async (t) => {
  const { SAY } = await import('../../src/preview/chattool.mjs');
  const d = await dashboard(t, 'setupmcp-preview-call');
  const id = (await d.owner('POST', '/api/chats', { dir: d.shop, profile: 'max', permissionMode: 'manual', text: 'sleep' })).json.id;
  const f = path.join(d.box.state, 'setup-servers', `${id}.token`);
  await until('its token', () => fs.existsSync(f));
  const token = fs.readFileSync(f, 'utf8').trim();
  const preview = (body) => request(d.base, 'POST', '/api/chat-setup/preview', { body, headers: { Authorization: `Bearer ${token}` } });
  const asked = (await preview({ action: 'start' })).json;
  assert.deepEqual(asked, { isError: false, text: SAY.ASKED });
  const events = async () => (await d.owner('GET', `/api/chats/${id}`)).json.events;
  const card = await until('the card', async () => (await events()).find((e) => e.kind === 'preview-ask'));
  assert.equal(card.head, 'Start a preview?');
  assert.equal(card.lines[0], 'shop (Vite) in .');
  assert.equal(d.started.length, 0);
  // His tap only: the token cannot answer the card.
  assert.equal((await request(d.base, 'POST', `/api/chat-preview/${card.id}/answer`, { body: { start: true }, headers: { Authorization: `Bearer ${token}` } })).status >= 400, true);
  const r = await d.owner('POST', `/api/chat-preview/${card.id}/answer`, { start: true });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.deepEqual(d.started.map(([dir, o]) => [dir, o.chat]), [[d.shop, id]]);
  assert.ok((await events()).some((e) => e.kind === 'preview-card' && e.id === card.id));
  await d.owner('POST', `/api/chats/${id}/stop`, {});
  await until('the turn ended', async () => (await d.owner('GET', '/api/chats')).json.chats.find((c) => c.chatId === id)?.status === 'waiting');
  const refused = (await preview({ action: 'start' })).json;
  assert.equal(refused.isError, true);
  assert.equal(d.started.length, 1);
});
