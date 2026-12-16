// The Operator's groups (the redesign of 16 Dec 2026, T2): its list is not called "Needs you" any more, because Home's
// "Needs you" is another thing (a session that waits for an OK). The list is grouped as Stopped, Needs you (only
// sessions that wait for an OK, with Home's words) and To look at; the providers' cards are one line to Providers.
// The items are the demo's list of that day (GET /api/operator/attention).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import '../chat/fakedom.mjs';

globalThis.location ||= { hash: '#/operator', pathname: '/', protocol: 'http:', hostname: 'localhost', origin: 'http://localhost', href: '' };
globalThis.localStorage ||= { getItem: () => null, setItem() {}, removeItem() {} };
globalThis.matchMedia ||= () => ({ matches: false, addEventListener() {} });
const { classWords, groupItems, providerLine } = await import('../../web/operator.js');

const it = (cls, kind, subject, facts) => ({ id: `${kind}-${subject}`, class: cls, kind, subject, facts, acts: [{ id: 'open' }] });
const DEMO = [
  it('stopped', 'unknown', 'Work run "Load the product images faster"', ['it failed 48 min ago']),
  it('stopped', 'provider', 'provider Claude Max 4', ['5-hour limit: 100% used, resets in 1 h 20 min']),
  it('stopped', 'provider', 'provider Claude Max 2', ['Weekly limit: 100% used, resets in 3 days']),
  it('stopped', 'limit', 'session docs-site', ['the session stopped at a usage limit under a minute ago']),
  it('stopped', 'provider', 'provider Claude Pro', ['it is not signed in: new sessions on it cannot start']),
  it('stopped', 'provider', 'provider Work key', ['the endpoint does not answer']),
  it('waits', 'asks', 'session mobile-app', ['the session waits for your OK']),
  it('machine', 'machine', 'disk /', ['disk / is 93 % full']),
  it('info', 'ended', 'Work run 20261216-004801-23de30b0', ['finished 3 h 22 min ago']),
  it('info', 'provider', 'provider Claude Max 5', ['Weekly limit: 88% used, resets in 2 days']),
];

test('the groups are Stopped, Needs you and To look at, in the order of the list', () => {
  const { groups, providers } = groupItems(DEMO);
  assert.deepEqual(groups.map((g) => [g.title, g.items.map((x) => x.subject)]), [
    ['Stopped', ['Work run "Load the product images faster"', 'session docs-site']],
    ['Needs you', ['session mobile-app']],
    ['To look at', ['disk /', 'Work run 20261216-004801-23de30b0']],
  ]);
  assert.equal(providers.length, 5, 'every provider card goes into the one line');
  assert.deepEqual(groupItems(DEMO.filter((x) => x.kind !== 'asks')).groups.map((g) => g.title), ['Stopped', 'To look at'], 'an empty group is not drawn');
});

test('a session that waits for an OK says what Home says of it', () => {
  assert.equal(classWords(DEMO.find((x) => x.kind === 'asks')), 'Needs your OK');
  assert.equal(classWords(DEMO[0]), 'Stopped');
});

test('the providers are one line in the words of the Providers page', () => {
  assert.equal(providerLine(groupItems(DEMO).providers), 'Providers: 2 at their limit, 1 to sign in, 1 near its limit, 1 not working');
  assert.equal(providerLine([DEMO[1]]), 'Providers: 1 at its limit');
  assert.equal(providerLine([]), null);
  const src = fs.readFileSync(new URL('../../web/operator.js', import.meta.url), 'utf8');
  assert.match(src, /h\('a', \{ href: link\('#\/providers'\) \}, 'Providers'\)/, 'the line opens Providers');
  assert.doesNotMatch(src, /h\('h2\.op-h', 'Needs you'\)/, 'the whole list is not headed Needs you');
});
