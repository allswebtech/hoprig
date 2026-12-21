// The posting entries on the Connectors page (HG14): a row added once keeps a button, Add another, when its vendor
// takes several accounts; the card of AllsWeb Social says it is the authors' own and optional, with the other two
// named; the card of a second account says the vendor's terms line and asks for a name per brand or client.
import assert from 'node:assert/strict';
import test from 'node:test';
import { texts } from '../chat/fakedom.mjs';

globalThis.localStorage ??= { getItem: () => null, setItem() {} };
globalThis.location ??= { hostname: '127.0.0.1', pathname: '/', hash: '', origin: 'http://127.0.0.1' };
globalThis.fetch = async () => ({ status: 200, ok: true, json: async () => ({ ok: true }) });
const add = await import('../../web/connectoradd.js');
const S = await import('../../web/connectorsuggest.js');
const { TERMS } = await import('../../src/connectors/accounts.mjs');

const ctx = { project: '/w/shop', projectName: 'shop', close: () => {}, added: () => {} };
const card = (o = {}) => ({ id: 0, name: 'zernio', title: 'Zernio', for: 'Post, schedule and answer comments on your social accounts through your own Zernio account.', kind: 'address', runs: { address: 'https://mcp.zernio.com/v2/mcp' }, needs: 'key',
  secrets: [{ name: 'key', label: 'A Zernio API key', where: 'https://zernio.com/dashboard/api-keys', optional: false, found: false }], source: { how: 'catalog' }, several: true, ...o });

test('a row of a vendor that takes several accounts: Review, then Add another once added; any other row: the badge', () => {
  assert.equal(S.pickLabel({ added: false, several: true }), 'Review');
  assert.equal(S.pickLabel({ added: true, several: true }), 'Add another');
  const row = (x) => texts(S.pickRow({ id: 'x', name: 'X', for: 'For something useful.', kind: 'address', needs: 'key', ...x }, () => {})).join(' ');
  assert.match(row({ added: true, several: true }), /Add another/);
  assert.doesNotMatch(row({ added: true, several: true }), /Added/);
  assert.match(row({ added: true }), /Added/);
  assert.doesNotMatch(row({ added: true }), /Add another|Review/);
});

test('the card of a second account: the terms line and the name hint; the first account has no terms line', () => {
  const second = texts(add.reviewBody('r1', card({ name: 'zernio-2', terms: TERMS('Zernio') }), ctx)).join(' ');
  assert.ok(second.includes(TERMS('Zernio')), 'the vendor\'s terms, in one line');
  assert.ok(second.includes(add.SEVERAL_HINT));
  const first = texts(add.reviewBody('r2', card(), ctx)).join(' ');
  assert.ok(!first.includes('terms do not allow'), 'no terms line at the first account');
  assert.ok(first.includes(add.SEVERAL_HINT), 'a name per brand or client from the first account on');
  const other = texts(add.reviewBody('r3', card({ several: undefined, name: 'github', title: 'GitHub' }), ctx)).join(' ');
  assert.ok(!other.includes(add.SEVERAL_HINT), 'an entry linked once says nothing of several accounts');
});

test('AllsWeb Social\'s card: the authors\' own, optional, the other two named; a panel keeps its own words', () => {
  assert.match(add.AUTHORS_POST_WORDS, /^Made by the authors of Hoprig, and optional: Zernio or Buffer/);
  const words = texts(add.reviewBody('r4', card({ name: 'allsweb', title: 'AllsWeb Social', authors: true, needs: 'signin', secrets: [] }), ctx)).join(' ');
  assert.ok(words.includes(add.AUTHORS_POST_WORDS) && !words.includes(add.AUTHORS_WORDS));
  const panel = texts(add.reviewBody('r5', card({ name: 'sixpanel', title: 'SixPanel', authors: true, several: undefined, needs: 'code', secrets: [], pair: true, ownHost: true }), ctx)).join(' ');
  assert.ok(panel.includes(add.AUTHORS_WORDS) && !panel.includes(add.AUTHORS_POST_WORDS));
});
