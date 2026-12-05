// The sessions list while a terminal writes: its card's `activity` is sent to the 10 s (src/server/deck.mjs), so two
// polls a few seconds apart give the same body and the second is a 304. The pages read `activity` only as "just now" /
// minutes ago, for their order and for 6-hour folds, so 10 s is finer than any of them shows.
import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import { sandbox } from './helpers.mjs';

const box = sandbox('activity-coarse');
const { saveConfig } = await import('../../src/config.mjs');
const { hashPassword } = await import('../../src/server/auth.mjs');
const { createServer } = await import('../../src/server/server.mjs');

// A terminal that writes all the time: the backend reports its last output as now, at every look (backends/pty.mjs).
const backend = { kind: 'pty', capabilities: {}, list: async () => [{ id: 'pty-00000000000a', session: 'build-log', cwd: box.root, pid: 1, created: 1, activity: Date.now() }], capture: async () => '' };
saveConfig({ server: { roots: [box.root], passwordHash: await hashPassword('right-password') } });
const app = createServer({ backend, watch: false });
const { port } = await app.listen(0, '127.0.0.1');
const base = `http://127.0.0.1:${port}`;
test.after(async () => {
  await app.close();
  box.cleanup();
});
const login = await fetch(`${base}/api/login`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base }, body: JSON.stringify({ password: 'right-password' }) });
const cookie = login.headers.get('set-cookie').split(';')[0];
function get(p, headers = {}) {
  return new Promise((resolve, reject) => {
    const r = http.request({ host: '127.0.0.1', port, path: p, headers: { Cookie: cookie, ...headers }, agent: false }, (res) => {
      const chunks = [];
      res.on('data', (d) => chunks.push(d));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString('utf8') }));
    });
    r.on('error', reject);
    r.end();
  });
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

test('two polls 3 s apart while a terminal writes give the same body, and the second is 304', async () => {
  // Both polls inside one 10 s step of the clock (a poll that crosses a step gets the new time, as it should).
  while (Date.now() % 10_000 > 1500 || Date.now() % 10_000 < 300) await sleep(50);
  const first = await get('/api/machines/sessions');
  assert.equal(first.status, 200);
  const card = JSON.parse(first.body).machines[0].sessions.find((s) => s.name === 'build-log');
  assert.ok(card, first.body);
  assert.equal(card.activity % 10_000, 0, 'sent to the 10 s');
  assert.ok(card.activity <= Date.now() && Date.now() - card.activity < 10_000, 'never later than the real time, never 10 s behind it');
  await sleep(3000);
  const again = await get('/api/machines/sessions', { 'If-None-Match': first.headers.etag });
  assert.equal(again.status, 304, 'the terminal wrote meanwhile, and the list is the same');
  assert.equal(again.body, '');
});
