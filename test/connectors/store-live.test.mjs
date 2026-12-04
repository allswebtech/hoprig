// What the real look found (lane ca, 4 Dec): the chat feature names its chats by `chatId` (cards()), so a change must
// find them by it; Test of a connector of Hoprig's own list must reach its definition with its key; the last Test is
// the row's state and cost; an address added with its optional key left empty is not "Needs its key".
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { sandbox } from '../server/helpers.mjs';

const box = sandbox('connectors-store-live');
test.after(() => box.cleanup());
const { connectorsFeature } = await import('../../src/connectors/feature.mjs');
const { startAddress } = await import('../standin/connector-server.mjs');
const KEY = 'standin-' + 'live-key-5c6d';
const PROJ = path.join(box.home, 'shop');
fs.mkdirSync(PROJ, { recursive: true });

// The chat feature's own shapes: cards() as server.mjs gets them, held(id) the chat.
const c1 = { id: 'c-live', cwd: PROJ, engine: { id: 'claude' }, session: {}, turn: {}, restart: false, lines: [], stopped: 0, busy() { return !!this.turn; }, stop() { this.stopped++; }, push(e) { this.lines.push(e); }, changed() {}, on() {}, once() {} };
const chat = { cards: () => [{ name: `chat:${c1.id}`, kind: 'chat', chatId: c1.id, cwd: c1.cwd }], held: (id) => (id === c1.id ? c1 : null) };
const ctx = { config: () => ({ server: { roots: [box.home] } }), readJson: async (req) => req.body || {} };
const f = connectorsFeature(ctx, { chat });
test.after(() => f.close());
const call = async (method, url, body) => {
  const u = new URL(url, 'http://x');
  const r = f.routes.find(([m, re]) => m === method && re.test(u.pathname));
  return r[2]({ headers: {}, body }, r[1].exec(u.pathname), u.searchParams);
};
const rowOf = async (n) => (await call('GET', `/api/connectors?project=${encodeURIComponent(PROJ)}`)).connectors.find((c) => c.name === n);

test('live: an address added through its review with its key is tested for real, and the Test is its row', async (t) => {
  const a = await startAddress({ key: KEY });
  t.after(() => a.close());
  const r = await call('POST', '/api/connectors/review', { from: 'address', address: a.url, project: PROJ });
  const card = r.cards[0];
  await call('POST', '/api/connectors/add', { review: r.review, card: card.id, name: 'tickets', scope: { project: PROJ }, secrets: { [card.secrets[0].name]: KEY } });
  const tested = await call('POST', '/api/connectors/tickets/test', { project: PROJ });
  assert.equal(tested.state, 'works', JSON.stringify(tested));
  assert.equal(tested.tools, 2);
  assert.ok(a.notes.some((n) => n.right) && !a.notes.some((n) => n.key && !n.right), 'its key reached it');
  const row = await rowOf('tickets');
  assert.deepEqual([row.state, row.brings.tools], ['works', 2]);
  assert.ok(!JSON.stringify(row).includes(KEY));
});

test('live: a change finds a running chat by the chat feature\'s own card, and says its line at the reply\'s end', async () => {
  const r = await call('POST', '/api/connectors/tickets/switch', { project: PROJ, on: false });
  assert.deepEqual(r, { ok: true, when: 'reply-end' });
  assert.equal(c1.restart, true);
  assert.deepEqual(c1.lines.map((l) => l.text), ['Connectors changed: tickets added. It takes effect with the next reply.', 'Connectors changed: tickets turned off. It takes effect with the next reply.'], 'the add of the first test reached it too');
});

test('live: an address with its optional key left empty is not "Needs its key", and its run file has no header', async () => {
  const r = await call('POST', '/api/connectors/review', { from: 'address', address: 'https://open.example.com/mcp', project: PROJ });
  await call('POST', '/api/connectors/add', { review: r.review, card: r.cards[0].id, name: 'open-one', scope: 'all' });
  assert.notEqual((await rowOf('open-one')).state, 'key');
  const more = f.startMore({ id: 'c-other', cwd: PROJ, engine: { id: 'claude' }, on() {}, once() {} });
  assert.deepEqual(JSON.parse(fs.readFileSync(more.mcp[0], 'utf8')).mcpServers['open-one'], { type: 'http', url: 'https://open.example.com/mcp' });
});

test('live: a chat that waits for the owner\'s OK is not stopped by a change: it waits for its reply\'s end', async () => {
  c1.turn = null;
  c1.pending = new Map([['ask-1', {}]]);
  c1.restart = false;
  c1.stopped = 0;
  const r = await call('POST', '/api/connectors/tickets/switch', { project: PROJ, on: true });
  assert.deepEqual([r.when, c1.stopped, c1.restart], ['reply-end', 0, true]);
});
