// Must-fix 5 of the last check: Copy its config and Copy to another computer call GET /api/connectors/<name>/config.
// It answers the definition in Claude Code's own shape, without any value of a key, a key-shaped argument masked and
// an address's query cut; the text goes through the review card again (from: 'copy') and comes out as the same
// connector with its key to type.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { sandbox } from '../server/helpers.mjs';

const box = sandbox('connectors-config');
test.after(() => box.cleanup());
const { connectorsFeature } = await import('../../src/connectors/feature.mjs');
const { addDef } = await import('../../src/connectors/store.mjs');
const { writeSecrets } = await import('../../src/connectors/secrets.mjs');
const KEY = 'standin-' + 'config-key-3e4f';
const ARGKEY = 'ghp_' + 'abcdefghij0123456789ABCD';
const places = { claudeFile: path.join(box.home, 'claude.json'), claudeSettings: path.join(box.home, 'none.json'), opencodeDir: path.join(box.home, 'none') };
fs.writeFileSync(places.claudeFile, JSON.stringify({ mcpServers: { outside: { command: 'npx', args: ['-y', '@example/outside-mcp@1.0.0', '--token', ARGKEY], env: { OUT_KEY: KEY } } } }));
const ctx = { config: () => ({ server: { roots: [box.home] } }), readJson: async (req) => req.body || {}, caller: () => 'page' };
const f = connectorsFeature(ctx, { chat: { cards: () => [], held: () => null }, places });
test.after(() => f.close());
const call = (method, url, body) => {
  const u = new URL(url, 'http://x');
  const r = f.routes.find(([m, re]) => m === method && re.test(u.pathname));
  if (!r) throw new Error(`no route ${method} ${u.pathname}`);
  return r[2]({ headers: {}, body }, r[1].exec(u.pathname), u.searchParams);
};
addDef({ name: 'tickets', kind: 'address', url: 'https://mcp.example.com/mcp?team=acme', transport: 'http', secrets: [{ name: 'TICKETS_KEY', header: 'Authorization', prefix: 'Bearer ' }], scope: 'all' });
writeSecrets('tickets', { TICKETS_KEY: KEY });
addDef({ name: 'tickets-cli', kind: 'program', command: 'npx', args: ['-y', '@example/tickets-mcp@1.4.2', '--api-key', ARGKEY], secrets: [{ name: 'CLI_KEY', env: 'CLI_KEY' }], scope: 'all' });

test('config: Hoprig\'s own as Claude Code\'s shape, no value of a key, the argument masked, the query cut', async () => {
  const a = JSON.parse((await call('GET', '/api/connectors/tickets/config')).text);
  assert.deepEqual(a, { mcpServers: { tickets: { type: 'http', url: 'https://mcp.example.com/mcp', headers: { Authorization: '' } } } });
  const p = JSON.parse((await call('GET', '/api/connectors/tickets-cli/config')).text);
  assert.deepEqual(p, { mcpServers: { 'tickets-cli': { type: 'stdio', command: 'npx', args: ['-y', '@example/tickets-mcp@1.4.2', '--api-key', '•••'], env: { CLI_KEY: '' } } } });
  const o = (await call('GET', '/api/connectors/outside/config')).text;
  assert.ok(!o.includes(KEY) && !o.includes(ARGKEY), 'nor of one the tool holds');
  await assert.rejects(call('GET', '/api/connectors/nobody/config'), { status: 404 });
  await assert.rejects(call('GET', '/api/connectors/tickets/config', undefined).then(() => f.routes.find(([m, re]) => m === 'GET' && re.test('/api/connectors/tickets/config'))[2]({ headers: { authorization: 'Bearer tia_' + '0123456789abcdef' } }, ['', 'tickets'], new URLSearchParams())), { status: 403 });
});

test('config: the copied text through the review card again is the same connector, its key to type there', async () => {
  const { text } = await call('GET', '/api/connectors/tickets/config');
  const r = await call('POST', '/api/connectors/review', { from: 'copy', text });
  assert.equal(r.cards.length, 1);
  assert.deepEqual([r.cards[0].name, r.cards[0].kind, r.cards[0].runs.address], ['tickets', 'address', 'https://mcp.example.com/mcp']);
  assert.ok(r.cards[0].secrets.some((s) => !s.found), 'its key is not copied: typed there');
});

test('must-fix 7: a key-shaped argument is masked in the list and the sheet after the add, and the card says it is kept as typed', async () => {
  const row = (await call('GET', '/api/connectors')).connectors.find((c) => c.name === 'tickets-cli');
  assert.equal(row.runs.command, 'npx -y @example/tickets-mcp@1.4.2 --api-key •••');
  assert.ok(!JSON.stringify(await call('GET', '/api/connectors')).includes(ARGKEY), 'nowhere in the list');
  const r = await call('POST', '/api/connectors/review', { from: 'command', line: `npx -y @example/x-mcp@1.0.0 --token ${ARGKEY}` });
  assert.equal(r.cards[0].argKept, true, 'the card knows an argument looks like a key');
  const add = await import('../../web/connectoradd.js').catch(() => null);
  assert.ok(!add || add.ARG_WORDS === 'An argument is kept as you typed it, in Hoprig\'s list on this computer: a key belongs in a key field, not in the command.');
});
