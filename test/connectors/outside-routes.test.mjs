// K6 and K7 of Connectors through the feature's routes: the list with every origin merged (Hoprig's own list
// through the kit, what the tools hold, Hoprig's own tool servers), the state from a running chat in that folder,
// the cost and the count of what needs the owner; Test of an outside one kept for the next list; the New mark ended
// by the page; Tia refused, by her token and by her door. Every example is made up.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { sandbox } from '../server/helpers.mjs';

const box = sandbox('connectors-routes');
test.after(() => box.cleanup());
const { connectorsFeature } = await import('../../src/connectors/feature.mjs');
const STANDIN = fileURLToPath(new URL('../standin/connector-server.mjs', import.meta.url));

const project = path.join(box.home, 'acme');
fs.mkdirSync(project, { recursive: true });
const claudeFile = path.join(box.home, 'claude.json');
fs.writeFileSync(claudeFile, JSON.stringify({ mcpServers: { tickets: { command: process.execPath, args: [STANDIN, '--stdio'] } } }));
fs.writeFileSync(path.join(project, '.mcp.json'), JSON.stringify({ mcpServers: { shared: { command: 'npx', args: ['-y', '@example/shared-mcp@1.0.0'] } } }));
const places = { claudeFile, claudeSettings: path.join(box.home, 'none.json'), opencodeDir: path.join(box.home, 'none') };

let caller = 'page';
let running = [];
const ctx = { config: () => ({ server: { roots: [box.home] } }), readJson: async (req) => req.body || {}, caller: () => caller };
const chat = { connectorsOf: () => running };
const f = connectorsFeature(ctx, { chat, places });
const call = async (method, url, body, headers = {}) => {
  const u = new URL(url, 'http://x');
  const r = f.routes.find(([m, re]) => m === method && re.test(u.pathname));
  assert.ok(r, `${method} ${u.pathname}`);
  return r[2]({ headers, body }, r[1].exec(u.pathname), u.searchParams);
};
const list = (p = project) => call('GET', `/api/connectors?project=${encodeURIComponent(p)}`);
const by = (a) => Object.fromEntries(a.connectors.map((c) => [c.name, c]));

test('K6: the list merges what Claude Code holds, the project\'s file and Hoprig\'s own tool servers; New and waiting need him', async () => {
  const a = await list();
  assert.deepEqual(Object.keys(a).sort(), ['connectors', 'cost', 'needs', 'project']);
  const r = by(a);
  assert.deepEqual(Object.keys(r).sort(), ['hoprig-parts', 'hoprig-setup', 'shared', 'tickets']);
  assert.deepEqual([r.tickets.state, r.tickets.held, r.shared.state, r.shared.held, r['hoprig-setup'].held], ['fresh', 'tool', 'waiting', 'project', 'own']);
  assert.equal(a.needs, 2, 'the New one and the one waiting for a yes');
  assert.deepEqual([a.cost.count, a.cost.tools], [1, null], 'one is on and not tested yet; Hoprig\'s own and the waiting one are not counted');
});

test('K7: Test of an outside one: Works with its tools; the next list says so and counts its cost', async () => {
  const t = await call('POST', '/api/connectors/tickets/test', { project });
  assert.deepEqual([t.state, t.tools, t.names.map((x) => x.name)], ['works', 2, ['list_tickets', 'read_ticket']]);
  const a = await list();
  assert.deepEqual([by(a).tickets.brings.tools, by(a).tickets.brings.how], [2, 'estimated']);
  assert.deepEqual([a.cost.tools, a.cost.tokens], [2, t.tokens]);
  await assert.rejects(call('POST', '/api/connectors/nobody/test', { project }), { status: 404 });
});

test('K6: the page was opened: New ends; a running chat in the folder gives the state and the measured cost', async () => {
  await call('POST', '/api/connectors/seen', { project });
  assert.equal(by(await list()).tickets.fresh, false);
  running = [{ cwd: project, connectors: [{ name: 'tickets', status: 'failed' }, { name: 'hoprig-setup', status: 'connected' }], usage: { contextCategories: [{ name: 'MCP tools', tokens: 151 }] }, at: 7 }];
  const a = await list();
  assert.equal(by(a).tickets.state, 'failed', 'the running chat is newer than the last Test');
  assert.equal(by(a)['hoprig-setup'].state, 'works');
  assert.deepEqual(a.cost.measured, { tokens: 151, at: 7 });
  running = [];
});

test('K6: Hoprig\'s own list joins through the kit and wins its name', async () => {
  const mine = { name: 'tickets', title: 'tickets', kind: 'program', runs: { command: 'npx -y @example/tickets-mcp@1.4.2' }, held: 'hoprig', state: 'works', brings: { tools: 2, tokens: 80, how: 'estimated', at: 1, names: [] } };
  const g = connectorsFeature(ctx, { chat, places, ownRows: () => [mine] });
  const r = g.routes.find(([m, re]) => m === 'GET' && re.test('/api/connectors'));
  const a = await r[2]({ headers: {} }, null, new URLSearchParams({ project }));
  assert.deepEqual(a.connectors.filter((c) => c.name === 'tickets').map((c) => c.held), ['hoprig', 'tool'], 'both are listed: the sheet says Hoprig\'s runs in its chats');
});

test('K6: Tia is refused: her token, and her door inside the server', async () => {
  const tia = { authorization: 'Bearer tia_' + '0123456789abcdef' };
  await assert.rejects(call('POST', '/api/connectors/tickets/test', { project }, tia), { status: 403 });
  caller = 'self';
  await assert.rejects(call('POST', '/api/connectors/seen', { project }), { status: 403 });
  await assert.rejects(call('POST', '/api/connectors/tickets/test', { project }), { status: 403 });
  caller = 'page';
  await assert.rejects(call('POST', '/api/connectors/tickets/test', { project: '/elsewhere' }), { status: 403 }, 'a folder outside the dashboard\'s');
});

test('A project folder written with .. that leads out of the dashboard\'s folders is refused; one that stays inside is not', async () => {
  const out = `${box.home}${path.sep}..${path.sep}elsewhere`;
  await assert.rejects(call('POST', '/api/connectors/seen', { project: out }), { status: 403 });
  await assert.rejects(list(out), { status: 403 });
  assert.deepEqual(await call('POST', '/api/connectors/seen', { project: `${project}${path.sep}..${path.sep}acme` }), { ok: true });
});

test('A link inside the dashboard\'s folders that points out of them is refused; a folder not made yet inside them is not', { skip: process.platform === 'win32' ? 'a link needs rights of its own on Windows' : false }, async () => {
  const elsewhere = path.join(path.dirname(box.home), 'elsewhere');
  fs.mkdirSync(elsewhere, { recursive: true });
  const link = path.join(box.home, 'shortcut');
  fs.symlinkSync(elsewhere, link, 'dir');
  try {
    await assert.rejects(call('POST', '/api/connectors/seen', { project: link }), { status: 403 });
    await assert.rejects(list(link), { status: 403 });
    await assert.rejects(call('POST', '/api/connectors/seen', { project: path.join(link, 'not-made-yet') }), { status: 403 }, 'a new folder behind the link is outside too');
    assert.deepEqual(await call('POST', '/api/connectors/seen', { project: path.join(box.home, 'new-shop', 'app') }), { ok: true }, 'a folder that does not exist yet, inside');
  } finally {
    fs.rmSync(link, { force: true });
  }
});
