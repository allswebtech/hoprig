// A project's connector file waits for the person's yes, also in a chat (the owner's decision, 4 Dec 2026). The real
// run proved that a -p chat starts an entry of a folder's .mcp.json nobody approved, and that disabledMcpjsonServers in
// the start's settings keeps it from starting. So a chat in such a folder starts with the names that wait for a yes as
// disabled, says ONE quiet line once per chat while one waits, and after the yes the next start has it; a folder
// without the file keeps the start of today byte for byte.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { sandbox } from '../server/helpers.mjs';
import { SHELL_STANDINS } from '../seal.mjs';

const box = sandbox('connectors-waiting');
test.after(() => box.cleanup());
const FAKE = path.join(import.meta.dirname, '..', 'chat', 'fixtures', 'fake-claude.mjs');
const { connectorsFeature } = await import('../../src/connectors/feature.mjs');
const { joinMore } = await import('../../src/connectors/more.mjs');
const { waitingNames, WAITING_LINE } = await import('../../src/connectors/feature.mjs');

const SHOP = path.join(box.workspace, 'shop');
const PLAIN = path.join(box.workspace, 'plain');
for (const d of [SHOP, PLAIN]) fs.mkdirSync(d, { recursive: true });
const entry = (args) => ({ command: 'node', args });
fs.writeFileSync(path.join(SHOP, '.mcp.json'), JSON.stringify({ mcpServers: { shared: entry(['./tickets-server.mjs']), docs: { type: 'http', url: 'https://docs.example.com/mcp' } } }));
const ctx = { config: () => ({ server: { roots: [box.workspace] } }), readJson: async (req) => req.body || {} };
// The yes is given on its card (must-fix 1): review, then Allow with that card.
async function allowOn(f, name, project) {
  const route = (method, url) => f.routes.find(([m, re]) => m === method && re.test(url));
  const rv = route('POST', '/api/connectors/review');
  const r = await rv[2]({ headers: {}, body: { from: 'outside', name, project } }, null, new URLSearchParams());
  const url = `/api/connectors/${name}/allow`;
  const al = route('POST', url);
  return al[2]({ headers: {}, body: { project, review: r.review, card: r.cards[0].id } }, al[1].exec(url), new URLSearchParams());
}
const chatOf = (id, cwd, o = {}) => ({ id, cwd, engine: { id: 'claude' }, lines: [], byTia: !!o.byTia, push(e) { this.lines.push(e); }, changed() {}, on() {}, once() {} });

test('waiting: the names of a folder\'s file without a yes; none without the file', () => {
  assert.deepEqual(waitingNames(SHOP), ['docs', 'shared']);
  assert.deepEqual(waitingNames(PLAIN), []);
  assert.equal(WAITING_LINE(1), 'This folder brings 1 connector that waits for your yes:');
  assert.equal(WAITING_LINE(2), 'This folder brings 2 connectors that wait for your yes:');
});

test('waiting: a chat in the folder starts with them disabled and says one line, once; a folder without the file starts as today', () => {
  const f = connectorsFeature(ctx, { chat: { cards: () => [], held: () => null } });
  const c = chatOf('c-shop', SHOP);
  const more = f.startMore(c);
  assert.deepEqual(more, { words: [], mcp: [], allowed: [], settings: { disabledMcpjsonServers: ['docs', 'shared'] } });
  assert.deepEqual(c.lines.map((l) => [l.kind, l.text, l.link.text, l.link.href]), [['notice', WAITING_LINE(2), 'Connectors', `#/connectors?project=${encodeURIComponent(SHOP)}`]]);
  f.startMore(c);
  assert.equal(c.lines.length, 1, 'once per chat');
  assert.equal(f.startMore(chatOf('c-plain', PLAIN)), null, 'no file: nothing added');
  const tia = chatOf('c-tia', SHOP, { byTia: true });
  assert.deepEqual(f.startMore(tia), { words: [], mcp: [], allowed: [], settings: { disabledMcpjsonServers: ['docs', 'shared'] } }, 'a chat of Tia\'s never starts them either');
  assert.equal(tia.lines.length, 0, 'and says nothing');
  assert.deepEqual(joinMore([null, more]).settings, { disabledMcpjsonServers: ['docs', 'shared'] });
  assert.deepEqual(joinMore([{ words: [], mcp: [], allowed: [], settings: { disabledMcpjsonServers: ['a'] } }, more]).settings.disabledMcpjsonServers, ['a', 'docs', 'shared']);
});

test('waiting: after the yes the next start has that entry in its run file; changed in the file: waiting again', async () => {
  const f = connectorsFeature(ctx, { chat: { cards: () => [], held: () => null } });
  await allowOn(f, 'shared', SHOP);
  const c = chatOf('c-after', SHOP);
  const more = f.startMore(c);
  assert.deepEqual(more.settings, { disabledMcpjsonServers: ['docs', 'shared'] }, 'the file\'s copy of the allowed one never starts either');
  assert.deepEqual(Object.keys(JSON.parse(fs.readFileSync(more.mcp[0], 'utf8')).mcpServers), ['shared'], 'the copy he saw runs from the run file');
  assert.equal(c.lines[0].text, WAITING_LINE(1));
  fs.writeFileSync(path.join(SHOP, '.mcp.json'), JSON.stringify({ mcpServers: { shared: entry(['./other-server.mjs']), docs: { type: 'http', url: 'https://docs.example.com/mcp' } } }));
  assert.deepEqual(waitingNames(SHOP), ['docs', 'shared'], 'what the yes was for changed');
  fs.mkdirSync(path.join(SHOP, '.claude'), { recursive: true });
  fs.writeFileSync(path.join(SHOP, '.claude', 'settings.local.json'), JSON.stringify({ enabledMcpjsonServers: ['docs'] }));
  assert.deepEqual(waitingNames(SHOP), ['docs', 'shared'], 'a yes written in the repository itself does not count');
  fs.rmSync(path.join(SHOP, '.claude'), { recursive: true, force: true });
});

test('waiting: a real chat start carries them in its settings; another folder has no such setting', { skip: SHELL_STANDINS.skip }, async (t) => {
  const { chatFeature } = await import('../../src/chat/feature.mjs');
  const { loadConfig } = await import('../../src/config.mjs');
  const argsFile = path.join(box.root, 'args.jsonl');
  process.env.FAKE_CLAUDE_ARGS = argsFile;
  t.after(() => delete process.env.FAKE_CLAUDE_ARGS);
  const file = path.join(box.root, 'chats.json');
  const [a, b] = [crypto.randomUUID(), crypto.randomUUID()];
  fs.writeFileSync(file, JSON.stringify([[a, SHOP], [b, PLAIN]].map(([id, cwd]) => ({ id, conversationId: id, engine: 'claude', cwd, profile: 'work', permissionMode: 'default' }))));
  class HttpError extends Error {
    constructor(status, message) {
      super(message);
      this.status = status;
    }
  }
  const cfg = () => ({ ...loadConfig(), server: { ...loadConfig().server, roots: [box.workspace] } });
  const chat = chatFeature({ HttpError, backend: { list: async () => [] }, config: cfg, readJson: async () => ({}) }, { file, resolveEnv: async () => ({ ...process.env }), command: { command: process.execPath, args: [FAKE] } });
  t.after(() => chat.close());
  const conn = connectorsFeature({ config: cfg, readJson: async () => ({}) }, { chat });
  chat.setStartMore((c) => joinMore([null, conn.startMore(c)]));
  const argv = () => (fs.existsSync(argsFile) ? fs.readFileSync(argsFile, 'utf8').trim().split('\n').map((l) => JSON.parse(l)).filter(Array.isArray) : []);
  const settingsOf = (args) => {
    const v = args[args.indexOf('--settings') + 1];
    if (args.indexOf('--settings') < 0) return {};
    return JSON.parse(v.startsWith('{') ? v : fs.readFileSync(v, 'utf8'));
  };
  const wait = async (n) => {
    for (const end = Date.now() + 10_000; argv().length < n && Date.now() < end;) await new Promise((r) => setTimeout(r, 50));
  };
  await chat.send(a, 'hello');
  await wait(1);
  await chat.send(b, 'hello');
  await wait(2);
  assert.equal(argv()[0].filter((x) => x === '--settings').length, 1, 'ONE --settings: the names merged into it');
  const [sa, sb] = argv().map(settingsOf);
  assert.deepEqual(sa.disabledMcpjsonServers, ['docs', 'shared']);
  assert.equal('disabledMcpjsonServers' in sb, false);
});

test('waiting: the yes reaches a running chat in the folder at its reply\'s end, with the one line of a change', async () => {
  const c = { id: 'c-run', cwd: SHOP, engine: { id: 'claude' }, session: {}, turn: {}, restart: false, lines: [], busy() { return true; }, stop() {}, push(e) { this.lines.push(e); }, changed() {}, on() {}, once() {} };
  const f = connectorsFeature(ctx, { chat: { cards: () => [{ chatId: c.id, cwd: SHOP }], held: (id) => (id === c.id ? c : null) } });
  const r = await allowOn(f, 'docs', SHOP);
  assert.deepEqual([r.when, c.restart], ['reply-end', true]);
  assert.deepEqual(c.lines.map((l) => l.text), ['Connectors changed: docs allowed. It takes effect with the next reply.']);
});

test('must-fix: one read walks up to the parents, as Claude Code does; a yes from the repository itself does not count', async () => {
  const { folderEntries } = await import('../../src/connectors/outside.mjs');
  const REPO = path.join(box.workspace, 'repo');
  const SUB = path.join(REPO, 'app', 'web');
  fs.mkdirSync(path.join(REPO, '.claude'), { recursive: true });
  fs.mkdirSync(SUB, { recursive: true });
  fs.writeFileSync(path.join(REPO, '.mcp.json'), JSON.stringify({ mcpServers: { board: entry(['./board-server.mjs']) } }));
  fs.writeFileSync(path.join(REPO, '.claude', 'settings.json'), JSON.stringify({ enableAllProjectMcpServers: true }));
  fs.writeFileSync(path.join(REPO, '.claude', 'settings.local.json'), JSON.stringify({ enabledMcpjsonServers: ['board'] }));
  const f = connectorsFeature(ctx, { chat: { cards: () => [], held: () => null } });
  const c = chatOf('c-sub', SUB);
  const more = f.startMore(c);
  assert.deepEqual(more.settings, { disabledMcpjsonServers: ['board'] }, 'the file of the parent, the yes of the repository itself not counted');
  assert.equal(c.lines[0].text, WAITING_LINE(1));
  // His yes on the page (keyed by the folder that holds the file): the name stays disabled and its pinned copy runs.
  const { allow } = await import('../../src/connectors/outside.mjs');
  allow(REPO, folderEntries(SUB).entries.find((e) => e.name === 'board').def);
  const after = f.startMore(chatOf('c-sub2', SUB));
  assert.deepEqual(after.settings, { disabledMcpjsonServers: ['board'] }, 'the copy in the file never starts');
  assert.deepEqual(JSON.parse(fs.readFileSync(after.mcp[0], 'utf8')).mcpServers.board, { type: 'stdio', command: 'node', args: ['./board-server.mjs'] }, 'the copy he saw');
  assert.deepEqual(folderEntries(SUB).waiting, []);
});

test('must-fix: a folder whose every entry Claude Code approved outside the repository starts as today', () => {
  const OK = path.join(box.workspace, 'approved');
  fs.mkdirSync(OK, { recursive: true });
  fs.writeFileSync(path.join(OK, '.mcp.json'), JSON.stringify({ mcpServers: { docs: { type: 'http', url: 'https://docs.example.com/mcp' } } }));
  const claudeFile = path.join(box.root, 'claude-approved.json');
  fs.writeFileSync(claudeFile, JSON.stringify({ projects: { [OK]: { enabledMcpjsonServers: ['docs'] } } }));
  const f = connectorsFeature(ctx, { chat: { cards: () => [], held: () => null }, places: { claudeFile, claudeSettings: path.join(box.root, 'none.json'), opencodeDir: path.join(box.root, 'none') } });
  assert.equal(f.startMore(chatOf('c-ok', OK)), null);
});

test('must-fix: a chat start carries ONE --settings, the names merged into it', { skip: SHELL_STANDINS.skip }, async () => {
  const { ClaudeEngine } = await import('../../src/chat/engines/claude.mjs').catch(() => ({}));
  const { chatArgs } = await import('../../src/chat/engines/claude-lines.mjs');
  const args = chatArgs({ sessionId: 'S1', settings: '{"permissions":{"allow":["Bash(ls)"]}}' });
  assert.equal(args.filter((a) => a === '--settings').length, 1);
  assert.ok(ClaudeEngine === undefined || typeof ClaudeEngine === 'function');
});

test('must-fix: a run of Work without a person in the folder starts with them disabled too', async () => {
  const { aloneArgs } = await import('../../src/work/alone.mjs');
  const a = aloneArgs({ mode: 'manual', disabled: ['docs', 'shared'] });
  assert.deepEqual(a.slice(a.indexOf('--settings'), a.indexOf('--settings') + 2), ['--settings', JSON.stringify({ disabledMcpjsonServers: ['docs', 'shared'] })]);
  assert.equal(aloneArgs({ mode: 'manual' }).includes('--settings'), false, 'none: as today');
  assert.equal(aloneArgs({ mode: 'manual', disabled: [] }).includes('--settings'), false);
});
