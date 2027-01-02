// C2 of "say how to work, in the chat": the door (src/chat/setupdoor.mjs) through a real dashboard (createServer;
// Claude Code a stand-in). An App chat the owner opened gets one more --mcp-config, one sentence and one allowed tool;
// with the setting off its start is today's. POST /api/chat-setup takes only a chat's own token, only inside a turn his
// own typed message started; another chat's token changes nothing of this chat; tools/list is the same bytes each time.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { recorded, sandbox } from '../server/helpers.mjs';
import { SHELL_STANDINS } from '../seal.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FAKE_CLAUDE = path.join(HERE, 'fixtures', 'fake-claude.mjs');
const FAKE_SESSION = path.join(HERE, '..', 'assistant', 'fixtures', 'fake-session.mjs');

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
const until = async (what, fn, ms = 15_000) => {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 100));
  }
};

// The stand-in's record of its starts (fake-claude.mjs $FAKE_CLAUDE_ARGS, one line per start), read while it may write.
const startsIn = (file) => recorded(file).filter(Array.isArray);

// The proof of a new route (setupdoor.mjs) asks the provider once: answered here, never by the network. `answer(body)`
// gives [status, body]; every request is kept in `asked`.
async function dashboard(t, name, conf = {}, { answer = () => [200, { type: 'message', content: [] }] } = {}) {
  const asked = [];
  const fetchImpl = async (url, init) => {
    const body = JSON.parse(init.body);
    asked.push({ url: String(url), body });
    const [status, json] = answer(body);
    return new Response(JSON.stringify(json), { status, headers: { 'content-type': 'application/json' } });
  };
  const box = sandbox(name);
  const shop = path.join(box.root, 'work', 'shop');
  fs.mkdirSync(shop, { recursive: true });
  const { saveConfig } = await import('../../src/config.mjs');
  const { writeProfile } = await import('../../src/profiles.mjs');
  const { hashPassword } = await import('../../src/server/auth.mjs');
  const { createServer } = await import('../../src/server/server.mjs');
  saveConfig({ launcher: [process.execPath, FAKE_SESSION], server: { backend: 'pty', roots: [path.join(box.root, 'work')], passwordHash: await hashPassword('pw-for-tests') }, ...conf });
  writeProfile('max', { label: 'Max', env: { CLAUDE_CODE_OAUTH_TOKEN: 'sk-' + 'ant-oat-test-abcdefghij' } });
  // A gateway on this computer (not billed by use): port 9 refuses, so nothing here can reach a provider.
  writeProfile('gate', { label: 'Gate', env: { ANTHROPIC_BASE_URL: 'http://127.0.0.1:9', ANTHROPIC_AUTH_TOKEN: 'sk-' + 'gate-test-0123456789' } });
  const argsFile = path.join(box.root, 'starts.args');
  const app = createServer({
    watchTickMs: 300, dashboardFile: false, setup: { fetchImpl },
    chat: { command: { command: process.execPath, args: [FAKE_CLAUDE] }, resolveEnv: async (name) => { fs.appendFileSync(path.join(box.root, 'starts.providers'), `${name}\n`); return { ...process.env, FAKE_CLAUDE_ARGS: argsFile }; }, idleMs: 30_000 },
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
  const starts = () => startsIn(argsFile);
  const providers = () => (fs.existsSync(path.join(box.root, 'starts.providers')) ? fs.readFileSync(path.join(box.root, 'starts.providers'), 'utf8').trim().split('\n') : []);
  return { box, shop, base, owner, starts, providers, app, asked };
}

test('C2: with the setting off a chat starts as today; on, one more MCP file, one sentence, one allowed tool', { timeout: 120_000, skip: SHELL_STANDINS.skip }, async (t) => {
  const { SETUP_WORDS } = await import('../../src/chat/setupdoor.mjs');
  const { CONFIG_RULE, SETUP_RULE } = await import('../../src/chat/setupmcp.mjs');
  const off = await dashboard(t, 'setup-off', { chatSetup: false });
  const a = await off.owner('POST', '/api/chats', { dir: off.shop, profile: 'max', permissionMode: 'manual', text: 'hello' });
  assert.equal(a.status, 200, JSON.stringify(a.json));
  const today = await until('the start', () => off.starts()[0]);
  for (const flag of ['--mcp-config', '--allowedTools', '--append-system-prompt']) assert.ok(!today.includes(flag), `no ${flag} with the setting off`);
  assert.ok(!fs.existsSync(path.join(off.box.state, 'setup-servers')), 'no token, no file');

  const on = await dashboard(t, 'setup-on');
  const b = await on.owner('POST', '/api/chats', { dir: on.shop, profile: 'max', permissionMode: 'manual', text: 'hello' });
  assert.equal(b.status, 200, JSON.stringify(b.json));
  const given = await until('the start', () => on.starts()[0]);
  const strip = (args) => {
    const out = [];
    for (let i = 0; i < args.length; i++) {
      if (['--mcp-config', '--allowedTools', '--append-system-prompt', '--session-id'].includes(args[i])) i++;
      // The chat's own settings file (the key folders' entry): named after its run record and gated on its dashboard's
      // folders, so each start's differs; what it holds is compared by its events and their matchers.
      else if (args[i - 1] === '--settings' && path.isAbsolute(args[i])) {
        const { hooks = {}, ...rest } = JSON.parse(fs.readFileSync(args[i], 'utf8'));
        out.push({ ...rest, hooks: Object.fromEntries(Object.entries(hooks).map(([k, v]) => [k, v.map((e) => e.matcher || null)])) });
      }
      else out.push(args[i]);
    }
    return out;
  };
  assert.deepEqual(strip(given), strip(today), 'nothing else differs');
  assert.equal(given.filter((x) => x === '--mcp-config').length, 1);
  assert.equal(given[given.indexOf('--append-system-prompt') + 1], SETUP_WORDS);
  assert.equal(given[given.indexOf('--allowedTools') + 1], `${SETUP_RULE},${CONFIG_RULE}`);
  const conf = JSON.parse(fs.readFileSync(given[given.indexOf('--mcp-config') + 1], 'utf8'));
  const server = conf.mcpServers['hoprig-setup'];
  assert.deepEqual(server.args.slice(-2), ['mcp', '--setup']);
  assert.equal(server.args[0], (await import('../../src/paths.mjs')).mcpFile(), 'the light program, not the whole of hoprig');
  const tokenFile = server.env.HOPRIG_SETUP_TOKEN_FILE;
  const token = fs.readFileSync(tokenFile, 'utf8').trim();
  assert.match(token, /^hcs_[0-9a-f]{48}$/);
  if (process.platform !== 'win32') assert.equal((fs.statSync(tokenFile).mode & 0o777).toString(8), '600');
  assert.ok(!JSON.stringify(given).includes(token) && !JSON.stringify(conf).includes(token), 'the token is in its own file only');
});

test('C2: the record of the starts is read as the stand-in writes it: made empty first, then a line in parts on a busy computer', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'setup-door-record-'));
  try {
    const file = path.join(dir, 'starts.args');
    assert.deepEqual(startsIn(file), [], 'no file yet');
    const line = `${JSON.stringify(['--session-id', 'abc'])}\n`;
    const fd = fs.openSync(file, 'a'); // what appendFileSync does first: the file is there, still empty
    try {
      assert.deepEqual(startsIn(file), [], 'made, nothing written yet');
      fs.writeSync(fd, line.slice(0, 1));
      assert.deepEqual(startsIn(file), [], 'half a line');
      fs.writeSync(fd, line.slice(1, 14));
      assert.deepEqual(startsIn(file), [], 'more of it');
      fs.writeSync(fd, line.slice(14));
      assert.deepEqual(startsIn(file), [['--session-id', 'abc']], 'the whole line');
      const next = `${JSON.stringify({ control: { subtype: 'initialize' } })}\n${JSON.stringify(['--resume', 'abc'])}\n`;
      fs.writeSync(fd, next.slice(0, next.length - 5));
      assert.deepEqual(startsIn(file), [['--session-id', 'abc']], 'a control line counts as no start, a second start only when whole');
      fs.writeSync(fd, next.slice(next.length - 5));
      assert.deepEqual(startsIn(file), [['--session-id', 'abc'], ['--resume', 'abc']]);
    } finally {
      fs.closeSync(fd);
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('C2: the door takes only its own chat token, only in a turn the owner typed; another chat token changes nothing here', { timeout: 120_000, skip: SHELL_STANDINS.skip }, async (t) => {
  const { SAY } = await import('../../src/chat/setup.mjs');
  const d = await dashboard(t, 'setup-door');
  const tokenOf = async (id) => {
    const f = path.join(d.box.state, 'setup-servers', `${id}.token`);
    await until('its token', () => fs.existsSync(f));
    return fs.readFileSync(f, 'utf8').trim();
  };
  const setup = (body, tk) => request(d.base, 'POST', '/api/chat-setup', { body, headers: { Authorization: `Bearer ${tk}` } });
  const chatF = d.app.features.find((f) => f.name === 'chat');
  // The status as the list shows it; the model from the dashboard's own record of the chat.
  const stateOf = async (id) => ({ ...(await d.owner('GET', '/api/chats')).json.chats.find((c) => c.chatId === id), model: (chatF.recordOf(id) || {}).model });

  const one = (await d.owner('POST', '/api/chats', { dir: d.shop, profile: 'max', model: 'opus', permissionMode: 'manual', text: 'sleep' })).json.id;
  const tOne = await tokenOf(one);
  assert.equal((await setup({}, `hcs_${'0'.repeat(48)}`)).status, 401);
  assert.equal((await request(d.base, 'GET', '/api/chats', { headers: { Authorization: `Bearer ${tOne}` } })).status, 403, 'the token reaches nothing else');
  // Inside the owner's own turn: a read is fenced data with the provider names.
  const read = (await setup({}, tOne)).json;
  assert.equal(read.isError, false, read.text);
  assert.match(read.text, /<untrusted_data[^>]*>.*"name":"max".*<\/untrusted_data>/s);
  // A change: applied at once (the stand-in changes its model live).
  const changed = (await setup({ scope: 'chat', lead_model: 'sonnet' }, tOne)).json;
  assert.equal(changed.text, 'Applied. Go on.', JSON.stringify(changed));
  await until('the model changed', async () => (await stateOf(one))?.model === 'sonnet');
  // The brief: a line whose change can no longer be put back has no button. A second change makes the first one such a line.
  assert.equal((await setup({ scope: 'chat', lead_effort: 'high' }, tOne)).json.text, 'Applied. Go on.');
  const lines = (await d.owner('GET', `/api/chats/${one}`)).json.events.filter((e) => e.kind === 'setup-line');
  const lastOf = (lid) => lines.filter((e) => e.id === lid).at(-1);
  assert.deepEqual([lastOf(lines[0].id).undo, lastOf(lines[0].id).text], [false, 'Changed for this chat: model sonnet.'], 'the older line keeps its words, not its button');
  const newest = lines.find((e) => e.id !== lines[0].id);
  assert.deepEqual([lastOf(newest.id).undo, lastOf(newest.id).text], [true, 'Changed for this chat: effort high.'], 'the newest has it');
  // The same change again changes nothing: the chat is told so in plain words, never as a failed call.
  const same = (await setup({ scope: 'chat', lead_effort: 'high' }, tOne)).json;
  assert.deepEqual([same.isError, same.text], [false, SAY.SAME], JSON.stringify(same));
  const after = (await d.owner('GET', `/api/chats/${one}`)).json.events.filter((e) => e.kind === 'setup-line');
  assert.equal(after.length, lines.length, 'no new line for a call that changed nothing');
  await d.owner('POST', `/api/chats/${one}/stop`, {});
  await until('the turn ended', async () => (await stateOf(one))?.status === 'waiting');
  // No turn runs now: nothing the model says may change it.
  assert.equal((await setup({ scope: 'chat', lead_model: 'haiku' }, tOne)).json.text, SAY.OWNER);

  // A second chat: its token names it, whatever the body says; the first chat keeps its model.
  const two = (await d.owner('POST', '/api/chats', { dir: d.shop, profile: 'max', model: 'opus', permissionMode: 'manual', text: 'sleep' })).json.id;
  const tTwo = await tokenOf(two);
  assert.notEqual(tTwo, tOne);
  const other = (await setup({ scope: 'chat', lead_model: 'haiku' }, tTwo)).json;
  assert.equal(other.text, 'Applied. Go on.', JSON.stringify(other));
  await until('the second chat changed', async () => (await stateOf(two))?.model === 'haiku');
  assert.equal((await stateOf(one)).model, 'sonnet', 'the first chat is untouched');
  await d.owner('POST', `/api/chats/${two}/stop`, {});

  // A message from the dashboard itself (a schedule's send): its turn is not the owner's.
  await until('the second turn ended', async () => (await stateOf(two))?.status === 'waiting');
  await chatF.send(two, 'sleep');
  await until('the schedule turn runs', async () => (await stateOf(two))?.status === 'working');
  assert.equal((await setup({ scope: 'chat', lead_model: 'opus' }, tTwo)).json.text, SAY.OWNER);
  assert.equal((await stateOf(two)).model, 'haiku');
  await d.owner('POST', `/api/chats/${two}/stop`, {});
});

test('C2: tools/list is the same bytes on every call, and its input is closed', async () => {
  const { handleMessage } = await import('../../src/assistant/mcp.mjs');
  const { SETUP_CATALOG } = await import('../../src/chat/setupmcp.mjs');
  const list = async () => JSON.stringify(await handleMessage({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, { call: async () => ({}) }, SETUP_CATALOG));
  const a = await list();
  assert.equal(await list(), a);
  const tools = JSON.parse(a).result.tools;
  assert.deepEqual(tools.map((x) => x.name), ['set_up', 'config']);
  assert.equal(tools[1].inputSchema.additionalProperties, false);
  assert.equal(tools[0].inputSchema.additionalProperties, false);
  assert.equal(tools[0].inputSchema.required, undefined, 'every field optional');
});

test('C3: another provider waits for the reply end, then the next start runs there and Hoprig sends the chat on', { timeout: 120_000, skip: SHELL_STANDINS.skip }, async (t) => {
  const { SETUP_GO_ON } = await import('../../src/chat/setupdoor.mjs');
  const d = await dashboard(t, 'setup-later');
  const chatF = d.app.features.find((f) => f.name === 'chat');
  const release = path.join(d.box.root, 'release-1');
  const id = (await d.owner('POST', '/api/chats', { dir: d.shop, profile: 'max', model: 'opus', permissionMode: 'manual', text: `waitfor ${release}` })).json.id;
  const f = path.join(d.box.state, 'setup-servers', `${id}.token`);
  await until('its token', () => fs.existsSync(f));
  const token = fs.readFileSync(f, 'utf8').trim();
  const r = (await request(d.base, 'POST', '/api/chat-setup', { body: { scope: 'chat', lead_provider: 'gate', lead_effort: 'high', go_on: true }, headers: { Authorization: `Bearer ${token}` } })).json;
  assert.equal(r.text, 'Saved. It takes effect when this reply ends: end the reply now in one short sentence.', JSON.stringify(r));
  assert.equal(chatF.recordOf(id).profile, 'max', 'nothing moves in the middle of a reply');
  const view = async () => (await d.owner('GET', `/api/chats/${id}`)).json;
  const waits = (await view()).events.find((e) => e.kind === 'setup-line');
  assert.equal(waits.text, 'Changed for this chat: provider Gate · effort high. It starts with the next reply.');
  assert.equal(waits.undo, false, 'no Undo before it is applied');
  // A message of his written meanwhile is queued: it is not lost by the change.
  await d.owner('POST', `/api/chats/${id}/send`, { text: 'echo after' });
  fs.writeFileSync(release, '');
  await until('the change applied', () => chatF.recordOf(id).profile === 'gate');
  assert.equal(chatF.recordOf(id).effort, 'high');
  const v = await until('the continue message answered', async () => {
    const x = await view();
    return x.events.filter((e) => e.kind === 'turn-end').length >= 3 && x;
  });
  const users = v.events.filter((e) => e.kind === 'user');
  assert.deepEqual(users.map((e) => [e.text.startsWith('waitfor') ? 'waitfor' : e.text, e.by || null]), [['waitfor', null], ['echo after', null], [SETUP_GO_ON, 'hoprig']], 'his queued message first, then Hoprig own, shown as Hoprig');
  const lines = v.events.filter((e) => e.kind === 'setup-line');
  assert.equal(lines.at(-1).text, 'Changed for this chat: provider Gate · effort high.');
  assert.equal(lines.at(-1).undo, true);
  assert.deepEqual(d.providers(), ['max', 'gate'], 'the second start runs on the provider said');
  const second = d.starts()[1];
  assert.equal(second[second.indexOf('--effort') + 1], 'high');
  assert.ok(second.includes('--resume'), 'the conversation goes on');
});

test('C3: a reply the owner stopped sends nothing on; the change still holds', { timeout: 120_000, skip: SHELL_STANDINS.skip }, async (t) => {
  const { SETUP_GO_ON } = await import('../../src/chat/setupdoor.mjs');
  const d = await dashboard(t, 'setup-stopped');
  const chatF = d.app.features.find((f) => f.name === 'chat');
  const id = (await d.owner('POST', '/api/chats', { dir: d.shop, profile: 'max', model: 'opus', permissionMode: 'manual', text: 'sleep' })).json.id;
  const f = path.join(d.box.state, 'setup-servers', `${id}.token`);
  await until('its token', () => fs.existsSync(f));
  const token = fs.readFileSync(f, 'utf8').trim();
  const r = (await request(d.base, 'POST', '/api/chat-setup', { body: { scope: 'chat', lead_on: true, go_on: true }, headers: { Authorization: `Bearer ${token}` } })).json;
  assert.match(r.text, /^Saved\./);
  await d.owner('POST', `/api/chats/${id}/stop`, {});
  await until('Lead model on', () => chatF.recordOf(id).lead === true);
  await new Promise((res) => setTimeout(res, 500));
  const v = (await d.owner('GET', `/api/chats/${id}`)).json;
  assert.ok(!v.events.some((e) => e.kind === 'user' && e.text === SETUP_GO_ON), 'nothing sent after his Stop');
});

test('C4: a provider billed by use asks on a card; his yes changes it, Undo puts it back, and the record holds across a restart', { timeout: 120_000, skip: SHELL_STANDINS.skip }, async (t) => {
  const { writeProfile } = await import('../../src/profiles.mjs');
  const d = await dashboard(t, 'setup-card');
  writeProfile('paid', { label: 'Paid key', env: { ANTHROPIC_API_KEY: 'sk-' + 'ant-api-test-abcdefghij' } });
  const chatF = d.app.features.find((f) => f.name === 'chat');
  const id = (await d.owner('POST', '/api/chats', { dir: d.shop, profile: 'max', model: 'opus', permissionMode: 'manual', text: 'sleep' })).json.id;
  const f = path.join(d.box.state, 'setup-servers', `${id}.token`);
  await until('its token', () => fs.existsSync(f));
  const token = fs.readFileSync(f, 'utf8').trim();
  const r = (await request(d.base, 'POST', '/api/chat-setup', { body: { scope: 'chat', lead_provider: 'paid' }, headers: { Authorization: `Bearer ${token}` } })).json;
  assert.equal(r.text, 'The owner is asked on a card in the chat. Nothing is changed yet: go on without it.', JSON.stringify(r));
  const view = async () => (await d.owner('GET', `/api/chats/${id}`)).json;
  const card = (await view()).events.find((e) => e.kind === 'setup-ask');
  assert.equal(card.head, 'Change the set-up?');
  assert.deepEqual(card.why, ['Paid key is billed by use: every request there is paid per token.']);
  assert.deepEqual(card.lines, ['For this chat: provider Paid key.'], 'what would change, never said as changed before the tap');
  assert.equal(chatF.recordOf(id).profile, 'max', 'nothing before his tap');
  // A second call while the card waits closes it as replaced and asks anew.
  await request(d.base, 'POST', '/api/chat-setup', { body: { scope: 'chat', lead_provider: 'paid', lead_effort: 'low' }, headers: { Authorization: `Bearer ${token}` } });
  const evs = (await view()).events;
  assert.equal(evs.find((e) => e.kind === 'setup-ask-closed' && e.id === card.id).text, 'Replaced by a newer change.');
  const card2 = evs.filter((e) => e.kind === 'setup-ask').at(-1);
  assert.notEqual(card2.id, card.id);
  assert.equal((await d.owner('POST', `/api/chat-setup/${card.id}/answer`, { allow: true })).status, 404, 'the replaced card takes no answer');
  // Not his page (a bearer of another kind): refused.
  assert.notEqual((await request(d.base, 'POST', `/api/chat-setup/${card2.id}/answer`, { body: { allow: true }, headers: { Authorization: `Bearer ${token}` } })).status, 200);
  await d.owner('POST', `/api/chats/${id}/stop`, {});
  await until('the turn ended', async () => !(await view()).events.at(-1) || (await d.owner('GET', '/api/chats')).json.chats.find((c) => c.chatId === id).status === 'waiting');
  const yes = await d.owner('POST', `/api/chat-setup/${card2.id}/answer`, { allow: true });
  assert.equal(yes.status, 200, JSON.stringify(yes.json));
  assert.equal(chatF.recordOf(id).profile, 'paid');
  assert.equal(chatF.recordOf(id).effort, 'low');
  const after = (await view()).events;
  assert.equal(after.find((e) => e.kind === 'setup-ask-closed' && e.id === card2.id).text, 'Changed.');
  const line = after.filter((e) => e.kind === 'setup-line').at(-1);
  assert.equal(line.text, 'Changed for this chat: provider Paid key · effort low.');
  assert.equal(line.undo, true);
  const kept = JSON.parse(fs.readFileSync(path.join(d.box.state, 'chat-setup.json'), 'utf8'));
  assert.equal(kept.undo[id].id, line.id, 'kept in the state folder, so it holds across a restart');
  assert.equal((await d.owner('POST', `/api/chat-setup/${id}/undo`, { line: 's_0000000000' })).status, 409, 'only the newest change');
  const back = await d.owner('POST', `/api/chat-setup/${id}/undo`, { line: line.id });
  assert.equal(back.status, 200, JSON.stringify(back.json));
  assert.equal(back.json.text, 'Put back.');
  assert.equal(chatF.recordOf(id).profile, 'max');
  assert.equal(chatF.recordOf(id).effort, null);
  const done = (await view()).events.filter((e) => e.kind === 'setup-line' && e.id === line.id).at(-1);
  assert.deepEqual([done.text, done.undo], ['Put back.', false]);
  assert.equal((await d.owner('POST', `/api/chat-setup/${id}/undo`, { line: line.id })).status, 409, 'put back once');
});

test('C4: the owner says no: nothing changes, and the card says so', { timeout: 120_000, skip: SHELL_STANDINS.skip }, async (t) => {
  const d = await dashboard(t, 'setup-no');
  const chatF = d.app.features.find((f) => f.name === 'chat');
  const id = (await d.owner('POST', '/api/chats', { dir: d.shop, profile: 'max', model: 'opus', permissionMode: 'manual', text: 'sleep' })).json.id;
  const f = path.join(d.box.state, 'setup-servers', `${id}.token`);
  await until('its token', () => fs.existsSync(f));
  const token = fs.readFileSync(f, 'utf8').trim();
  const r = (await request(d.base, 'POST', '/api/chat-setup', { body: { scope: 'chat', permission_mode: 'acceptEdits' }, headers: { Authorization: `Bearer ${token}` } })).json;
  assert.match(r.text, /asked on a card/);
  const card = (await d.owner('GET', `/api/chats/${id}`)).json.events.find((e) => e.kind === 'setup-ask');
  assert.deepEqual(card.why, ['Accept edits lets more run without asking than Manual.']);
  assert.equal((await d.owner('POST', `/api/chat-setup/${card.id}/answer`, { allow: false })).status, 200);
  assert.equal(chatF.recordOf(id).permissionMode, 'manual');
  const closed = (await d.owner('GET', `/api/chats/${id}`)).json.events.find((e) => e.kind === 'setup-ask-closed');
  assert.equal(closed.text, 'Not changed.');
  await d.owner('POST', `/api/chats/${id}/stop`, {});
});

test('C5: chatSetup is on when absent, only true or false, and off it gives no tool to a chat that starts', { timeout: 120_000, skip: SHELL_STANDINS.skip }, async (t) => {
  const d = await dashboard(t, 'setup-switch');
  assert.equal((await d.owner('GET', '/api/settings')).json.chatSetup, true, 'on when absent');
  assert.equal((await d.owner('POST', '/api/settings', { chatSetup: 'yes' })).status, 400);
  const off = await d.owner('POST', '/api/settings', { chatSetup: false });
  assert.equal(off.status, 200, JSON.stringify(off.json));
  assert.equal(off.json.chatSetup, false);
  const id = (await d.owner('POST', '/api/chats', { dir: d.shop, profile: 'max', permissionMode: 'manual', text: 'hello' })).json.id;
  const first = await until('the start', () => d.starts()[0]);
  assert.ok(!first.includes('--mcp-config') && !first.includes('--append-system-prompt'), 'off: the start of today');
  assert.ok(!fs.existsSync(path.join(d.box.state, 'setup-servers', `${id}.token`)));
  assert.equal((await d.owner('POST', '/api/settings', { chatSetup: true })).json.chatSetup, true);
});

test('C5: said for every new chat: Settings, the folder memory and the order hold what the line named', { timeout: 120_000, skip: SHELL_STANDINS.skip }, async (t) => {
  const d = await dashboard(t, 'setup-default');
  const { saveConfig } = await import('../../src/config.mjs');
  saveConfig({ autoSwitch: { enabled: false, order: ['max', 'gate'] } });
  // A chat ran in the folder with opus: its memory would win over Settings for the next chat there.
  const id = (await d.owner('POST', '/api/chats', { dir: d.shop, profile: 'max', model: 'opus', permissionMode: 'manual', text: 'sleep' })).json.id;
  const f = path.join(d.box.state, 'setup-servers', `${id}.token`);
  await until('its token', () => fs.existsSync(f));
  const token = fs.readFileSync(f, 'utf8').trim();
  const r = (await request(d.base, 'POST', '/api/chat-setup', { body: { scope: 'default', lead_model: 'sonnet', lead_effort: 'high' }, headers: { Authorization: `Bearer ${token}` } })).json;
  assert.equal(r.text, 'Applied. Go on.', JSON.stringify(r));
  const line = (await d.owner('GET', `/api/chats/${id}`)).json.events.filter((e) => e.kind === 'setup-line').at(-1);
  assert.equal(line.text, 'Changed for every new chat: model sonnet · effort high.');
  const s = (await d.owner('GET', '/api/settings')).json;
  assert.deepEqual([s.sessionDefaults.model, s.sessionDefaults.effort], ['sonnet', 'high']);
  const chatF = d.app.features.find((x) => x.name === 'chat');
  assert.equal(chatF.recordOf(id).model, 'opus', 'this chat is not changed');
  await d.owner('POST', `/api/chats/${id}/stop`, {});
  // The next chat in the same folder takes the new default, not the folder's last opus.
  const next = (await d.owner('POST', '/api/chats', { dir: d.shop, profile: 'max' })).json.id;
  assert.deepEqual([chatF.recordOf(next).model, chatF.recordOf(next).effort], ['sonnet', 'high']);
  // A provider for new chats: first in the order, and the Providers page data says so.
  await d.owner('POST', `/api/chats/${next}/send`, { text: 'sleep' });
  const f2 = path.join(d.box.state, 'setup-servers', `${next}.token`);
  await until('its token', () => fs.existsSync(f2));
  const t2 = fs.readFileSync(f2, 'utf8').trim();
  await until('its turn runs', async () => (await d.owner('GET', '/api/chats')).json.chats.find((c) => c.chatId === next)?.status === 'working');
  const g = (await request(d.base, 'POST', '/api/chat-setup', { body: { scope: 'default', lead_provider: 'gate' }, headers: { Authorization: `Bearer ${t2}` } })).json;
  assert.equal(g.text, 'Applied. Go on.', JSON.stringify(g));
  assert.deepEqual((await d.owner('GET', '/api/settings')).json.autoSwitch.order, ['gate', 'max']);
  const l2 = (await d.owner('GET', `/api/chats/${next}`)).json.events.filter((e) => e.kind === 'setup-line').at(-1);
  assert.equal(l2.text, 'Gate is now first in your order: with Auto mode off, a new chat starts on it where the folder has no provider of its own yet.');
  // Undo puts the order back.
  assert.equal((await d.owner('POST', `/api/chat-setup/${next}/undo`, { line: l2.id })).json.text, 'Put back.');
  assert.deepEqual((await d.owner('GET', '/api/settings')).json.autoSwitch.order, ['max', 'gate']);
  await d.owner('POST', `/api/chats/${next}/stop`, {});
});

test('C6: the owner example, from his sentence to the second start: lead at the top model, helpers on Gate with a coder and a fast runner', { timeout: 120_000, skip: SHELL_STANDINS.skip }, async (t) => {
  const { saveConfig } = await import('../../src/config.mjs');
  const { forgetModels, modelsFor } = await import('../../src/models/catalog.mjs');
  const { helpersRefused } = await import('../../src/router/via.mjs');
  // A stand-in for the router: it answers the ping, so no real router is started (src/router.mjs ensureRouter).
  const stub = http.createServer((req, res) => res.writeHead(200, { 'content-type': 'application/json' }).end('{}'));
  await new Promise((r) => stub.listen(0, '127.0.0.1', r));
  t.after(() => new Promise((r) => stub.close(r)));
  const d = await dashboard(t, 'setup-helpers');
  saveConfig({ router: { port: stub.address().port } });
  // Gate's list, as its endpoint would give it (never asked: its address refuses).
  const GATE = ['claude-haiku-4-5', 'claude-sonnet-4-5', 'claude-opus-4-6'];
  forgetModels('gate'); // an earlier test of this file asked its refusing address: that failure is kept a while
  await modelsFor('gate', { fetchImpl: async () => new Response(JSON.stringify({ data: GATE.map((id) => ({ id })) })) });
  const chatF = d.app.features.find((f) => f.name === 'chat');
  const release = path.join(d.box.root, 'release-helpers');
  const id = (await d.owner('POST', '/api/chats', { dir: d.shop, profile: 'max', model: 'sonnet', permissionMode: 'manual', text: `waitfor ${release}` })).json.id;
  const f = path.join(d.box.state, 'setup-servers', `${id}.token`);
  await until('its token', () => fs.existsSync(f));
  let token = fs.readFileSync(f, 'utf8').trim();
  const call = (body) => request(d.base, 'POST', '/api/chat-setup', { body, headers: { Authorization: `Bearer ${token}` } });
  // "Lead on Max with the strongest of all, helpers on Gate: code on claude-opus-4-6, running on the fast model."
  const said = { scope: 'chat', lead_provider: 'max', lead_model: 'top', helpers_provider: 'gate', helpers_models: { coder: 'claude-opus-4-6', runner: 'fast' }, go_on: true };
  const r = (await call(said)).json;
  assert.equal(r.text, 'Saved. It takes effect when this reply ends: end the reply now in one short sentence.', JSON.stringify(r));
  const top = chatF.recordOf(id).model;
  assert.notEqual(top, 'sonnet', 'the top model applied at once');
  const wanted = { provider: 'gate', models: { coder: 'claude-opus-4-6', runner: 'claude-haiku-4-5' } };
  fs.writeFileSync(release, '');
  await until('the helpers applied', () => JSON.stringify(chatF.recordOf(id).helpers) === JSON.stringify(wanted)).catch(async (e) => {
    const x = (await d.owner('GET', `/api/chats/${id}`)).json;
    throw new Error(`${e.message}: ${JSON.stringify(chatF.recordOf(id).helpers)} | ${x.events.filter((ev) => /setup|notice/.test(ev.kind)).map((ev) => ev.text).join(' || ')}`);
  });
  assert.equal(chatF.recordOf(id).lead, true, 'helpers turn Lead model on');
  const second = await until('the second start', () => d.starts()[1]);
  const agents = JSON.parse(second[second.indexOf('--agents') + 1]);
  assert.equal(agents['hoprig-coder'].model, 'claude-opus-4-6');
  assert.equal(agents['hoprig-runner'].model, 'claude-haiku-4-5');
  assert.equal(second[second.indexOf('--model') + 1], top);
  assert.ok(second.includes('--resume'), 'the conversation goes on');
  const routes = fs.readdirSync(path.join(d.box.state, 'routes'));
  assert.equal(routes.length, 1, 'the start wrote its route');
  assert.equal(JSON.parse(fs.readFileSync(path.join(d.box.state, 'routes', routes[0]), 'utf8')).helpers.provider, 'gate');
  const v = await until('the continue message answered', async () => {
    const x = (await d.owner('GET', `/api/chats/${id}`)).json;
    return x.events.filter((e) => e.kind === 'turn-end').length >= 2 && x;
  });
  const line = v.events.filter((e) => e.kind === 'setup-line').at(-1);
  assert.equal(line.text, `Changed for this chat: model ${top} · Lead model on · helpers on Gate (code: claude-opus-4-6, running: claude-haiku-4-5).`);
  // A Claude sign-in never takes helpers: the sentence of the page.
  const v2 = await until('idle', async () => !(await d.owner('GET', `/api/chats/${id}`)).json.working);
  assert.ok(v2);
  await d.owner('POST', `/api/chats/${id}/send`, { text: `waitfor ${release}-2` });
  await until('its turn runs', async () => (await d.owner('GET', '/api/chats')).json.chats.find((c) => c.chatId === id)?.status === 'working');
  token = fs.readFileSync(f, 'utf8').trim(); // a new start of the process, a new token
  assert.ok(d.starts().length > 1, 'read after the second start');
  const signin = (await call({ scope: 'chat', lead_provider: 'gate', lead_model: 'claude-sonnet-4-5', helpers_provider: 'max' })).json;
  assert.equal(signin.text, helpersRefused('Max'));
  // The same sentence for every new chat: Settings holds Lead and the helpers, and the next chat in the folder takes them.
  const dflt = (await call({ ...said, scope: 'default', go_on: undefined })).json;
  assert.equal(dflt.text, 'Applied. Go on.', JSON.stringify(dflt));
  const s = (await d.owner('GET', '/api/settings')).json.sessionDefaults;
  assert.deepEqual([s.lead, s.helpers], [true, wanted]);
  fs.writeFileSync(`${release}-2`, '');
  const next = (await d.owner('POST', '/api/chats', { dir: d.shop, profile: 'max' })).json.id;
  assert.deepEqual([chatF.recordOf(next).lead, chatF.recordOf(next).helpers], [true, wanted]);
});

test('MUST-FIX 3: two changes that wait in one reply are both applied when it ends', { timeout: 120_000, skip: SHELL_STANDINS.skip }, async (t) => {
  const d = await dashboard(t, 'setup-two');
  const chatF = d.app.features.find((f) => f.name === 'chat');
  const release = path.join(d.box.root, 'release-two');
  const id = (await d.owner('POST', '/api/chats', { dir: d.shop, profile: 'max', model: 'opus', permissionMode: 'manual', text: `waitfor ${release}` })).json.id;
  const f = path.join(d.box.state, 'setup-servers', `${id}.token`);
  await until('its token', () => fs.existsSync(f));
  const token = fs.readFileSync(f, 'utf8').trim();
  const call = (body) => request(d.base, 'POST', '/api/chat-setup', { body, headers: { Authorization: `Bearer ${token}` } });
  assert.match((await call({ scope: 'chat', lead_provider: 'gate' })).json.text, /^Saved\./);
  assert.match((await call({ scope: 'chat', lead_on: true })).json.text, /^Saved\./);
  fs.writeFileSync(release, '');
  await until('both applied', () => chatF.recordOf(id).profile === 'gate' && chatF.recordOf(id).lead === true);
  const lines = (await d.owner('GET', `/api/chats/${id}`)).json.events.filter((e) => e.kind === 'setup-line');
  const last = lines.at(-1);
  assert.match(last.text, /provider Gate/);
  assert.match(last.text, /Lead model on/);
  assert.equal(last.undo, true);
  // Undo puts back both.
  assert.equal((await d.owner('POST', `/api/chat-setup/${id}/undo`, { line: last.id })).json.text, 'Put back.');
  assert.deepEqual([chatF.recordOf(id).profile, chatF.recordOf(id).lead], ['max', false]);
});

test('MUST-FIX 4: a chat opened or written in from a main computer page (its marked token, its page mark) gets the tool; a plain token gets none', { timeout: 120_000, skip: SHELL_STANDINS.skip }, async (t) => {
  const { createToken } = await import('../../src/machines/tokens.mjs');
  const { OWNER_PAGE_HEADER } = await import('../../src/machines/relay.mjs');
  const { SAY } = await import('../../src/chat/setup.mjs');
  const d = await dashboard(t, 'setup-hub');
  const chatF = d.app.features.find((f) => f.name === 'chat');
  const plain = createToken('script').token; // a token another program got (hoprig pair): not a main computer of his
  const hub = createToken('hub', { hub: true }).token; // the token of a main computer that added this one
  const open = (token, headers = {}) => request(d.base, 'POST', '/api/chats', { body: { dir: d.shop, profile: 'max', permissionMode: 'manual', text: 'sleep' }, headers: { Authorization: `Bearer ${token}`, ...headers } });
  const tokenFile = (id) => path.join(d.box.state, 'setup-servers', `${id}.token`);
  // A token without the main computer mark, even with the page mark: no tool, no sentence, the start of before.
  const viaPlain = await open(plain, { [OWNER_PAGE_HEADER]: '1' });
  assert.equal(viaPlain.status, 200, JSON.stringify(viaPlain.json));
  const first = await until('its start', () => d.starts()[0]);
  assert.ok(!first.includes('--mcp-config') && !first.includes('--append-system-prompt'), 'a plain token: no tool');
  assert.ok(!fs.existsSync(tokenFile(viaPlain.json.id)));
  // The main computer token without its page mark (a request of its own, not its signed-in page): none either.
  const noMark = await open(hub);
  assert.equal(noMark.status, 200, JSON.stringify(noMark.json));
  const second = await until('the second start', () => d.starts()[1]);
  assert.ok(!second.includes('--mcp-config'), 'no page mark: no tool');
  // Opened on the main computer page: the tool, and his message there is his own turn.
  const viaHub = await open(hub, { [OWNER_PAGE_HEADER]: '1' });
  assert.equal(viaHub.status, 200, JSON.stringify(viaHub.json));
  const third = await until('the third start', () => d.starts()[2]);
  assert.ok(third.includes('--mcp-config'), 'his page on the main computer: the tool');
  await until('its token', () => fs.existsSync(tokenFile(viaHub.json.id)));
  const call = async (body) => (await request(d.base, 'POST', '/api/chat-setup', { body, headers: { Authorization: `Bearer ${fs.readFileSync(tokenFile(viaHub.json.id), 'utf8').trim()}` } })).json;
  assert.equal((await call({ scope: 'chat', lead_effort: 'high' })).text, 'Applied. Go on.');
  assert.equal(chatF.recordOf(viaHub.json.id).effort, 'high');
  // A message written in from that page later is his too; one sent with the plain token is not.
  await d.owner('POST', `/api/chats/${viaHub.json.id}/stop`, {});
  await until('the turn ended', async () => (await d.owner('GET', '/api/chats')).json.chats.find((c) => c.chatId === viaHub.json.id)?.status === 'waiting');
  const sent = await request(d.base, 'POST', `/api/chats/${viaHub.json.id}/send`, { body: { text: 'sleep' }, headers: { Authorization: `Bearer ${plain}`, [OWNER_PAGE_HEADER]: '1' } });
  assert.equal(sent.status, 200, JSON.stringify(sent.json));
  await until('its turn runs', async () => (await d.owner('GET', '/api/chats')).json.chats.find((c) => c.chatId === viaHub.json.id)?.status === 'working');
  assert.equal((await call({ scope: 'chat', lead_effort: 'low' })).text, SAY.OWNER, 'a plain token message is not his');
  await d.owner('POST', `/api/chats/${viaHub.json.id}/stop`, {});
  await until('the turn ended again', async () => (await d.owner('GET', '/api/chats')).json.chats.find((c) => c.chatId === viaHub.json.id)?.status === 'waiting');
  const his = await request(d.base, 'POST', `/api/chats/${viaHub.json.id}/send`, { body: { text: 'sleep' }, headers: { Authorization: `Bearer ${hub}`, [OWNER_PAGE_HEADER]: '1' } });
  assert.equal(his.status, 200, JSON.stringify(his.json));
  await until('his turn runs', async () => (await d.owner('GET', '/api/chats')).json.chats.find((c) => c.chatId === viaHub.json.id)?.status === 'working');
  assert.equal((await call({ scope: 'chat', lead_effort: 'low' })).text, 'Applied. Go on.');
  // Undo is his tap on that page too; the plain token cannot press it.
  const undoLine = (await d.owner('GET', `/api/chats/${viaHub.json.id}`)).json.events.filter((e) => e.kind === 'setup-line' && e.undo === true).at(-1).id;
  const undo = (token) => request(d.base, 'POST', `/api/chat-setup/${viaHub.json.id}/undo`, { body: { line: undoLine }, headers: { Authorization: `Bearer ${token}`, [OWNER_PAGE_HEADER]: '1' } });
  assert.equal((await undo(plain)).status, 403);
  const back = await undo(hub);
  assert.deepEqual([back.status, back.json.text], [200, 'Put back.'], JSON.stringify(back.json));
  assert.equal(chatF.recordOf(viaHub.json.id).effort, 'high');
  await d.owner('POST', `/api/chats/${viaHub.json.id}/stop`, {});
  // His own page here: the tool, as before.
  await d.owner('POST', '/api/chats', { dir: d.shop, profile: 'max', permissionMode: 'manual', text: 'hello' });
  const fourth = await until('the fourth start', () => d.starts()[3]);
  assert.ok(fourth.includes('--mcp-config'), 'his own page: the tool');
});

test('a change to a route the provider refuses changes nothing and the chat says why; one it serves is changed as today; no new route, no ask', { timeout: 120_000, skip: SHELL_STANDINS.skip }, async (t) => {
  const { forgetModels, modelsFor } = await import('../../src/models/catalog.mjs');
  const SAID = 'There is an issue with the selected model (claude-opus-5-6). It may not exist or you may not have access to it.';
  const refuse = (b) => (b.model === 'claude-opus-5-6' ? [400, { type: 'error', error: { type: 'invalid_request_error', message: SAID } }]
    : b.model === 'claude-haiku-4-5' ? [400, { type: 'error', error: { type: 'invalid_request_error', message: 'max_tokens: must be at least 16' } }] : [200, { type: 'message', content: [] }]);
  const d = await dashboard(t, 'setup-proof', {}, { answer: refuse });
  forgetModels('gate');
  await modelsFor('gate', { fetchImpl: async () => new Response(JSON.stringify({ data: ['claude-haiku-4-5', 'claude-sonnet-4-5', 'claude-opus-5-6'].map((id) => ({ id })) })) });
  const chatF = d.app.features.find((f) => f.name === 'chat');
  const tokenOf = async (id) => {
    const f = path.join(d.box.state, 'setup-servers', `${id}.token`);
    await until('its token', () => fs.existsSync(f));
    return fs.readFileSync(f, 'utf8').trim();
  };
  const call = async (id, body) => (await request(d.base, 'POST', '/api/chat-setup', { body, headers: { Authorization: `Bearer ${await tokenOf(id)}` } })).json;
  const lines = async (id) => (await d.owner('GET', `/api/chats/${id}`)).json.events.filter((e) => e.kind === 'setup-line');
  const WHY = `It could not be changed: Gate refused claude-opus-5-6 (400): ${SAID}`;

  const id = (await d.owner('POST', '/api/chats', { dir: d.shop, profile: 'max', model: 'opus', permissionMode: 'manual', text: 'sleep' })).json.id;
  // Another provider: one request first (max_tokens 1), on the model the chat would send there.
  const r = await call(id, { scope: 'chat', lead_provider: 'gate' });
  assert.deepEqual([r.isError, r.text], [true, `${WHY} Nothing was changed.`]);
  assert.deepEqual([chatF.recordOf(id).profile, chatF.recordOf(id).model, chatF.recordOf(id).lead], ['max', 'opus', false], 'nothing changed');
  assert.deepEqual((await lines(id)).map((e) => [e.text, e.undo]), [[WHY, false]], 'the chat says why, in the provider own words');
  assert.equal(d.asked.length, 1);
  assert.equal(d.asked[0].url, 'http://127.0.0.1:9/v1/messages');
  assert.deepEqual(d.asked[0].body, { model: 'claude-opus-5-6', max_tokens: 1, messages: [{ role: 'user', content: 'Hi' }] });
  // A change that moves no route asks nothing.
  assert.equal((await call(id, { scope: 'chat', lead_effort: 'high' })).text, 'Applied. Go on.');
  assert.equal(d.asked.length, 1, 'nothing asked for an effort');
  // Helpers on a model the provider refuses: the same.
  const h = await call(id, { scope: 'chat', helpers_provider: 'gate', helpers_models: { runner: 'claude-opus-5-6' } });
  assert.deepEqual([h.isError, h.text], [true, `${WHY} Nothing was changed.`]);
  assert.deepEqual([chatF.recordOf(id).helpers ?? null, chatF.recordOf(id).lead], [null, false], 'no helpers, Lead still off');
  assert.equal(d.asked.length, 2);
  // A model it serves: changed as today (at the reply end), after one request.
  assert.match((await call(id, { scope: 'chat', lead_provider: 'gate', lead_model: 'claude-sonnet-4-5' })).text, /^Saved\./);
  assert.equal(d.asked.length, 3);
  assert.equal(d.asked[2].body.model, 'claude-sonnet-4-5');
  await d.owner('POST', `/api/chats/${id}/stop`, {});
  await until('the change applied', () => chatF.recordOf(id).profile === 'gate');
  assert.equal(chatF.recordOf(id).model, 'claude-sonnet-4-5');

  // A model change that applies at once in a chat on a key provider: refused the same way, the model stays.
  const two = (await d.owner('POST', '/api/chats', { dir: d.shop, profile: 'gate', model: 'claude-sonnet-4-5', permissionMode: 'manual', text: 'sleep' })).json.id;
  const now = await call(two, { scope: 'chat', lead_model: 'claude-opus-5-6' });
  assert.deepEqual([now.isError, now.text], [true, `${WHY} Nothing was changed.`]);
  assert.equal(chatF.recordOf(two).model, 'claude-sonnet-4-5');
  assert.deepEqual((await lines(two)).map((e) => e.text), [WHY]);
  assert.equal(d.asked.length, 4);
  // A 400 whose words do not name the model (a gateway that wants more than max_tokens 1) proves nothing: changed.
  assert.equal((await call(two, { scope: 'chat', lead_model: 'claude-haiku-4-5' })).text, 'Applied. Go on.');
  assert.equal(d.asked.length, 5);
  await until('the model changed', () => chatF.recordOf(two).model === 'claude-haiku-4-5');
  await d.owner('POST', `/api/chats/${two}/stop`, {});
});
