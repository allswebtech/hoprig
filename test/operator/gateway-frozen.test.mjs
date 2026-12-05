// A gateway whose process hangs (frozen, or stuck in a loop) still holds its port: the system accepts the connection
// for it, so a knock opens, but no request is ever answered. That is a gateway that does not answer, as the gateway
// rule says ("When a gateway that open sessions go through does not answer, restart it"), and its item offers the restart.
import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import { sandbox } from '../server/helpers.mjs';

const box = sandbox('gateway-frozen');
test.after(() => box.cleanup());
const { defaultSources } = await import('../../src/operator/sources.mjs');
const { buildBoard } = await import('../../src/operator/board.mjs');
const { attention } = await import('../../src/operator/attention.mjs');
const { ruleFor } = await import('../../src/operator/rules.mjs');

const cards = [{ name: 'shop', kind: 'claude', tool: 'claude', cwd: box.home, profile: { name: 'plan-g', label: 'plan-g' }, status: 'working', statusAt: Date.now() }];
const ctx = { state: async () => ({ sessions: cards, profiles: [] }), config: () => ({ projectsDir: box.workspace, server: {} }) };

async function gatewayItems(port) {
  const gate = { id: 'gate', status: async () => ({ installed: true, running: true, url: `http://127.0.0.1:${port}` }) };
  const src = defaultSources(ctx, { port: () => null, gateways: () => [gate], usersOf: () => ['plan-g'] });
  await src.tick();
  return attention(await buildBoard(src.sources, { timeoutMs: 20_000 })).items.filter((i) => i.subject === 'gateway gate');
}

test('a gateway that holds its port but answers no request is one that does not answer: the restart rule acts on it', async () => {
  const held = [];
  const srv = http.createServer((req) => held.push(req)); // never answered, as a frozen process
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const { port } = srv.address();
  try {
    const [it] = await gatewayItems(port);
    assert.equal(it?.class, 'stopped', 'a gateway that answers nothing is an item');
    assert.equal(it.facts[0], `the gateway runs but does not answer on port ${port}`);
    assert.equal(it.facts[1], '1 open session goes through it and cannot work');
    assert.equal(it.recommended, 'restart-gateway');
    assert.equal(ruleFor(it)?.id, 'gateway', 'the gateway rule takes it');
  } finally {
    srv.closeAllConnections();
    srv.close();
  }
});

test('a gateway that answers, also with 404 at its health address, is no item', async () => {
  const srv = http.createServer((req, res) => res.writeHead(404).end());
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  try {
    assert.deepEqual(await gatewayItems(srv.address().port), []);
  } finally {
    srv.closeAllConnections();
    srv.close();
  }
});
