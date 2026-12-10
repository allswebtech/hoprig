// The forward's hold (DESIGN-doctor-update section 5): a request of another computer that reaches a gateway on this
// computer inside an update's short stop (refused connection, the update mark on with its port) waits for the update to
// end and goes on to the new version with its body as it came. Without a mark a refused connection fails at once, as
// before. Stand-ins: the gateway is a small server started late, the mark is written by the test.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import test from 'node:test';
import { sandbox } from '../server/helpers.mjs';
import { ownPort } from '../preview/ownports.mjs';

const box = sandbox('forward-hold');
const { forward, unreachable } = await import('../../src/gateway/forward.mjs');
// The update mark as gatewaypress.mjs writes it: <state>/addons/<id>.update.json { pid, at, port }.
const markOn = (id, port) => {
  const f = path.join(process.env.HOPRIG_STATE_DIR, 'addons', `${id}.update.json`);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, JSON.stringify({ pid: process.pid, at: Date.now(), port }));
  return () => fs.rmSync(f, { force: true });
};

const gwPort = await ownPort();
const front = http.createServer((req, res) => forward(req, res, { target: { protocol: 'http:', hostname: '127.0.0.1', port: gwPort, path: req.url }, failed: unreachable('the gateway') }));
const fPort = await new Promise((r) => front.listen(0, '127.0.0.1', () => r(front.address().port)));
let gw = null;
const startGw = () => new Promise((r) => {
  gw = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    // Text, never a page: what it says back of the request is only read by this test.
    req.on('end', () => res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' }).end(JSON.stringify({ got: body, path: req.url })));
  });
  gw.listen(gwPort, '127.0.0.1', r);
});
test.after(() => {
  front.close();
  gw?.close();
  box.cleanup();
});
const ask = (body) => fetch(`http://127.0.0.1:${fPort}/v1/messages`, { method: 'POST', headers: { 'content-type': 'application/json' }, body }).then(async (r) => ({ status: r.status, text: await r.text() }));

test('without an update mark a refused connection fails at once, as before', async () => {
  const t0 = Date.now();
  const r = await ask('{"a":1}');
  assert.equal(r.status, 502);
  assert.match(r.text, /the gateway is not running/);
  assert.ok(Date.now() - t0 < 2000);
});

test('inside an update\'s stop the request is held, and the new version answers it with the whole body', async () => {
  const markOff = markOn('gwx', gwPort);
  const body = JSON.stringify({ model: 'm', messages: [{ role: 'user', content: 'x'.repeat(200_000) }] });
  const p = ask(body);
  await new Promise((r) => setTimeout(r, 1200)); // the stop: nothing listens
  await startGw(); // the new version listens
  markOff(); // its proof passed: the mark goes
  const r = await p;
  assert.equal(r.status, 200, r.text.slice(0, 200));
  const j = JSON.parse(r.text);
  assert.equal(j.path, '/v1/messages');
  assert.equal(j.got, body, 'the body came through whole');
});

test('a 503 of the draining gateway while the update mark is on is held too; without the mark a 503 passes as it is', async () => {
  gw.close();
  await new Promise((r) => setTimeout(r, 100));
  let draining = true;
  const g2 = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      if (draining) return res.writeHead(503, { 'content-type': 'application/json' }), res.end('{"type":"error","error":{"type":"overloaded_error","message":"stopping"}}');
      res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' }).end(JSON.stringify({ got: body }));
    });
  });
  await new Promise((r) => g2.listen(gwPort, '127.0.0.1', r));
  try {
    assert.equal((await ask('{"b":1}')).status, 503, 'no mark: the gateway\'s own 503 goes back');
    const markOff = markOn('gwx', gwPort);
    const p = ask('{"b":2}');
    await new Promise((r) => setTimeout(r, 800));
    draining = false; // the new version answers
    markOff();
    const r = await p;
    assert.equal(r.status, 200, r.text);
    assert.equal(JSON.parse(r.text).got, '{"b":2}');
  } finally {
    g2.close();
  }
});
