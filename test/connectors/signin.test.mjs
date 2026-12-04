// K4 of Connectors: sign-in by a link and a paste (D5), through a Claude Code process with only that connector and no
// message: the link comes back, a wrong address is refused in the page's words, the right one signs in, one sign-in
// at a time, five minutes; the pasted address is in no answer, no file and no log line; Sign out clears it; Remove of
// a signed-in connector signs it out.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { sandbox } from '../server/helpers.mjs';

const box = sandbox('connectors-signin');
test.after(() => box.cleanup());
const FAKE = path.join(import.meta.dirname, 'fixtures', 'fake-claude-mcp.mjs');
const store = path.join(box.root, 'mcp-store');
const note = path.join(box.root, 'mcp-note.jsonl');
process.env.FAKE_MCP_STORE = store;
process.env.FAKE_MCP_NOTE = note;
process.env.ANTHROPIC_API_KEY = 'standin-' + 'provider-should-not-reach';
const { connectorsFeature } = await import('../../src/connectors/feature.mjs');
const { addDef } = await import('../../src/connectors/store.mjs');
const { WORDS } = await import('../../src/connectors/signin.mjs');

const ctx = { config: () => ({ server: { roots: [box.home] } }), readJson: async (req) => req.body || {} };
let clock = Date.now();
const f = connectorsFeature(ctx, { chat: { cards: () => [], held: () => null }, signin: { command: { command: process.execPath, args: [FAKE] }, now: () => clock } });
test.after(() => f.close());
const call = (method, url, body) => {
  const u = new URL(url, 'http://x');
  const r = f.routes.find(([m, re]) => m === method && re.test(u.pathname));
  if (!r) throw new Error(`no route ${method} ${url}`);
  return r[2]({ headers: {}, body }, r[1].exec(u.pathname), u.searchParams);
};
const notes = () => (fs.existsSync(note) ? fs.readFileSync(note, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : []);
const END = 'http://localhost:50123/callback?code=c0de&state=s1';
addDef({ name: 'tickets', kind: 'address', url: 'https://mcp.example.com/mcp', transport: 'http', signin: true, scope: 'all' });

test('K4: Sign in gives the link; a wrong address is refused; the right one signs in; the process sent no message and had no provider', async () => {
  const a = await call('POST', '/api/connectors/tickets/signin', { step: 'start' });
  assert.deepEqual(a, { link: 'https://auth.example.com/authorize?client_id=x&state=s1', host: 'auth.example.com' });
  await assert.rejects(call('POST', '/api/connectors/tickets/signin', { step: 'finish', address: 'https://auth.example.com/done' }), { status: 400, message: WORDS.notEnd });
  await assert.rejects(call('POST', '/api/connectors/tickets/signin', { step: 'finish', address: 'http://localhost:50123/callback' }), { status: 400, message: WORDS.notEnd });
  const said = [];
  const e = console.error;
  console.error = (...x) => said.push(x.join(' '));
  let b;
  try {
    b = await call('POST', '/api/connectors/tickets/signin', { step: 'finish', address: END });
  } finally {
    console.error = e;
  }
  assert.deepEqual(b, { state: 'works' });
  assert.ok(!said.join('\n').includes('c0de'), 'the pasted address is in no log line');
  const n = notes();
  assert.ok(n.every((x) => !x.message), 'no message was sent');
  assert.ok(n.filter((x) => x.start).every((x) => x.strict && x.providerVars.length === 0), 'only that connector, no provider');
  assert.deepEqual(n.filter((x) => x.subtype).map((x) => x.subtype), ['initialize', 'mcp_authenticate', 'mcp_oauth_callback_url', 'mcp_reconnect', 'mcp_status']);
  const files = fs.readdirSync(box.root, { recursive: true }).map((x) => path.join(box.root, x)).filter((x) => fs.statSync(x).isFile());
  assert.deepEqual(files.filter((x) => fs.readFileSync(x, 'latin1').includes('c0de')), [], 'the pasted address is kept nowhere');
  const row = (await call('GET', '/api/connectors')).connectors[0];
  assert.deepEqual([row.signedIn, row.state], [true, 'works'], 'Claude Code said it is connected: it works');
});

test('K4: no sign-in under way, or older than five minutes: the page\'s words', async () => {
  await assert.rejects(call('POST', '/api/connectors/tickets/signin', { step: 'finish', address: END }), { status: 409, message: WORDS.none });
  await call('POST', '/api/connectors/tickets/signin', { step: 'start' });
  clock += 5 * 60_000 + 1000;
  await assert.rejects(call('POST', '/api/connectors/tickets/signin', { step: 'finish', address: END }), { status: 410, message: WORDS.late });
  await assert.rejects(call('POST', '/api/connectors/tickets/signin', { step: 'nope' }), { status: 400 });
  await assert.rejects(call('POST', '/api/connectors/nobody/signin', { step: 'start' }), { status: 404 });
});

test('K4: Sign out clears it; Remove of a signed-in connector signs it out', async () => {
  assert.ok(fs.existsSync(store));
  assert.deepEqual(await call('POST', '/api/connectors/tickets/signin', { step: 'out' }), { ok: true });
  assert.ok(!fs.existsSync(store), 'mcp_clear_auth reached Claude Code');
  assert.equal((await call('GET', '/api/connectors')).connectors[0].signedIn, false);
  await call('POST', '/api/connectors/tickets/signin', { step: 'start' });
  await call('POST', '/api/connectors/tickets/signin', { step: 'finish', address: END });
  assert.ok(fs.existsSync(store));
  await call('POST', '/api/connectors/tickets/remove', {});
  for (const end = Date.now() + 5000; fs.existsSync(store) && Date.now() < end;) await new Promise((r) => setTimeout(r, 50));
  assert.ok(!fs.existsSync(store), 'removed: signed out too');
});

test('K4: an address added without a sign-in learns it needs one when he signs in; Sign out shows; Test asks through Claude Code\'s own store', async () => {
  const { addDef: add } = await import('../../src/connectors/store.mjs');
  add({ name: 'tracker', kind: 'address', url: 'https://tracker.example.com/mcp', transport: 'http', scope: 'all' });
  assert.equal((await call('GET', '/api/connectors')).connectors.find((c) => c.name === 'tracker').secret, 'none');
  await call('POST', '/api/connectors/tracker/signin', { step: 'start' });
  await call('POST', '/api/connectors/tracker/signin', { step: 'finish', address: END });
  const row = (await call('GET', '/api/connectors')).connectors.find((c) => c.name === 'tracker');
  assert.deepEqual([row.secret, row.signedIn, row.can.signin, row.state], ['signin', true, true, 'works'], 'the sheet offers Sign out');
  const t = await call('POST', '/api/connectors/tracker/test', {});
  assert.deepEqual([t.state, t.tools], ['works', 2], JSON.stringify(t));
  assert.match(t.note, /Claude Code/);
  fs.rmSync(store, { force: true }); // signed out at the service's end
  const t2 = await call('POST', '/api/connectors/tracker/test', {});
  assert.equal(t2.state, 'signin');
  const after = (await call('GET', '/api/connectors')).connectors.find((c) => c.name === 'tracker');
  assert.deepEqual([after.signedIn, after.state], [false, 'signin']);
});

test('K4: an address whose Test says it needs a sign-in offers Sign in on its sheet', async () => {
  const { addDef: add } = await import('../../src/connectors/store.mjs');
  const { keepTest } = await import('../../src/connectors/outside.mjs');
  const { liveDef } = await import('../../src/connectors/feature.mjs');
  const { getDef } = await import('../../src/connectors/store.mjs');
  add({ name: 'board', kind: 'address', url: 'https://board.example.com/mcp', transport: 'http', scope: 'all' });
  keepTest(liveDef(getDef('board')), { state: 'signin', error: null, tools: null, tokens: null, names: [] });
  const row = (await call('GET', '/api/connectors')).connectors.find((c) => c.name === 'board');
  assert.deepEqual([row.state, row.secret, row.can.signin, row.signedIn], ['signin', 'signin', true, false]);
});

test('must-fix 3: Sign in with a missing coding tool, or one that ends at once, answers a sentence and ends nothing else', async () => {
  const { signinDoor } = await import('../../src/connectors/signin.mjs');
  const { getDef } = await import('../../src/connectors/store.mjs');
  const d = getDef('board');
  const crashes = [];
  const onErr = (e) => crashes.push(e);
  process.on('uncaughtException', onErr);
  try {
    for (const command of [{ command: path.join(box.root, 'no-such-claude'), args: [] }, { command: process.execPath, args: ['-e', 'process.exit(3)'] }]) {
      const door = signinDoor({ command });
      await assert.rejects(door.start(d), (e) => e.status === 502 && /^the sign-in did not finish/.test(e.message), JSON.stringify(command.args));
      door.close();
    }
    await new Promise((r) => setTimeout(r, 300));
  } finally {
    process.off('uncaughtException', onErr);
  }
  assert.deepEqual(crashes.map((e) => e.code || e.message), [], 'no stream error reached the dashboard');
});

test('must-fix 3: the sign-in starts the coding tool through the plan chats use (cmd.exe for a .cmd on Windows)', async () => {
  const { toolPlan } = await import('../../src/connectors/signin.mjs');
  const plan = toolPlan('C:\\tools\\claude.cmd', ['-p'], { platform: 'win32', env: { ComSpec: 'cmd.exe', PATH: '' } }); // seal: a spawn plan built as data, nothing is started
  assert.equal(plan.command, 'cmd.exe');
  assert.deepEqual(toolPlan('claude', ['-p'], { platform: 'linux', env: {} }), { command: 'claude', args: ['-p'], options: {} });
  const n = (await import('node:fs')).readFileSync(new URL('../../src/connectors/signin.mjs', import.meta.url), 'utf8').match(/const own = \[([^\]]*)\]/)[1].split(',').filter((x) => x.trim() === "'-p'").length;
  assert.equal(n, 1, 'one -p');
});

test('must-fix 4: a project whose chats run on a provider with a Claude folder of its own signs in there, and only there', async () => {
  const P = await import('../../src/profiles.mjs');
  const { rememberFolderProvider } = await import('../../src/defaultprovider.mjs');
  const { addDef: add } = await import('../../src/connectors/store.mjs');
  const own = path.join(box.root, 'own-claude');
  const proj = path.join(box.home, 'acme');
  fs.mkdirSync(proj, { recursive: true });
  P.writeProfile('own', { env: { ANTHROPIC_BASE_URL: 'http://127.0.0.1:9', CLAUDE_CONFIG_DIR: own } });
  rememberFolderProvider(proj, 'own');
  add({ name: 'panel', kind: 'address', url: 'https://panel.example.com/mcp', transport: 'http', signin: true, scope: 'all' });
  fs.rmSync(note, { force: true });
  await call('POST', '/api/connectors/panel/signin', { step: 'start', project: proj });
  await call('POST', '/api/connectors/panel/signin', { step: 'finish', address: END, project: proj });
  assert.deepEqual([...new Set(notes().filter((x) => x.start).map((x) => x.configDir))], [own], 'the sign-in ran in that provider\'s folder');
  const rowIn = async (p) => (await call('GET', `/api/connectors${p ? `?project=${encodeURIComponent(p)}` : ''}`)).connectors.find((c) => c.name === 'panel');
  assert.deepEqual([(await rowIn(proj)).signedIn, (await rowIn(proj)).state], [true, 'works']);
  assert.deepEqual([(await rowIn(null)).signedIn, (await rowIn(null)).state], [false, 'signin'], 'not signed in in the dashboard\'s own folder: no Works there');
});
