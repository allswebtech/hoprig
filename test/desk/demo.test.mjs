// The demo of Desk's pages (src/demo/desk.mjs) answers every page the features add: each page's reading routes with 200,
// its module served, and a route that would reach the network refused in words the page knows. Made-up data only.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hoprig-desk-demo-test-'));
process.env.HOPRIG_CONFIG_DIR = path.join(tmp, 'config');
process.env.HOPRIG_STATE_DIR = path.join(tmp, 'state');

const { deskStandIn, seedDemo, seedMore, serveStandIn } = await import('../../src/demo/desk.mjs');
const { openStore } = await import('../../src/desk/store.mjs');
const { PAGES, ROUTES } = await import('../../src/desk/routes.list.mjs');

const store = openStore(':memory:');
const desk = deskStandIn({ store, people: [{ id: 'ravi', name: 'Ravi', linked: true }] });
seedDemo(store);
await seedMore(desk);
const server = await serveStandIn(desk);
test.after(async () => {
  await server.close();
  store.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('the signed-in person is told every page and channel', async () => {
  const r = await desk.handle('GET', '/api/me');
  assert.deepEqual(r.body.pages.map((p) => p.id), PAGES.map((p) => p.id));
  assert.ok(r.body.channels.some((c) => c.kind === 'email'));
  for (const p of PAGES) assert.equal((await fetch(`${server.url}/m/${p.module}.js`)).status, 200, p.module);
});

test('every reading route of the features answers', async () => {
  const chat = (await desk.handle('GET', '/api/inbox')).body.rows[0].chat;
  const plain = ROUTES.filter((r) => r.method === 'GET' && !r.path.includes(':') && r.path.startsWith('/api/') && r.answer !== 'bytes' && !r.query && r.path !== '/api/me');
  assert.ok(plain.length > 10);
  for (const r of plain) assert.equal((await desk.handle('GET', r.path)).status, 200, r.name);
  assert.equal((await desk.handle('GET', `/api/chats/${chat}`)).status, 200);
  for (const view of ['unread', 'starred', 'snoozed', 'done']) assert.equal((await desk.handle('GET', `/api/inbox?view=${view}`)).status, 200, view);
});

test('the acts of a page work on the demo\'s store; Tia answers fixed words; nothing connects', async () => {
  const rows = (await desk.handle('GET', '/api/inbox')).body.rows;
  const chat = rows.find((r) => r.kind === 'direct').chat;
  assert.equal((await desk.handle('POST', '/api/organise/mark', { chats: [chat], action: 'done' })).status, 200);
  assert.ok((await desk.handle('GET', '/api/inbox?view=done')).body.rows.some((r) => r.chat === chat));
  assert.equal((await desk.handle('POST', `/api/assist/chats/${chat}/card`, {})).status, 200);
  assert.equal((await desk.handle('POST', `/api/assist/chats/${chat}/write`, { how: 'reply' })).status, 200);
  const no = await desk.handle('POST', '/api/social/connect', { kind: 'bluesky', handle: 'x', token: 'y' });
  assert.deepEqual([no.status, no.body.error], [409, 'demo']);
});
