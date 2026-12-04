// K0 of Connectors: the seams the three builders build on. A chat whose folder has no connector of Hoprig's list
// starts with the arguments of today, byte for byte (joinMore of nothing is null); the list route answers the
// fixture's keys, for the owner only; the page is in More between Skills and the AI brain.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { sandbox } from '../server/helpers.mjs';

const box = sandbox('connectors-seam');
test.after(() => box.cleanup());
const { chatArgs } = await import('../../src/chat/engines/claude-lines.mjs');
const { startArgs } = await import('../../src/models/lead.mjs');
const { joinMore } = await import('../../src/connectors/more.mjs');
const { connectorsFeature } = await import('../../src/connectors/feature.mjs');
const { cleanConnector, NAME_RE, STATE } = await import('../../src/connectors/model.mjs');
const LIST = JSON.parse(fs.readFileSync(new URL('./fixtures/list.json', import.meta.url), 'utf8'));

const TODAY = ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--include-partial-messages', '--replay-user-messages', '--permission-prompt-tool', 'stdio', '--allow-dangerously-skip-permissions', '--session-id', 'S1'];

test('K0: no connector, no set-up tool: the start has the arguments of today, byte for byte', () => {
  assert.equal(joinMore([null, null]), null);
  assert.equal(joinMore([]), null);
  assert.deepEqual(chatArgs({ sessionId: 'S1', lead: startArgs(null, joinMore([null, null])) }), TODAY);
});

test('K0: joinMore keeps the order of the parts: the set-up tool first, then the connectors', () => {
  const setup = { words: ['w'], mcp: ['/s/setup.json'], allowed: ['mcp__setup__x'] };
  const conn = { words: [], mcp: ['/s/connectors.json'], allowed: [] };
  assert.deepEqual(joinMore([setup, conn]), { words: ['w'], mcp: ['/s/setup.json', '/s/connectors.json'], allowed: ['mcp__setup__x'] });
  assert.deepEqual(joinMore([null, conn]), { words: [], mcp: ['/s/connectors.json'], allowed: [] });
  assert.deepEqual(startArgs(null, joinMore([setup, conn])), ['--append-system-prompt', 'w', '--mcp-config', '/s/setup.json', '--mcp-config', '/s/connectors.json', '--allowedTools', 'mcp__setup__x']);
});

const ctx = { config: () => ({ server: { roots: [box.home] } }), readJson: async () => ({}) };
const route = (f, method, url) => {
  const u = new URL(url, 'http://x');
  const r = f.routes.find(([m, re]) => m === method && re.test(u.pathname));
  return (req = { headers: {} }) => r[2](req, r[1].exec(u.pathname), u.searchParams);
};

test('K0: the list route answers the fixture\'s keys, with only Hoprig\'s own in them yet', async () => {
  const f = connectorsFeature(ctx);
  const a = await route(f, 'GET', '/api/connectors')();
  assert.deepEqual(Object.keys(a).sort(), Object.keys(LIST).sort());
  // FOLLOWS ON PURPOSE (K6, K7): Hoprig's own tool servers are always listed, in their folded group (D11); nothing else.
  assert.deepEqual({ ...a, connectors: a.connectors.filter((c) => c.held !== 'own') }, { project: null, connectors: [], cost: null, needs: 0 });
  assert.deepEqual(a.connectors.map((c) => c.name), ['hoprig-setup', 'hoprig-parts']);
  const inside = path.join(box.home, 'acme');
  assert.equal((await route(f, 'GET', `/api/connectors?project=${encodeURIComponent(inside)}`)()).project, inside);
  await assert.rejects(route(f, 'GET', '/api/connectors?project=relative')(), { status: 400 });
  await assert.rejects(route(f, 'GET', `/api/connectors?project=${encodeURIComponent(box.root)}`)(), { status: 403 });
  await assert.rejects(route(f, 'GET', '/api/connectors')({ headers: { authorization: 'Bearer tia_' + '0123456789abcdef' } }), { status: 403 }, 'Tia\'s token is refused');
  assert.equal(f.startMore({ id: 'c1' }), null, 'no connector yet: nothing added to a start');
});

test('K0: the fixture holds every state, origin and kind, and each row is already clean', () => {
  const rows = LIST.connectors;
  assert.deepEqual(new Set(rows.map((c) => c.state)), new Set(Object.keys(STATE)));
  assert.deepEqual(new Set(rows.map((c) => c.kind)), new Set(['program', 'address']));
  assert.deepEqual(new Set(rows.map((c) => c.held)), new Set(['hoprig', 'tool', 'project', 'own']));
  for (const c of rows) assert.deepEqual(cleanConnector(c), c, c.name);
  assert.equal(cleanConnector({ name: 'x'.repeat(81) }), null);
  assert.equal(cleanConnector({ name: 'x', for: 'a\u0007b' + 'c'.repeat(400) }).for.length, 300);
  for (const n of ['tickets', 'a', 'acme-panel', 'x1']) assert.match(n, NAME_RE);
  for (const n of ['Tickets', '-a', 'a-', 'a_b', 'a'.repeat(33), '']) assert.doesNotMatch(n, NAME_RE);
});

test('K0: the stand-in connector answers as a connector, by program and by address with a key', async () => {
  const { answer, startAddress } = await import('../standin/connector-server.mjs');
  assert.deepEqual(answer({ id: 1, method: 'tools/list' }).result.tools.map((t) => t.name), ['list_tickets', 'read_ticket']);
  const key = 'standin-' + 'key-1';
  const a = await startAddress({ key });
  try {
    const post = (auth) => fetch(a.url, { method: 'POST', headers: { 'content-type': 'application/json', ...(auth ? { authorization: auth } : {}) }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) });
    assert.equal((await post(null)).status, 401);
    assert.equal((await post(`Bearer ${key}`)).status, 200);
    assert.deepEqual(a.notes.map((n) => [n.method, n.key, n.right]), [['tools/list', false, false], ['tools/list', true, true]]);
    assert.ok(!JSON.stringify(a.notes).includes(key), 'a note never holds the key');
  } finally {
    await a.close();
  }
});
