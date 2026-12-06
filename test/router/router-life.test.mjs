// A1b and A6b of design A, what is left of them after 0.4.4: the 30 s burst pause (a short per-minute 429 pauses that
// provider inside the router only: nothing is marked at its limit, nothing restarts), the router replaced while idle
// after an update of Hoprig (so a long-running router does not serve old code), and the hub key renewed (at 20 hours, and
// once on a 401). Stand-in endpoints; labels Plan A, Plan B, Max, Max 2.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { mock, test } from 'node:test';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hoprig-router-life-'));
process.env.HOPRIG_CONFIG_DIR = path.join(tmp, 'config');
process.env.HOPRIG_STATE_DIR = path.join(tmp, 'state');
process.env.CLAUDE_CONFIG_DIR = path.join(tmp, 'claude');
delete process.env.HOPRIG_PROFILES_DIR;

function endpoint() {
  const seen = [];
  let script = () => ({ status: 200 });
  const server = http.createServer((req, res) => {
    let b = '';
    req.on('data', (c) => (b += c));
    req.on('end', () => {
      seen.push({ headers: req.headers, body: b });
      const a = script(seen.length);
      if (a.drop) return req.socket.destroy(); // the line breaks before any answer
      res.writeHead(a.status, { 'content-type': 'application/json', ...(a.headers || {}) });
      res.end(JSON.stringify(a.body || { type: 'message' }));
    });
  });
  return { seen, server, set: (f) => (script = f), listen: () => new Promise((r) => server.listen(0, '127.0.0.1', () => r(server.address().port))) };
}
const a = endpoint();
const b = endpoint();
process.env.HOPRIG_ANTHROPIC_URL = `http://127.0.0.1:${await a.listen()}`; // the subscriptions' Anthropic
const bPort = await b.listen();

const P = await import('../../src/profiles.mjs');
const A = await import('../../src/autoswitch.mjs');
const R = await import('../../src/router.mjs');
P.writeProfile('plana', { label: 'Plan A', env: { ANTHROPIC_API_KEY: 'made-up-api-key-a' } });
P.writeProfile('planb', { label: 'Plan B', env: { ANTHROPIC_BASE_URL: `http://127.0.0.1:${bPort}/`, ANTHROPIC_AUTH_TOKEN: 'made-up-b' } });
P.writeProfile('max', { label: 'Max', env: { CLAUDE_CODE_OAUTH_TOKEN: 'made-up-subscription-token-1' } });
P.writeProfile('max2', { label: 'Max 2', env: { CLAUDE_CODE_OAUTH_TOKEN: 'made-up-subscription-token-2' } });

let t = Date.now();
const clock = () => t;
const lines = [];
const key = 'l'.repeat(48);
const router = R.createRouter({ key, version: '0.4.4', log: (l) => lines.push(l), now: clock });
const port = await new Promise((r) => router.listen(0, '127.0.0.1', () => r(router.address().port)));
test.after(() => {
  router.close(); router.closeAllConnections();
  for (const e of [a, b]) { e.server.close(); e.server.closeAllConnections(); }
  fs.rmSync(tmp, { recursive: true, force: true });
});
const ask = async (as, sid = '') => {
  const r = await fetch(`http://127.0.0.1:${port}/${key}/as/${as}/v1/messages`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Bearer made-up-login', ...(sid ? { 'x-claude-code-session-id': sid } : {}) },
    body: JSON.stringify({ model: 'claude-opus-5-5', messages: [{ role: 'user', content: 'hi' }] }),
  });
  return { status: r.status, text: await r.text() };
};
const burst = { status: 429, headers: { 'retry-after': '5' }, body: { type: 'error', error: { type: 'rate_limit_error', message: 'too many requests per minute' } } };

test('a short per-minute 429: this request goes on to the next, the provider is paused 30 s in the router only, not marked', async () => {
  A.setAutoSwitch({ enabled: true, order: ['plana', 'planb'], mode: 'order' });
  a.seen.length = 0; b.seen.length = 0;
  a.set(() => burst);
  assert.equal((await ask('plana')).status, 200);
  assert.deepEqual([a.seen.length, b.seen.length], [1, 1]);
  assert.deepEqual(A.limitedProfiles(), {}, 'no limit mark: nothing restarts, the page shows nothing');
  a.set(() => ({ status: 200 }));
  t += 10_000;
  await ask('plana');
  assert.deepEqual([a.seen.length, b.seen.length], [1, 2], 'within 30 s the paused one is not asked again');
  t += 21_000;
  await ask('plana');
  assert.deepEqual([a.seen.length, b.seen.length], [2, 2], 'after 30 s it is asked again');
});

test('a burst on a subscription with no key behind it: no hand-off to the next subscription, the 429 goes to Claude Code as it is', async () => {
  A.setAutoSwitch({ order: ['max', 'max2'] });
  a.seen.length = 0;
  a.set(() => burst);
  const r = await ask('max', '88888888-8888-4888-8888-888888888888');
  assert.equal(r.status, 429);
  assert.doesNotMatch(r.text, /Hoprig continues the session/, 'no hand-off: a burst is not a limit');
  assert.match(r.text, /too many requests per minute/);
  assert.deepEqual(A.limitedProfiles(), {});
  a.set(() => ({ status: 200 }));
});

test('the router says its version and work in flight; replaceDue: only an older router with nothing in flight', () => {
  assert.equal(R.replaceDue({ version: '0.4.3', inflight: 1 }, '0.4.4'), true, 'the ping itself is the one in flight');
  assert.equal(R.replaceDue({ version: '0.4.3', inflight: 2 }, '0.4.4'), false, 'a request is in flight: later');
  assert.equal(R.replaceDue({ version: '0.4.4', inflight: 1 }, '0.4.4'), false);
  assert.equal(R.replaceDue({ version: '0.4.10', inflight: 1 }, '0.4.9'), false, 'a newer router is never replaced by older code');
  assert.equal(R.replaceDue({ version: '', inflight: 1 }, '0.4.4'), false, 'a router that names no version: left alone');
  assert.equal(R.replaceDue({ version: '0.4.3', inflight: 1 }, ''), false);
});

test('asked to close while idle, the router stops taking connections; while busy it refuses', async () => {
  const other = R.createRouter({ key: 'c'.repeat(48), version: '0.4.3' });
  const p = await new Promise((r) => other.listen(0, '127.0.0.1', () => r(other.address().port)));
  const closed = new Promise((r) => other.on('close', r));
  const res = await fetch(`http://127.0.0.1:${p}/${'c'.repeat(48)}/__router/close`, { method: 'POST' });
  assert.equal(res.status, 200);
  await closed;
  assert.equal(other.listening, false);
  const wrong = await fetch(`http://127.0.0.1:${port}/${'x'.repeat(48)}/__router/close`, { method: 'POST' }).then((r) => r.status);
  assert.equal(wrong, 404, 'only under its own secret');
  assert.equal(router.listening, true);
});

test('the hub key of a row is renewed at 20 hours, and once at once on a 401 from that row', async () => {
  const H = await import('../../src/hubprov/rows.mjs');
  H.saveRows({ port: bPort, rows: [{ name: 'hub-x', hubRow: 'x', label: 'Plan H', kind: 'api' }] });
  mock.timers.enable({ apis: ['Date'], now: Date.now() });
  try {
    const k1 = H.hubRows.read('hub-x').env.ANTHROPIC_AUTH_TOKEN;
    mock.timers.tick(19 * 3600_000);
    assert.equal(H.hubRows.read('hub-x').env.ANTHROPIC_AUTH_TOKEN, k1, 'the same key before 20 hours');
    mock.timers.tick(1.5 * 3600_000);
    const k2 = H.hubRows.read('hub-x').env.ANTHROPIC_AUTH_TOKEN;
    assert.notEqual(k2, k1, 'a new key at 20 hours');
    H.renewRouterKey('hub-x');
    assert.notEqual(H.hubRows.read('hub-x').env.ANTHROPIC_AUTH_TOKEN, k2, 'a new key when asked (a 401)');
  } finally {
    mock.timers.reset();
  }
});

test('the router renews a hub row key once on its 401 and sends again', async () => {
  const H = await import('../../src/hubprov/rows.mjs');
  A.setAutoSwitch({ order: ['plana', 'hub-x'] });
  a.set(() => ({ status: 503 })); // Plan A overloaded: the router itself sends the request on to the hub row, with its own key
  b.seen.length = 0;
  b.set((n) => (n === 1 ? { status: 401, body: { type: 'error', error: { type: 'authentication_error', message: 'key expired' } } } : { status: 200 }));
  const before = H.hubRows.read('hub-x').env.ANTHROPIC_AUTH_TOKEN;
  const r = await ask('plana');
  assert.equal(r.status, 200);
  assert.equal(b.seen.length, 2);
  assert.notEqual(b.seen[1].headers.authorization, `Bearer ${before}`, 'sent again with the new key');
  b.set(() => ({ status: 200 }));
  a.set(() => ({ status: 200 }));
});

test('a hub row that cannot be reached when sent again with its new key: Claude Code hears that, not "no provider can be used"', async () => {
  A.setAutoSwitch({ order: ['plana', 'hub-x'] });
  A.markLimited('plana', { until: Date.now() + 3600_000 }); // the only other account is at its limit
  try {
    b.seen.length = 0;
    b.set((n) => (n === 1 ? { status: 401, body: { type: 'error', error: { type: 'authentication_error', message: 'key expired' } } } : { drop: true }));
    const r = await ask('plana');
    assert.equal(b.seen.length, 2, 'sent again once with the new key');
    assert.equal(r.status, 502);
    assert.match(r.text, /Plan H cannot be reached/);
  } finally {
    A.clearLimited('plana');
    b.set(() => ({ status: 200 }));
  }
});

test('a hub row that is gone by the time its key is renewed: its 401 reaches Claude Code with its words, not empty', async () => {
  const H = await import('../../src/hubprov/rows.mjs');
  const row = { port: bPort, rows: [{ name: 'hub-x', hubRow: 'x', label: 'Plan H', kind: 'api' }] };
  A.setAutoSwitch({ order: ['plana', 'hub-x'] });
  A.markLimited('plana', { until: Date.now() + 3600_000 });
  try {
    b.seen.length = 0;
    b.set(() => {
      H.saveRows({ port: bPort, rows: [] }); // the hub dropped the row while the request was on its way
      return { status: 401, body: { type: 'error', error: { type: 'authentication_error', message: 'key expired' } } };
    });
    const r = await ask('plana');
    assert.equal(b.seen.length, 1, 'not sent again: the row is gone');
    assert.equal(r.status, 401);
    assert.match(r.text, /key expired/);
  } finally {
    H.saveRows(row);
    A.clearLimited('plana');
    b.set(() => ({ status: 200 }));
  }
});
