// A page that asks another computer "has it changed?" through the hub: the hub passes the page's If-None-Match on to
// that computer and its ETag and 304 back, so an unchanged answer costs no body on either leg. The other computer is a
// stand-in that answers as every dashboard's JSON answer goes (src/server/compress.mjs sendJson).
import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import { sandbox } from '../server/helpers.mjs';
import { asBrowser, miniDashboard } from './harness.mjs';

const box = sandbox('machines-relay-etag');
const { createMachines } = await import('../../src/machines/index.mjs');
const { putMachine } = await import('../../src/machines/store.mjs');
const { sendJson } = await import('../../src/server/compress.mjs');

// The linked computer: what each request carried, and an answer that changes only when `body` does.
const seen = [];
let body = { queues: { alpha: { paused: false, count: 3 } } };
const remote = http.createServer((req, res) => {
  seen.push({ path: req.url, headers: req.headers });
  sendJson(req, res, 200, JSON.stringify(body));
});
await new Promise((r) => remote.listen(0, '127.0.0.1', r));
const hub = await miniDashboard({ createMachines, opts: { claudeVersion: async () => null, relayIdleMs: 2000, hub: { probeTimeoutMs: 600, hubName: 'test-hub' } } }).listen();
const browser = asBrowser(hub.base);
putMachine({ name: 'box', label: 'Box', via: 'url', url: `http://127.0.0.1:${remote.address().port}`, token: 'hop_' + 'made-up-token' });

test.after(async () => {
  await hub.close();
  remote.close();
  box.cleanup();
});

test('the second identical GET through the hub names the first answer and is answered 304, with no body', async () => {
  const first = await browser('/m/box/api/automation');
  assert.equal(first.status, 200, first.text);
  const tag = first.headers.get('etag');
  assert.match(String(tag), /^"[A-Za-z0-9_-]{22}"$/, 'the ETag of the other computer comes back');
  assert.equal(first.json.queues.alpha.count, 3);

  const second = await browser('/m/box/api/automation', { headers: { 'If-None-Match': tag } });
  assert.equal(seen.at(-1).headers['if-none-match'], tag, 'the hub passes the page\'s If-None-Match on');
  assert.equal(second.status, 304);
  assert.equal(second.text, '', 'no body');
  assert.equal(second.headers.get('etag'), tag);

  body = { queues: { alpha: { paused: false, count: 2 } } };
  const changed = await browser('/m/box/api/automation', { headers: { 'If-None-Match': tag } });
  assert.equal(changed.status, 200, 'a changed answer: the new body');
  assert.equal(changed.json.queues.alpha.count, 2);
  assert.notEqual(changed.headers.get('etag'), tag);
  for (const k of ['cookie', 'origin']) assert.equal(seen.at(-1).headers[k], undefined, `${k} stays on the hub`);
});
