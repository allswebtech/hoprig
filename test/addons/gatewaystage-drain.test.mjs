// Before the staged update stops the gateway, the requests of other computers that this process passes on to it (the
// forward, src/gateway/forward.mjs) end first, DRAIN_MS at most (gw120 row H3, 11 Dec 2026: a stream that ran on the
// old version was cut at its stop; the old version says no number of its own). From the mark on the forward holds new
// requests, so the wait ends; they are answered by the new version. The add-on's parts are stand-ins; the gateway is
// a small server whose stop cuts every open connection, as a stopping gateway does; the forward is the real one.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import test from 'node:test';
import { sandbox } from '../server/helpers.mjs';
import { ownPort } from '../preview/ownports.mjs';

const box = sandbox('gatewaystage-drain');
const { toolsDir } = await import('../../src/paths.mjs');
const { stagedUpdate } = await import('../../src/addons/gatewaystage.mjs');
const { readPointer, writePointer } = await import('../../src/addons/owncopy.mjs');
const { forward, unreachable } = await import('../../src/gateway/forward.mjs');
const { inFlight } = await import('../../src/addons/gatewaypress.mjs');

const gwPort = await ownPort();
let gw = null;
let version = 'old';
const sockets = new Set();
const up = () => new Promise((r) => {
  gw = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    if (url.pathname === '/api/health/ready') return res.writeHead(200, { 'content-type': 'application/json' }).end('{"ready":true}');
    if (url.pathname === '/stream') {
      const n = Number(url.searchParams.get('n'));
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      let i = 0;
      const t = setInterval(() => {
        res.write(`data: ${version} ${++i}\n\n`);
        if (i === n) {
          clearInterval(t);
          res.end();
        }
      }, 100);
      return res.on('close', () => clearInterval(t));
    }
    req.resume();
    req.on('end', () => res.writeHead(200, { 'content-type': 'text/plain' }).end(version));
  });
  gw.on('connection', (s) => {
    sockets.add(s);
    s.on('close', () => sockets.delete(s));
  });
  gw.listen(gwPort, '127.0.0.1', r);
});
// The stop of a gateway: it stops listening and every open connection is cut.
const down = () => new Promise((r) => {
  gw.close(r);
  for (const s of sockets) s.destroy();
});
const front = http.createServer((req, res) => forward(req, res, { target: { protocol: 'http:', hostname: '127.0.0.1', port: gwPort, path: req.url }, failed: unreachable('the gateway') }));
const fPort = await new Promise((r) => front.listen(0, '127.0.0.1', () => r(front.address().port)));
test.after(() => {
  front.close();
  gw?.close();
  box.cleanup();
});

/** A stream through the forward: its chunks, and whether it was cut. */
const stream = (n) => new Promise((resolve) => {
  const chunks = [];
  http.get(`http://127.0.0.1:${fPort}/stream?n=${n}`, (res) => {
    res.on('data', (c) => chunks.push(...String(c).split('\n\n').filter(Boolean)));
    res.on('end', () => resolve({ chunks, cut: false, at: Date.now() }));
    res.on('error', () => resolve({ chunks, cut: true, at: Date.now() }));
    res.on('aborted', () => resolve({ chunks, cut: true, at: Date.now() }));
  }).on('error', () => resolve({ chunks, cut: true, at: Date.now() }));
});
const chat = () => fetch(`http://127.0.0.1:${fPort}/v1/messages`, { method: 'POST', body: '{}' }).then(async (r) => ({ status: r.status, text: await r.text() }));

let n = 0;
/** A gateway at 1.0.0 that runs, and the parts the staged update asks for; its stop and start are the stand-in's. */
function world() {
  const id = `gwdrain${++n}`;
  const vdir = (v) => path.join(toolsDir(), `${id}-v`, v);
  fs.mkdirSync(vdir('1.0.0'), { recursive: true });
  writePointer(id, { current: '1.0.0', previous: null, retired: {} });
  const data = path.join(box.root, `${id}-data`); // no database: nothing to copy
  fs.mkdirSync(data, { recursive: true });
  const stops = [];
  const own = {
    dir: () => vdir(readPointer(id)?.current || '1.0.0'),
    version: () => readPointer(id)?.current || '1.0.0',
    stage: (v) => ({ name: v, dir: vdir(v), tool: { install: async ({ version: to }) => (fs.mkdirSync(vdir(to), { recursive: true }), { ok: true, version: to }) } }),
  };
  const ctx = {
    id, title: 'Gateway', pin: '1.1.0', own,
    copy: () => ({ version: own.version() }), runs: async () => ({ mine: true, up: true }),
    stop: async () => (stops.push(Date.now()), await down(), { ok: true }), start: async () => ((version = 'new'), await up(), { ok: true }), port: () => gwPort,
    // A pid no process has: the proof finds it listening and reads nothing more of it.
    listener: async () => (gw?.listening ? 2147483646 : null), service: async () => ({ made: false }), rewrite: async () => {},
    data: () => data, missing: () => false, healthy: async () => true, toolOptions: () => ({}), why: () => 'install failed',
  };
  return { ctx, stops };
}
const until = async (f, ms = 5000) => {
  for (const end = Date.now() + ms; !f(); await new Promise((r) => setTimeout(r, 20))) if (Date.now() > end) throw new Error('waited in vain');
};

test('a stream of another computer that runs on the old version ends whole before the stop; a request in the meantime is held and the new version answers it', async () => {
  version = 'old';
  await up();
  const w = world();
  const s = stream(15); // 1.5 s
  await until(() => inFlight(gwPort) === 1);
  const lines = [];
  const u = stagedUpdate(w.ctx, { onLine: (l) => lines.push(l), room: () => null, proofMs: 3000 });
  await new Promise((r) => setTimeout(r, 300));
  const c = chat(); // comes while the mark is on
  const [r, got, asked] = await Promise.all([u, s, c]);
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.deepEqual([got.cut, got.chunks.length], [false, 15], JSON.stringify(got));
  assert.ok(got.chunks.every((x) => x.startsWith('data: old ')), 'the old version sent all of it');
  assert.ok(w.stops[0] >= got.at - 50, `stopped ${got.at - w.stops[0]} ms before the stream ended`);
  assert.deepEqual([asked.status, asked.text], [200, 'new'], 'held, then answered by the new version');
  assert.ok(lines.some((l) => /^Waiting for the request of other computers that Gateway is answering \(30 s at most\)…$/.test(l)), lines.join('\n'));
  assert.equal(inFlight(gwPort), 0);
  await down();
});

test('the wait has its limit: a stream longer than it is cut at the stop, and the update goes on', async () => {
  version = 'old';
  await up();
  const w = world();
  const s = stream(40); // 4 s
  await until(() => inFlight(gwPort) === 1);
  const t0 = Date.now();
  const r = await stagedUpdate(w.ctx, { onLine: () => {}, room: () => null, proofMs: 3000, drainMs: 400 });
  assert.equal(r.ok, true, JSON.stringify(r));
  const waited = w.stops[0] - t0;
  assert.ok(waited >= 350 && waited < 2500, `stopped after ${waited} ms`);
  const got = await s;
  assert.equal(got.cut, true, 'the rest of it was cut by the stop');
  await down();
});

// The last look, right before the stop: a session here that began a turn after the second look (here: while the drain
// let a stream of another computer end) is seen, and nothing is changed. Before, the drain only widened the time in
// which such a turn started on the old version and was then cut by the stop.
test('the last look right before the stop: a session here that works now holds it, and nothing is changed', async () => {
  version = 'old';
  await up();
  const w = world();
  const s = stream(8); // 0.8 s
  await until(() => inFlight(gwPort) === 1);
  const looks = [];
  const busy = '1 session that uses it is working (gw, proj)';
  const quiet = async (o = {}) => (looks.push({ last: o.last === true, open: inFlight(gwPort) }), o.last ? busy : null);
  const r = await stagedUpdate(w.ctx, { onLine: () => {}, room: () => null, proofMs: 3000, quiet });
  assert.deepEqual([r.ok, r.waited, r.error], [false, busy, `Gateway was not updated: ${busy}. Nothing was changed.`], JSON.stringify(r));
  assert.deepEqual(looks.map((l) => l.last), [false, true], 'the second look, then the last one');
  assert.equal(looks[1].open, 0, 'the last look comes after the drain');
  assert.deepEqual(w.stops, [], 'not stopped');
  assert.equal(readPointer(w.ctx.id).current, '1.0.0', 'the old version stays');
  assert.equal(fs.existsSync(path.join(toolsDir(), `${w.ctx.id}-v`, '1.1.0')), false, 'the new folder went');
  const got = await s;
  assert.deepEqual([got.cut, got.chunks.length], [false, 8]);
  assert.equal((await chat()).text, 'old', 'the mark is gone: a request goes on to the old version at once');
  await down();
});
