// The account mark a hub sends with each provider it shares (list.mjs accountOf): a slow one-way mark of the kind, the
// address and the key, the same bytes on every computer, worked out once per value. Every key here is made up.
import assert from 'node:assert/strict';
import test from 'node:test';
import { sandbox } from '../server/helpers.mjs';
import { madeUpKey } from './helpers.mjs';

const box = sandbox('hubprov-account');
test.after(() => box.cleanup());
const { ACCOUNT_RE, accountOf, buildList } = await import('../../src/hubprov/list.mjs');
const { cleanList } = await import('../../src/hubprov/feature.mjs');

const api = (key, base) => ({ name: 'p', label: 'P', kind: 'api', env: { ANTHROPIC_API_KEY: key, ...(base === undefined ? {} : { ANTHROPIC_BASE_URL: base }) } });

test('the mark is the same bytes on every computer: scrypt with the fixed salt of its version', () => {
  // Worked out once by hand; a change of the derivation, its salt or its input breaks it on every system alike.
  assert.equal(accountOf(api('a made-up key', 'https://example.com/')), 'v2:fb9fc7100141332af912a3fa270e3441');
  assert.equal(accountOf(api('a made-up key', 'https://example.com')), accountOf(api('a made-up key', 'https://example.com//')), 'a slash at the end of the address is the same account');
  const key = madeUpKey('acct');
  assert.equal(accountOf(api(key, 'https://example.com')), accountOf({ ...api(key, 'https://example.com'), name: 'other', label: 'Another name' }), 'name and label are not part of it');
  assert.equal(accountOf({ kind: 'api', env: { ANTHROPIC_AUTH_TOKEN: key } }), accountOf(api(key)), 'a gateway token and an API key with the same value are one account');
  assert.notEqual(accountOf(api(key, 'https://example.com')), accountOf(api(key, 'https://example.org')), 'another address');
  assert.notEqual(accountOf(api(key)), accountOf(api(madeUpKey('acct'))), 'another key');
  assert.notEqual(accountOf(api(key)), accountOf({ kind: 'openai', env: { OPENAI_API_KEY: key } }), 'another kind');
  assert.equal(accountOf({ kind: 'api', env: {} }), null);
  assert.equal(accountOf({ kind: 'login', signin: true, env: {} }), null);
});

test('the mark tells nothing of the key: the key is not in the list, only the mark of its version', () => {
  const key = madeUpKey('acct');
  const p = { ...api(key, 'https://example.com'), name: 'shared', label: 'Shared' };
  const list = buildList({ profiles: [p], limited: {}, share: true, keep: [], order: [] });
  const row = list.providers.find((r) => r.name === 'shared');
  assert.match(row.account, ACCOUNT_RE);
  const text = JSON.stringify(list);
  for (const part of [key, key.slice(-24)]) assert.ok(!text.includes(part), 'no part of the key');
  assert.deepEqual(Object.keys(row).filter((k) => /key|token|env|base/i.test(k)), [], 'no field of a key, token or address');
});

test('each value is worked out once per process: the list stays fast at every refresh', () => {
  const p = api(madeUpKey('acct'), 'https://example.com');
  let t = performance.now();
  const first = accountOf(p);
  const once = performance.now() - t;
  t = performance.now();
  for (let i = 0; i < 20; i++) assert.equal(accountOf({ ...p }), first);
  const twenty = performance.now() - t;
  assert.ok(twenty < once * 3, `20 more took ${twenty.toFixed(1)} ms, the first ${once.toFixed(1)} ms`);
});

test('a row of an older hub: its plain hash is accepted, the row kept as one that does not say which account', () => {
  const rows = cleanList({ hub: 'Hub', providers: [
    { name: 'old', label: 'Old', kind: 'api', account: 'a'.repeat(32) },
    { name: 'new', label: 'New', kind: 'api', account: `v2:${'b'.repeat(32)}` },
    { name: 'odd', label: 'Odd', kind: 'api', account: `v2:${'b'.repeat(32)}\n` },
  ] }).providers;
  assert.deepEqual(rows.map((r) => [r.name, r.account]), [['old', undefined], ['new', `v2:${'b'.repeat(32)}`], ['odd', undefined]]);
});

// The shipped gateway's keys name the gateway that made them (gateways.mjs keyShape: sk-<its machine id>-<key id>-<check>;
// made up here, joined, so no line of this file has a key's shape). One gateway is one provider, reached at its own
// computer's loopback address or at its public address, with any key it made: the main computer shares it as "API via
// TRouteAI" at 127.0.0.1 and a linked computer has its own "API via TRouteAI" at the gateway's public address. The two
// marks are one, so the provider menu lists it once (feature.mjs shown). Another gateway (another machine id) is another.
test('a key of the shipped gateway: one mark for the gateway, at any address and with any key it made', () => {
  const gwKey = (machine, id) => ['sk', machine, id, 'd4e5f607'].join('-');
  const gw = (key, base) => ({ name: 'api', label: 'API via TRouteAI', kind: 'api', env: { ANTHROPIC_AUTH_TOKEN: key, ANTHROPIC_BASE_URL: base } });
  const hub = gw(gwKey('0123456789abcdef', 'a1b2c3'), 'http://127.0.0.1:20017');
  const row = buildList({ profiles: [hub], limited: {}, share: true, keep: [], order: [] }).providers.find((r) => r.name === 'api');
  assert.match(row.account, ACCOUNT_RE);
  assert.equal(accountOf(gw(gwKey('0123456789abcdef', 'a1b2c3'), 'https://gateway.example.com')), row.account, 'the same gateway and key at its public address');
  assert.equal(accountOf(gw(gwKey('0123456789abcdef', 'f0e1d2'), 'https://gateway.example.com/')), row.account, 'another key of the same gateway');
  assert.notEqual(accountOf(gw(gwKey('fedcba9876543210', 'a1b2c3'), 'http://127.0.0.1:20017')), row.account, 'another gateway: another provider');
  assert.notEqual(accountOf({ ...gw(gwKey('0123456789abcdef', 'a1b2c3'), 'http://127.0.0.1:20017'), kind: 'openai', env: { OPENAI_API_KEY: gwKey('0123456789abcdef', 'a1b2c3'), OPENAI_BASE_URL: 'http://127.0.0.1:20017' } }), row.account, 'another kind');
  const text = JSON.stringify(row);
  assert.ok(!text.includes('0123456789abcdef'), 'the gateway\'s machine id is not in the row');
});
