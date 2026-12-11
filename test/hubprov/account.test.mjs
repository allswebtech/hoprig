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
    { name: 'odd', label: 'Odd', kind: 'api', account: `v2:${'b'.repeat(31)}\n` },
  ] }).providers;
  assert.deepEqual(rows.map((r) => [r.name, r.account]), [['old', undefined], ['new', `v2:${'b'.repeat(32)}`], ['odd', undefined]]);
});
