// What the real look's pictures showed (lane ca, 4 Dec): an address on an IP was named "0", a program by the file of
// one of its arguments ("program-jsonl"), and a connector added under another name kept the suggested one as its title.
import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { sandbox } from '../server/helpers.mjs';

const box = sandbox('connectors-names');
test.after(() => box.cleanup());
const { nameOfAddress, nameOfProgram } = await import('../../src/connectors/review.mjs');
const { connectorsFeature } = await import('../../src/connectors/feature.mjs');

test('names: an address on an IP is not named by a number; a program by its own script, not an argument\'s file', () => {
  assert.equal(nameOfAddress('http://127.0.0.1:9573/mcp'), 'connector');
  assert.equal(nameOfAddress('http://[::1]:9573/mcp'), 'connector');
  assert.equal(nameOfAddress('https://mcp.example.com/mcp'), 'example');
  assert.equal(nameOfProgram('node', ['./tickets-server.mjs', '--note', '/tmp/x/program.jsonl']), 'tickets-server');
  assert.equal(nameOfProgram('npx', ['-y', '@example/tickets-mcp@1.4.2']), 'tickets', 'as paste.test.mjs pins it');
});

test('names: a connector added under the name he typed is shown by that name', async () => {
  const ctx = { config: () => ({ server: { roots: [box.home] } }), readJson: async (req) => req.body || {} };
  const f = connectorsFeature(ctx, { chat: { cards: () => [], held: () => null } });
  const call = (method, url, body) => {
    const r = f.routes.find(([m, re]) => m === method && re.test(url));
    return r[2]({ headers: {}, body }, r[1].exec(url), new URLSearchParams());
  };
  const r = await call('POST', '/api/connectors/review', { from: 'address', address: 'http://127.0.0.1:9573/mcp' });
  await call('POST', '/api/connectors/add', { review: r.review, card: r.cards[0].id, name: 'tickets', scope: 'all' });
  const row = (await call('GET', '/api/connectors')).connectors.find((c) => c.name === 'tickets');
  assert.equal(row.title, 'tickets');
  f.close();
  assert.ok(path.isAbsolute(box.home));
});
