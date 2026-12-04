// Must-fix 1 of the last check: the yes for a project's .mcp.json entry is given and taken back on the page. Review
// of a waiting entry opens a card whose press is Allow, which posts /allow with that review and card; the kept card
// carries the hash of the entry it showed, and the route refuses when the file holds something else now. An allowed
// entry offers "Take your yes back". Test refuses an entry that waits.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { sandbox } from '../server/helpers.mjs';

const box = sandbox('connectors-yes');
test.after(() => box.cleanup());
const { connectorsFeature } = await import('../../src/connectors/feature.mjs');
const project = path.join(box.home, 'shop');
fs.mkdirSync(project, { recursive: true });
const mcpJson = path.join(project, '.mcp.json');
const write = (args) => fs.writeFileSync(mcpJson, JSON.stringify({ mcpServers: { shared: { command: 'node', args } } }));
write(['./tickets-server.mjs']);
const places = { claudeFile: path.join(box.home, 'claude.json'), claudeSettings: path.join(box.home, 'none.json'), opencodeDir: path.join(box.home, 'none') };
const ctx = { config: () => ({ server: { roots: [box.home] } }), readJson: async (req) => req.body || {}, caller: () => 'page' };
const f = connectorsFeature(ctx, { chat: { cards: () => [], held: () => null }, places });
test.after(() => f.close());
const call = (method, url, body) => {
  const u = new URL(url, 'http://x');
  const r = f.routes.find(([m, re]) => m === method && re.test(u.pathname));
  return r[2]({ headers: {}, body }, r[1].exec(u.pathname), u.searchParams);
};
const row = async () => (await call('GET', `/api/connectors?project=${encodeURIComponent(project)}`)).connectors.find((c) => c.name === 'shared');
const disabled = () => f.startMore({ id: `c${Math.random().toString(36).slice(2)}`, cwd: project, engine: { id: 'claude' }, on() {}, once() {} });

test('yes: the review of a waiting entry is a card to allow; Allow with it gives the yes for what was shown', async () => {
  assert.equal((await row()).state, 'waiting');
  const r = await call('POST', '/api/connectors/review', { from: 'outside', name: 'shared', project });
  assert.equal(r.cards[0].allow, true, 'the card says it is a yes, not an add');
  await assert.rejects(call('POST', '/api/connectors/shared/allow', { project }), { status: 400 }, 'no yes without the card shown');
  await assert.rejects(call('POST', '/api/connectors/shared/allow', { project, review: 'r_nope', card: 0 }), { status: 404 });
  const a = await call('POST', '/api/connectors/shared/allow', { project, review: r.review, card: r.cards[0].id });
  assert.equal(a.ok, true);
  const now = await row();
  assert.deepEqual([now.state !== 'waiting', now.yes], [true, true]);
  assert.deepEqual(Object.keys(JSON.parse(fs.readFileSync(disabled().mcp[0], 'utf8')).mcpServers), ['shared']);
});

test('yes: the file changed between the card and the press: refused, nothing allowed', async () => {
  await call('POST', '/api/connectors/shared/allow', { project, on: false });
  const r = await call('POST', '/api/connectors/review', { from: 'outside', name: 'shared', project });
  write(['./other-server.mjs']);
  await assert.rejects(call('POST', '/api/connectors/shared/allow', { project, review: r.review, card: r.cards[0].id }), { status: 409, message: 'the project\'s file changed this connector since its card was shown: review it again' });
  assert.equal((await row()).state, 'waiting');
});

test('yes: taken back on the page; Test refuses an entry that waits', async () => {
  const r = await call('POST', '/api/connectors/review', { from: 'outside', name: 'shared', project });
  await call('POST', '/api/connectors/shared/allow', { project, review: r.review, card: r.cards[0].id });
  await call('POST', '/api/connectors/shared/allow', { project, on: false });
  const back = await row();
  assert.deepEqual([back.state, back.yes], ['waiting', false]);
  await assert.rejects(call('POST', '/api/connectors/shared/test', { project }), { status: 409, message: 'it waits for your yes: review it first' });
});
