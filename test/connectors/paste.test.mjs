// K8 of Connectors: "Paste a config". The five shapes (Claude Code, Claude Desktop and Cursor's mcpServers, VS Code's
// servers, OpenCode's mcp, one server's object, a bare "name": { … } piece), JSON with comments, several servers one
// card each; a value found in env or headers goes into the key field of the page's card and nowhere else; a
// placeholder is no value. The page's card says a key was found; the value stays with the kept card for Add. Every example is made up.
import assert from 'node:assert/strict';
import test from 'node:test';

const { readPaste } = await import('../../src/connectors/paste.mjs');
const { cardOf, nameOfAddress, nameOfProgram } = await import('../../src/connectors/review.mjs');
const KEY = 'tk_' + 'Pq7Lw2Rx9Vn4Kp1Mb6Hj3';

test('K8: the five shapes are read, several servers one each', () => {
  const claude = readPaste(JSON.stringify({ mcpServers: { tickets: { command: 'npx', args: ['-y', '@example/tickets-mcp@1.4.2'], env: { TICKETS_KEY: KEY } }, web: { type: 'http', url: 'https://mcp.example.com/mcp' } } }));
  assert.deepEqual(claude.list.map((x) => [x.name, x.raw.kind]), [['tickets', 'program'], ['web', 'address']]);
  const vscode = readPaste('{ "servers": { "tickets": { "type": "http", "url": "https://mcp.example.com/mcp", "headers": { "Authorization": "Bearer ${input:key}" } } } }');
  assert.deepEqual(vscode.list.map((x) => [x.name, x.raw.url]), [['tickets', 'https://mcp.example.com/mcp']]);
  const oc = readPaste('{ // OpenCode\n "mcp": { "tickets": { "type": "local", "command": ["npx", "-y", "@example/tickets-mcp@1.4.2"], "environment": { "TICKETS_KEY": "x" } }, }, }');
  assert.deepEqual(oc.list.map((x) => [x.name, x.raw.command, x.raw.args]), [['tickets', 'npx', ['-y', '@example/tickets-mcp@1.4.2']]]);
  const one = readPaste('{ "command": "node", "args": ["server.js"] }');
  assert.deepEqual(one.list.map((x) => [x.name, x.raw.command]), [[null, 'node']]);
  const piece = readPaste('"tickets": { "url": "https://mcp.example.com/mcp" },');
  assert.deepEqual(piece.list.map((x) => x.name), ['tickets']);
  const windsurf = readPaste('{ "mcpServers": { "w": { "serverUrl": "https://mcp.example.com/w" } } }');
  assert.equal(windsurf.list[0].raw.url, 'https://mcp.example.com/w');
});

test('K8: what cannot be read is one sentence', () => {
  assert.match(readPaste('').error, /^Paste the part/);
  assert.match(readPaste('not json at all').error, /not a config Hoprig can read/);
  assert.match(readPaste('{ "mcpServers": { "x": { "nothing": 1 } } }').error, /No connector was found/);
  assert.match(readPaste('x'.repeat(100 * 1024 + 1)).error, /more than 100 KB/);
});

test('K8: a key found stays with the kept card for Add, the page\'s card only says it was found; a placeholder is none', () => {
  const p = readPaste(JSON.stringify({ mcpServers: { tickets: { command: 'npx', args: ['-y', '@example/tickets-mcp@1.4.2', '--token', KEY], env: { TICKETS_KEY: KEY, REGION: '${REGION}' } } } }));
  const { card, kept } = cardOf(p.list[0].raw, { how: 'pasted', name: 'tickets' });
  assert.deepEqual(card.secrets.map((s) => [s.name, s.label, s.found]), [['tickets_key', 'TICKETS_KEY', true], ['region', 'REGION', false]]);
  assert.ok(!JSON.stringify(card).includes(KEY), 'no key in the page\'s card');
  assert.deepEqual(kept.found, { tickets_key: KEY }, 'kept for Add, with the review, 30 minutes');
  assert.deepEqual(kept.secrets.map((x) => x.env), ['TICKETS_KEY', 'REGION']);
  assert.ok(!JSON.stringify(kept.secrets).includes(KEY));
  assert.equal(card.runs.command, 'npx -y @example/tickets-mcp@1.4.2 --token •••', 'what the page shows masks a key in the command');
  const h = cardOf(readPaste(JSON.stringify({ url: 'https://mcp.example.com/mcp?token=abc', headers: { Authorization: `Bearer ${KEY}` } })).list[0].raw, { how: 'pasted' });
  assert.deepEqual(h.card.secrets.map((s) => [s.label, s.found]), [['Authorization', true]]);
  assert.deepEqual(h.kept.found, { authorization: KEY });
  assert.deepEqual(h.kept.secrets, [{ name: 'authorization', label: 'Authorization', where: null, header: 'Authorization', prefix: 'Bearer ' }]);
  assert.equal(h.card.runs.address, 'https://mcp.example.com/mcp?…');
});

test('K8: the name a card proposes, from the package or the address', () => {
  assert.equal(nameOfProgram('npx', ['-y', '@example/tickets-mcp@1.4.2']), 'tickets');
  assert.equal(nameOfProgram('uvx', ['mcp-server-tickets==0.3.1']), 'tickets');
  assert.equal(nameOfProgram('node', ['/opt/acme/panel-server.mjs']), 'panel-server');
  assert.equal(nameOfAddress('https://mcp.example.com/mcp'), 'example');
  assert.equal(nameOfAddress('https://api.example.com/tickets/mcp'), 'example');
  assert.equal(nameOfAddress('https://example.com/v1/tracker'), 'tracker');
});
