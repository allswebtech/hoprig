// The shipped gateway used from elsewhere (src/setup/remoteready.mjs): one GET per place, 5 s at most, kept 10
// minutes, none offline; a provider at a plain address counts only when its origin answers the gateway's ready route
// in the gateway's shape; no key and no address in any line.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { CLOSED_PORT } from '../seal.mjs';

const R = await import('../../src/setup/remoteready.mjs');

const KEY = `hop_gw_${'k'.repeat(43)}`;
const SECRET = ['sk', 'direct-secret-0123456789'].join('-'); // joined: no line of the file has a key's shape
const linked = { name: 'gw-box2', env: { ANTHROPIC_BASE_URL: 'http://127.0.0.1:7433/gateway/m/box2/trouteai', ANTHROPIC_AUTH_TOKEN: KEY } };
const direct = { name: 'api', env: { ANTHROPIC_BASE_URL: 'https://tai.example.com:8443/v1', ANTHROPIC_AUTH_TOKEN: SECRET } };
const local = { name: 'here', env: { ANTHROPIC_BASE_URL: 'http://127.0.0.1:20017', ANTHROPIC_AUTH_TOKEN: SECRET } };
const hubRow = { name: 'hubrow', hub: true, env: {} };
const other = { name: 'own-gw', env: { ANTHROPIC_BASE_URL: 'http://127.0.0.1:7433/gateway/m/box2/mygw', ANTHROPIC_AUTH_TOKEN: KEY } };

const reply = (status, body) => ({ status, body: null, text: async () => (typeof body === 'string' ? body : JSON.stringify(body)) });
/**
 * A fetch stand-in: `answers[url]` is a reply or a function of the call; every call is recorded. 'down' fails as
 * Node's fetch does when nothing listens there (a TypeError), 'slow' as its time limit does (a TimeoutError).
 */
const fetcher = (answers) => {
  const calls = [];
  const f = async (url, opts) => {
    calls.push({ url, opts });
    const a = typeof answers[url] === 'function' ? answers[url](opts) : answers[url];
    if (a === undefined || a === 'down') throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } });
    if (a === 'slow') throw new DOMException('The operation was aborted due to timeout', 'TimeoutError');
    return a;
  };
  f.calls = calls;
  return f;
};
const STATUS = 'http://127.0.0.1:7433/gateway/m/box2/trouteai/__status?ready=1';
const READY = 'https://tai.example.com:8443/api/health/ready';
// A key the shipped gateway makes (TRouteAI src/shared/utils/apiKey.ts: sk-<16 hex>-<6 hex>-<8 hex>): made up here.
const TKEY = `sk-${'0123456789abcdef'}-${'a1b2c3'}-${'d4e5f607'}`;
const keyed = { name: 'tai', env: { ANTHROPIC_BASE_URL: 'https://tai.example.com:8443', ANTHROPIC_AUTH_TOKEN: TKEY } };

test('the places: a linked computer and an address, each once; this computer, a hub row and another gateway are not', () => {
  const t = R.readyTargets([linked, linked, direct, local, hubRow, other]);
  assert.deepEqual(t.map((x) => [x.kind, x.where, x.url]), [['hoprig', 'box2', STATUS], ['direct', 'tai.example.com', READY]]);
  assert.equal(t[0].key, KEY);
  assert.equal(t[0].linked, true, 'reached through this dashboard');
  assert.equal(t[1].key, undefined, 'a direct address is asked without its key');
  assert.equal(t[1].byKey, undefined, 'another key: known only by its answer');
  // The gateway's own key at the same origin: that place is the gateway, from the files alone, in either order.
  for (const list of [[direct, keyed], [keyed, direct]]) assert.deepEqual(R.readyTargets(list).map((x) => [x.where, x.byKey, x.key]), [['tai.example.com', true, undefined]]);
  // At this computer's own address, or as a hub row: not a place elsewhere.
  assert.deepEqual(R.readyTargets([{ ...keyed, env: { ...keyed.env, ANTHROPIC_BASE_URL: 'http://127.0.0.1:20017' } }, { ...keyed, hub: true }]), []);
});

test('a direct address: its ready answer counts; another service gets no line; its key is never sent', async () => {
  R.forgetReady();
  const f = fetcher({ [READY]: reply(200, { ready: true, reason: 'ok', usableAccounts: 27 }), [STATUS]: reply(200, { hoprig: 'gateway', running: true, ready: { ready: true, reason: 'ok' } }) });
  const list = await R.remoteReady({ profiles: [linked, direct], fetchImpl: f });
  assert.deepEqual(list.map((x) => [x.where, x.state]), [['box2', 'ready'], ['tai.example.com', 'ready']]);
  const toDirect = f.calls.find((c) => c.url === READY);
  assert.equal(toDirect.opts.headers.authorization, undefined);
  assert.equal(toDirect.opts.redirect, 'manual');
  assert.equal(f.calls.find((c) => c.url === STATUS).opts.headers.authorization, `Bearer ${KEY}`);
  for (const c of f.calls) assert.ok(c.opts.signal, 'every GET has its time limit');
  // Another service: a 401 of its own, a page, a 404 with JSON of another shape.
  for (const a of [reply(401, { error: 'unauthorized' }), reply(200, '<html></html>'), reply(404, { ready: 'yes' }), reply(200, { ready: false, reason: 'ok' })]) {
    R.forgetReady();
    assert.deepEqual(await R.remoteReady({ profiles: [direct], fetchImpl: fetcher({ [READY]: a }) }), []);
  }
  R.forgetReady();
  assert.deepEqual(await R.remoteReady({ profiles: [direct], fetchImpl: fetcher({}) }), [], 'never seen and not answering: nothing to say');
});

test('not ready, then down: the reason, then "does not answer", for an address that answered as the gateway once', async () => {
  R.forgetReady();
  const t0 = 1_000_000;
  let a = reply(503, { ready: false, reason: 'database', usableAccounts: 0 });
  const f = fetcher({ [READY]: () => a });
  const first = await R.remoteReady({ profiles: [direct], fetchImpl: f, now: t0 });
  assert.deepEqual(first.map((x) => [x.state, x.reason]), [['not-ready', 'database']]);
  a = reply(502, '<html>Bad gateway</html>');
  assert.equal((await R.remoteReady({ profiles: [direct], fetchImpl: f, now: t0 + R.READY_KEPT_MS - 1 }))[0].state, 'not-ready', 'kept 10 minutes');
  assert.equal(f.calls.length, 1, 'one GET in 10 minutes');
  const later = await R.remoteReady({ profiles: [direct], fetchImpl: f, now: t0 + R.READY_KEPT_MS });
  assert.equal(later[0].state, 'unreached');
  assert.equal(f.calls.length, 2);
});

test('offline: no GET at all, "not checked" for a place uses() counted; an address never seen gets no line', async () => {
  R.forgetReady();
  const f = fetcher({});
  const list = await R.remoteReady({ profiles: [linked, direct], offline: true, known: ['box2', 'box9'], fetchImpl: f });
  assert.equal(f.calls.length, 0);
  assert.deepEqual(list.map((x) => [x.where, x.state]), [['box2', 'unchecked'], ['box9', 'unchecked']]);
});

test('a linked computer: its words for each state, and no key or address in any line', async () => {
  const states = [
    [reply(200, { hoprig: 'gateway', running: true, ready: { ready: false, reason: 'starting' } }), 'not-ready'],
    [reply(200, { hoprig: 'gateway', running: true }), 'untold'],
    [reply(200, { hoprig: 'gateway', running: false, ready: null }), 'stopped'],
    [reply(200, { hoprig: 'gateway', running: true, ready: null }), 'unread'],
    [reply(502, { type: 'error', error: { type: 'api_error', message: 'box2 is offline or its dashboard is not running.\u001b[31m' } }), 'refused'],
    // The GET goes to this computer's own dashboard: refused there is this dashboard down, not box2.
    ['down', 'here-down'],
    // The time limit: this dashboard took it, box2 behind its link does not answer.
    ['slow', 'unreached'],
  ];
  for (const [a, want] of states) {
    R.forgetReady();
    const [x] = await R.remoteReady({ profiles: [linked], fetchImpl: fetcher({ [STATUS]: a }) });
    assert.equal(x.state, want);
    const [row] = R.readyRows([x], 'TRouteAI');
    assert.equal(row.label, 'TRouteAI on box2');
    assert.equal(row.product, 'trouteai');
    assert.doesNotMatch(JSON.stringify(row), /hop_gw_|7433|127\.0\.0\.1|\\u001b/);
    if (want === 'not-ready' || want === 'refused' || want === 'unreached') {
      assert.equal(row.status, 'warn');
      assert.deepEqual(row.repair, { id: 'gateway-remote:box2', class: 'owner', when: null });
      assert.match(row.fix, /on box2: hop doctor/);
    } else {
      assert.deepEqual([row.status, row.unchecked, row.repair, row.fix], ['info', true, null, '']);
      if (want === 'here-down') assert.equal(row.detail, "not checked: this computer's dashboard does not answer");
    }
  }
});

test('a linked computer while this dashboard does not run: Node fetch refused at its address is "not checked", never box2', async () => {
  R.forgetReady();
  const here = { ...linked, env: { ...linked.env, ANTHROPIC_BASE_URL: `http://127.0.0.1:${CLOSED_PORT}/gateway/m/box2/trouteai` } };
  const [x] = await R.remoteReady({ profiles: [here] }); // the real fetch: nothing listens there
  assert.equal(x.state, 'here-down');
  const [row] = R.readyRows([x], 'TRouteAI');
  assert.equal(row.status, 'info');
  assert.doesNotMatch(row.detail, /box2/);
});

test('fresh: the look after the fixes asks again, past the answer kept from the first look', async () => {
  R.forgetReady();
  let a = 'down';
  const f = fetcher({ [STATUS]: () => a });
  const t0 = 2_000_000;
  assert.equal((await R.remoteReady({ profiles: [linked], fetchImpl: f, now: t0 }))[0].state, 'here-down');
  a = reply(200, { hoprig: 'gateway', running: true, ready: { ready: true, reason: 'ok' } }); // the fix started this dashboard
  assert.equal((await R.remoteReady({ profiles: [linked], fetchImpl: f, now: t0 + 1000 }))[0].state, 'here-down', 'kept');
  assert.equal(f.calls.length, 1);
  assert.equal((await R.remoteReady({ profiles: [linked], fetchImpl: f, now: t0 + 2000, fresh: true }))[0].state, 'ready');
  assert.equal(f.calls.length, 2);
  assert.equal((await R.remoteReady({ profiles: [linked], fetchImpl: f, now: t0 + 3000 }))[0].state, 'ready', 'the fresh answer is the one kept');
  assert.equal(f.calls.length, 2);
});

test('a provider with the gateway own key at an address: a line from the files alone, "does not answer" too', async () => {
  const down = [['down', 'unreached', undefined], ['slow', 'unreached', undefined], [reply(502, '<html>Bad gateway</html>'), 'unreached', 'it answers HTTP 502']];
  for (const [a, want, text] of down) {
    R.forgetReady();
    const f = fetcher({ [READY]: a });
    const [x, ...more] = await R.remoteReady({ profiles: [keyed], fetchImpl: f });
    assert.deepEqual([x.where, x.kind, x.state, x.text, more.length], ['tai.example.com', 'direct', want, text, 0]);
    assert.equal(f.calls[0].opts.headers.authorization, undefined, 'its key is never sent');
    const [row] = R.readyRows([x], 'TRouteAI');
    assert.equal(row.status, 'warn');
    assert.match(row.detail, /^tai\.example\.com does not answer/);
    assert.doesNotMatch(JSON.stringify(row), /sk-|8443|https?:/);
  }
  R.forgetReady();
  assert.equal((await R.remoteReady({ profiles: [keyed], fetchImpl: fetcher({ [READY]: reply(503, { ready: false, reason: 'no-accounts' }) }) }))[0].state, 'not-ready');
  // Something it cannot read (an older version, a page in front of it): "not checked", never ✓ and never left out.
  for (const a of [reply(404, { error: 'not found' }), reply(200, '<html></html>'), reply(401, { error: 'unauthorized' })]) {
    R.forgetReady();
    const [x] = await R.remoteReady({ profiles: [keyed], fetchImpl: fetcher({ [READY]: a }) });
    assert.equal(x.state, 'unread');
    assert.equal(R.readyRows([x], 'TRouteAI')[0].unchecked, true);
  }
  // Offline: no GET, "not checked".
  R.forgetReady();
  const f = fetcher({});
  assert.deepEqual((await R.remoteReady({ profiles: [keyed], offline: true, fetchImpl: f })).map((x) => [x.where, x.state]), [['tai.example.com', 'unchecked']]);
  assert.equal(f.calls.length, 0);
});
