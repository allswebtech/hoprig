// K7 of Connectors: the cost. The estimate from a tool list (characters ÷ 4), the sum of a project's connectors
// that are on, the measured "MCP tools" of a chat's context report, the page's line in its words (Claude Code loads
// connector tools when a task needs them: measured with the real Claude Code, so the second sentence), and
// Hoprig's own tool servers with a cost taken from the definitions Hoprig really sends.
import assert from 'node:assert/strict';
import test from 'node:test';

const K = await import('../../src/connectors/cost.mjs');
const { ownList } = await import('../../src/connectors/own.mjs');
const { TOOLS } = await import('../standin/connector-server.mjs');
const { SETUP_CATALOG } = await import('../../src/chat/setupmcp.mjs');

const row = (name, tools, tokens, extra = {}) => ({ name, held: 'hoprig', offHere: false, state: 'works', brings: { tools, tokens, how: tools === null ? null : 'estimated', at: 10 }, ...extra });

test('K7: the estimate is the characters of the definitions divided by 4', () => {
  const chars = TOOLS.reduce((n, t) => n + JSON.stringify({ name: t.name, description: t.description, inputSchema: t.inputSchema }).length, 0);
  assert.equal(K.estimateTokens(TOOLS), Math.round(chars / 4));
  assert.equal(K.estimateTokens([]), 0);
  assert.equal(K.estimateTokens(null), 0);
});

test('K7: a project\'s sum counts only what is on; the line in the page\'s words', () => {
  const rows = [row('tickets', 12, 2300), row('docs', 19, 2900), row('quiet', 5, 700, { offHere: true, state: 'off' }), row('shared', 3, 400, { state: 'waiting' }), row('hoprig-setup', 1, 300, { held: 'own' })];
  const c = K.costOf(rows);
  assert.deepEqual([c.count, c.tools, c.tokens, c.how, c.unknown], [2, 31, 5200, 'estimated', 0]);
  assert.equal(K.costLine('acme', c), 'In acme: 2 connectors, 31 tools, about 5,200 tokens when their tools are used; Claude Code loads them when a task needs them.');
  assert.equal(K.costLine('acme', c, { loadedWhenNeeded: false }), 'In acme: 2 connectors, 31 tools, about 5,200 tokens in every request.');
  const m = K.costOf(rows, K.measuredOf({ contextCategories: [{ name: 'System tools', tokens: 9000 }, { name: 'MCP tools', tokens: 5180 }] }, 20));
  assert.match(K.costLine('acme', m), / Measured in your last chat here: 5,180\.$/);
  const some = K.costOf([row('tickets', 12, 2300), row('new', null, null, { state: 'untested' })]);
  assert.match(K.costLine('acme', some), /about 2,300 tokens .* 1 of them is not tested yet\.$/);
  assert.equal(K.costLine('acme', K.costOf([row('new', null, null, { state: 'untested' })])), 'In acme: 1 connector. Test them to see what they cost.');
  assert.equal(K.costOf([]), null, 'no connector: no line');
  assert.equal(K.costLine('acme', null), null);
  assert.equal(K.measuredOf({}), null);
});

test('K7: Hoprig\'s own tool servers: what each does and a cost from the definitions it really sends, no Remove', () => {
  const own = ownList(new Map([['hoprig-setup', 'connected']]));
  assert.deepEqual(own.map((c) => c.name), ['hoprig-setup', 'hoprig-parts']);
  const setup = own[0];
  assert.deepEqual([setup.held, setup.state, setup.can.remove, setup.can.switch], ['own', 'works', false, false]);
  assert.equal(setup.brings.tokens, K.estimateTokens(JSON.parse(SETUP_CATALOG.toolsJson)));
  assert.equal(own[1].brings.tools, 2);
  assert.equal(own[1].state, 'untested');
});
