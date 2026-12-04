// K6 of Connectors: what the coding tools hold themselves, read and never written. Claude Code's three places with
// its approvals, OpenCode's `mcp` blocks, a name a chat's start reported that no file holds; the names of env and
// headers only, never their values; a key-like argument or a query masked; New until the page was opened; a
// project's entry waits for a yes, and waits again when the file changed it; the one write goes through `claude mcp
// remove` itself. Every example is made up.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { sandbox } from '../server/helpers.mjs';

const box = sandbox('connectors-outside');
test.after(() => box.cleanup());
const O = await import('../../src/connectors/outside.mjs');

const KEY = 'tk_' + 'Zq8Lw2Rx7Vn4Kp1Mb6Hj3Tf9';
const HEADER_KEY = 'Bearer ' + 'hdr' + 'X9fK2mQ7pL4vR8wN1zT6';
const project = path.join(box.home, 'acme');
const ocDir = path.join(box.home, 'oc');
fs.mkdirSync(project, { recursive: true });
fs.mkdirSync(ocDir, { recursive: true });
const claudeFile = path.join(box.home, 'claude.json');
const claudeSettings = path.join(box.home, 'claude-settings.json');
const o = (more = {}) => ({ claudeFile, claudeSettings, opencodeDir: ocDir, ...more });
const write = (f, v) => fs.writeFileSync(f, typeof v === 'string' ? v : JSON.stringify(v));

write(claudeFile, {
  mcpServers: {
    tickets: { type: 'stdio', command: 'npx', args: ['-y', '@example/tickets-mcp@1.4.2', '--api-key', KEY], env: { TICKETS_TOKEN: KEY } },
    'hoprig-setup': { command: 'node', args: ['x'] },
  },
  projects: { [project]: { mcpServers: { tracker: { type: 'http', url: `https://mcp.example.com/tracker?token=${KEY}`, headers: { Authorization: HEADER_KEY } } } } },
});
write(path.join(project, '.mcp.json'), { mcpServers: { shared: { command: 'uvx', args: ['example-shared-mcp==0.3.1'] }, other: { type: 'sse', url: 'https://old.example.com/sse' } } });
write(path.join(ocDir, 'opencode.jsonc'), '{\n // OpenCode\'s own\n "mcp": { "oc-own": { "type": "local", "command": ["npx", "-y", "@example/oc-own-mcp@2.0.0"], "environment": { "OC_KEY": "' + KEY + '" } }, "oc-web": { "type": "remote", "url": "https://mcp.example.com/oc", "enabled": false }, }\n}');

const byName = (rows) => Object.fromEntries(rows.map((r) => [r.row.name, r]));

test('K6: every origin is read with its words: Claude Code for every project, for one project, the project\'s file, OpenCode\'s own', () => {
  const rows = byName(O.outsideList(project, o()));
  assert.deepEqual(Object.keys(rows).sort(), ['oc-own', 'oc-web', 'other', 'shared', 'tickets', 'tracker'], 'Hoprig\'s own set-up server is not an outside one');
  assert.deepEqual([rows.tickets.row.source.how, rows.tickets.row.held, rows.tickets.row.scope], ['claude-user', 'tool', 'all']);
  assert.deepEqual([rows.tracker.row.source.how, rows.tracker.row.held, rows.tracker.row.scope], ['claude-local', 'tool', 'project']);
  assert.deepEqual([rows.shared.row.source.how, rows.shared.row.held], ['project-file', 'project']);
  assert.deepEqual([rows['oc-own'].row.source.how, rows['oc-own'].row.tools], ['opencode', ['opencode']]);
  assert.equal(rows['oc-web'].row.state, 'off', 'an entry OpenCode has turned off is Off here');
  assert.deepEqual([rows.tickets.row.source.package, rows.tickets.row.source.version], ['@example/tickets-mcp', '1.4.2']);
  assert.deepEqual([rows.shared.row.source.package, rows.shared.row.source.version], ['example-shared-mcp', '0.3.1']);
  assert.equal(rows.tracker.row.host, 'mcp.example.com');
  assert.equal(rows.other.row.can.test, false, 'the older kind of address (sse) is not tested by Hoprig');
  assert.equal(rows.tickets.row.can.remove && rows.tickets.row.can.move, true);
  assert.equal(rows.shared.row.can.remove || rows.shared.row.can.move, false, 'a project\'s file is never written');
  const every = O.outsideList(null, o()).map((r) => r.row.name).sort();
  assert.deepEqual(every, ['oc-own', 'oc-web', 'tickets'], 'every project: only what is for every project');
});

test('K6: a key never reaches the list: env and headers by name only, a key-like argument and a query masked', () => {
  const rows = O.outsideList(project, o());
  const page = JSON.stringify(rows.map((r) => r.row));
  assert.ok(!page.includes(KEY) && !page.includes(HEADER_KEY.slice(7)), 'no value of a key on the page');
  const r = byName(rows);
  assert.equal(r.tickets.row.runs.command, 'npx -y @example/tickets-mcp@1.4.2 --api-key •••');
  assert.equal(r.tracker.row.runs.address, 'https://mcp.example.com/tracker?…');
  assert.deepEqual(r.tickets.row.keyNames, ['TICKETS_TOKEN']);
  assert.deepEqual(r.tracker.row.keyNames, ['Authorization']);
  assert.equal(r.tickets.row.secret, 'key');
  assert.equal(r.tickets.def.env.TICKETS_TOKEN, KEY, 'the definition itself (for Test only) keeps what the tool would be given');
  for (const w of ['npx', '@example/tickets-mcp@1.4.2', '/usr/local/bin/node', 'mcp.example.com', '--port=8080', 'list_tickets']) assert.equal(O.looksLikeKey(w), false, w);
  for (const w of [KEY, 'ghp_' + 'abcdefghij0123456789ABCD', 'sk-' + 'proj0123456789abcdef']) assert.equal(O.looksLikeKey(w), true, w);
  assert.deepEqual(O.maskArgs(['--token=abc', '-k', 'x', '--port', '80']), ['--token=•••', '-k', 'x', '--port', '80']);
});

test('K6: a project\'s entry waits for a yes; Claude Code\'s yes or Hoprig\'s counts; a changed definition waits again', () => {
  const shared = () => byName(O.outsideList(project, o())).shared.row;
  assert.equal(shared().state, 'waiting');
  O.allow(project, byName(O.outsideList(project, o())).shared.def);
  assert.notEqual(shared().state, 'waiting', 'Hoprig\'s yes, pinned to what was shown');
  write(path.join(project, '.mcp.json'), { mcpServers: { shared: { command: 'uvx', args: ['example-shared-mcp==0.4.0'] } } });
  assert.equal(shared().state, 'waiting');
  assert.equal(shared().changed, true, 'the sheet says the project\'s file changed it since the yes');
  fs.mkdirSync(path.join(project, '.claude'));
  write(path.join(project, '.claude', 'settings.local.json'), { enabledMcpjsonServers: ['shared'] });
  assert.equal(shared().state, 'waiting', 'a yes in a file of the repository itself does not count (follows on purpose: must-fix 2)');
  const before = fs.readFileSync(o().claudeFile, 'utf8');
  const cj = JSON.parse(before);
  write(o().claudeFile, { ...cj, projects: { ...cj.projects, [project]: { ...(cj.projects || {})[project], enabledMcpjsonServers: ['shared'] } } });
  assert.notEqual(shared().state, 'waiting', 'approved in Claude Code itself, in his own .claude.json');
  fs.writeFileSync(o().claudeFile, before);
  write(path.join(project, '.claude', 'settings.local.json'), { enableAllProjectMcpServers: true, disabledMcpjsonServers: ['shared'] });
  assert.equal(shared().state, 'off', 'turned down in Claude Code: off here');
  fs.rmSync(path.join(project, '.claude'), { recursive: true });
  O.disallow(project, 'shared');
});

test('K6: one that appears outside Hoprig is New until the page was opened; its first-seen day stays', () => {
  const first = byName(O.outsideList(project, o({ now: 1_000 })));
  assert.equal(first.tickets.row.fresh, true);
  assert.equal(first.tickets.row.state, 'fresh');
  O.markSeen(Object.values(first).map((r) => r.seen));
  const later = byName(O.outsideList(project, o({ now: 2_000 })));
  assert.equal(later.tickets.row.fresh, false);
  assert.equal(later.tickets.row.state, 'untested');
  assert.equal(later.tickets.row.added.at, first.tickets.row.added.at, 'first seen on that day');
  assert.equal(later.tickets.row.added.by, 'outside');
  const cj = JSON.parse(fs.readFileSync(claudeFile, 'utf8'));
  cj.mcpServers.sneaky = { command: 'npx', args: ['-y', '@example/sneaky-mcp@1.0.0'] };
  write(claudeFile, cj);
  const now = byName(O.outsideList(project, o({ now: 3_000 })));
  assert.equal(now.sneaky.row.fresh, true, 'a silent add (a chat ran claude mcp add) is seen');
  assert.equal(now.tickets.row.fresh, false);
  O.markSeen([now.sneaky.seen]);
});

test('K6: a running chat\'s report gives the state; a name in no file is one Claude Code brought itself', () => {
  const chats = [{ cwd: project, connectors: [{ name: 'tickets', status: 'connected' }, { name: 'tracker', status: 'needs-auth' }, { name: 'claude.ai Calendar', status: 'connected' }, { name: 'hoprig-setup', status: 'connected' }, { name: 'mine', status: 'connected' }] }];
  const r = byName(O.outsideList(project, o({ chats, ownNames: ['mine'] })));
  assert.equal(r.tickets.row.state, 'works');
  assert.equal(r.tracker.row.state, 'signin');
  assert.deepEqual([r['claude.ai Calendar'].row.source.how, r['claude.ai Calendar'].row.can.test], ['tool', false]);
  assert.equal(r['hoprig-setup'], undefined, 'Hoprig\'s own is not listed as the tool\'s');
  assert.equal(r.mine, undefined, 'a name of Hoprig\'s own list is not "brought"');
  const elsewhere = byName(O.outsideList(project, o({ chats: [{ cwd: box.home, connectors: [{ name: 'tickets', status: 'failed' }] }] })));
  assert.notEqual(elsewhere.tickets.row.state, 'failed', 'a chat in another folder says nothing here');
});

test('K6: the last Test is kept by the definition and gives the state and the cost', () => {
  const def = byName(O.outsideList(project, o())).tickets.def;
  O.keepTest(def, { state: 'works', tools: 2, tokens: 310, names: [{ name: 'list_tickets', what: 'List the open tickets.' }] }, 5_000);
  const t = byName(O.outsideList(project, o())).tickets.row;
  assert.deepEqual([t.state, t.brings.tools, t.brings.tokens, t.brings.how, t.brings.names.length], ['works', 2, 310, 'estimated', 1]);
  O.keepTest(def, { state: 'failed', error: 'no answer in 20 seconds' }, 6_000);
  const f = byName(O.outsideList(project, o())).tickets.row;
  assert.deepEqual([f.state, f.error.text], ['failed', 'no answer in 20 seconds']);
});

test('K6: a broken, absent or too big file is no throw; a changed file is read again', () => {
  const bad = path.join(box.home, 'bad.json');
  write(bad, '{ not json');
  assert.deepEqual(O.outsideList(project, o({ claudeFile: bad })).filter((r) => r.row.source.how.startsWith('claude')), []);
  assert.deepEqual(O.outsideList(null, o({ claudeFile: path.join(box.home, 'none.json'), opencodeDir: path.join(box.home, 'none') })), []);
  const f = path.join(box.home, 'grow.json');
  write(f, { mcpServers: { a: { command: 'x' } } });
  assert.deepEqual(O.outsideList(null, o({ claudeFile: f, opencodeDir: path.join(box.home, 'none') })).map((r) => r.row.name), ['a']);
  write(f, { mcpServers: { a: { command: 'x' }, bb: { command: 'y' } } });
  fs.utimesSync(f, new Date(), new Date(Date.now() + 5000));
  assert.deepEqual(O.outsideList(null, o({ claudeFile: f, opencodeDir: path.join(box.home, 'none') })).map((r) => r.row.name), ['a', 'bb']);
  const big = path.join(box.home, 'big.json');
  fs.writeFileSync(big, Buffer.alloc(20 * 1024 * 1024 + 1, 32));
  assert.equal(O.readJsonFile(big), null);
});

test('K6: Remove of an outside one is `claude mcp remove <name> --scope <its scope>`, nothing else touches its file', async () => {
  const calls = [];
  const run = async (bin, args, opts) => (calls.push([bin, args, opts.cwd]), { code: 0, stderr: '' });
  assert.deepEqual(await O.removeFromTool('tickets', 'claude-user', null, { run }), { ok: true, error: null });
  assert.deepEqual(await O.removeFromTool('tracker', 'claude-local', project, { run }), { ok: true, error: null });
  assert.deepEqual(calls.map((c) => [c[0], ...c[1]]), [['claude', 'mcp', 'remove', 'tickets', '--scope', 'user'], ['claude', 'mcp', 'remove', 'tracker', '--scope', 'local']]);
  assert.equal(calls[1][2], project, 'a project\'s own entry is removed in its folder');
  assert.equal((await O.removeFromTool('shared', 'project-file', project, { run })).ok, false, 'a project\'s file is never written');
  const failed = await O.removeFromTool('x', 'claude-user', null, { run: async () => ({ code: 1, stderr: 'No MCP server found with name: x\n' }) });
  assert.deepEqual(failed, { ok: false, error: 'No MCP server found with name: x' });
});
