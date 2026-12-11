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

// A gateway that answers each request as `how(body)` says, once `gate` (a promise the test hands in) is settled:
// 'ok' (200 with the body), '503' (draining), 'reset' (the connection cut before any answer, as a stopping gateway does).
async function gateway(how) {
  const seen = [];
  let gate = Promise.resolve();
  const g = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', async () => {
      seen.push(body);
      await gate;
      const h = how(body);
      if (h === 'reset') return req.socket.destroy();
      if (h === '503') return res.writeHead(503, { 'content-type': 'application/json' }), res.end('{"type":"error","error":{"type":"overloaded_error","message":"stopping"}}');
      res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' }).end(JSON.stringify({ got: body }));
    });
  });
  await new Promise((r) => g.listen(gwPort, '127.0.0.1', r));
  return { seen, close: () => new Promise((r) => g.close(r)), hold: (p) => (gate = p) };
}
const reached = async (g, n) => {
  for (let i = 0; i < 200 && g.seen.length < n; i++) await new Promise((r) => setTimeout(r, 10));
};

test('a 503 of the draining gateway while the update mark is on is held too; without the mark a 503 passes as it is', async () => {
  gw.close();
  await new Promise((r) => setTimeout(r, 100));
  let draining = true;
  const g2 = await gateway(() => (draining ? '503' : 'ok'));
  try {
    assert.equal((await ask('{"b":1}')).status, 503, 'no mark: the gateway\'s own 503 goes back');
    // Sent before the mark; the gateway answers 503 once the mark is on.
    let go;
    g2.hold(new Promise((r) => (go = r)));
    const p = ask('{"b":2}');
    await reached(g2, 2);
    const markOff = markOn('gwx', gwPort);
    go();
    await new Promise((r) => setTimeout(r, 800));
    draining = false; // the new version answers
    markOff();
    const r = await p;
    assert.equal(r.status, 200, r.text);
    assert.equal(JSON.parse(r.text).got, '{"b":2}');
  } finally {
    await g2.close();
  }
});

test('a request that comes while the mark is on is held before it reaches the gateway: the old one stopping never sees it', async () => {
  const g3 = await gateway(() => 'ok');
  try {
    const markOff = markOn('gwx', gwPort);
    const p = ask('{"c":1}');
    await new Promise((r) => setTimeout(r, 800));
    assert.deepEqual(g3.seen, [], 'nothing reached the gateway while the mark was on');
    markOff();
    const r = await p;
    assert.equal(r.status, 200, r.text);
    assert.equal(JSON.parse(r.text).got, '{"c":1}');
    assert.deepEqual(g3.seen, ['{"c":1}']);
  } finally {
    await g3.close();
  }
});

test('a request the stopping gateway cuts before any answer while the mark is on is held and sent again whole; without the mark it fails at once', async () => {
  let cutting = true;
  const g4 = await gateway(() => (cutting ? 'reset' : 'ok'));
  try {
    const t0 = Date.now();
    const plain = await ask('{"d":0}');
    assert.equal(plain.status, 502, 'no mark: the cut fails at once, as before');
    assert.ok(Date.now() - t0 < 2000);
    let go;
    g4.hold(new Promise((r) => (go = r)));
    const body = JSON.stringify({ d: 'x'.repeat(100_000) });
    const p = ask(body);
    await reached(g4, 2);
    const markOff = markOn('gwx', gwPort);
    go(); // the old version stops: it cuts the connection
    await new Promise((r) => setTimeout(r, 600));
    cutting = false;
    markOff();
    const r = await p;
    assert.equal(r.status, 200, r.text.slice(0, 200));
    assert.equal(JSON.parse(r.text).got, body, 'the body came through whole');
  } finally {
    await g4.close();
  }
});
