// H8 (R-12, F19): Home's session cards name the provider only when it is not the one a new session in that folder
// would start on, from what the computer's state already says (no request per card); the computer chip only with two
// or more computers; the project's name, not its path. On a phone, Get started with every step done is one line.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { texts } from '../chat/fakedom.mjs';

globalThis.window = globalThis.window || { addEventListener() {}, removeEventListener() {}, dispatchEvent() {} };
globalThis.location = { hash: '#/', pathname: '/', protocol: 'http:', hostname: 'localhost', origin: 'http://localhost', href: '' };
globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
globalThis.matchMedia = () => ({ matches: false, addEventListener() {} });
const { defaultProviderOf, sessionCard } = await import('../../web/sessionitem.js');
const { getStartedCard } = await import('../../web/getstarted.js');

const find = (n, pred) => (!n || !n.children ? null : pred(n) ? n : n.children.map((c) => find(c, pred)).find(Boolean) || null);
const cls = (n, c) => find(n, (x) => typeof x.className === 'string' && x.className.split(' ').includes(c));
const max = { name: 'max', label: 'Claude Max' };
const team = { name: 'team', label: 'Team plan' };
const base = { name: 'shop', kind: 'claude', tool: 'claude', status: 'idle', statusAt: Date.now() - 60_000, cwd: '/w/projects/shop', short: '~/w/projects/shop', machine: null, machineLabel: 'This computer' };
const card = (s, def, multi = false) => sessionCard({ ...base, ...s }, [], () => {}, multi, { defaultProvider: def });

test('the default provider of a card comes from the computer state: its folder first, then the computer', () => {
  const m = { recommended: 'max', recommendedIn: { '/w/projects/shop': 'team' } };
  assert.equal(defaultProviderOf(base, m), 'team');
  assert.equal(defaultProviderOf({ ...base, cwd: '/w/projects/other' }, m), 'max');
  assert.equal(defaultProviderOf(base, {}), null, 'an older computer does not say');
  assert.equal(defaultProviderOf(base, null), null);
  const other = { ...base, tool: 'opencode', kind: 'opencode' };
  assert.equal(defaultProviderOf(other, { recommended: 'max', toolDefaults: { opencode: { recommended: 'zen', recommendedIn: {} } } }), 'zen', 'another coding tool has its own');
  assert.equal(defaultProviderOf(other, { recommended: 'max' }), null);
});

test('the provider chip only when it is not the default', () => {
  assert.equal(cls(card({ profile: max }, 'max'), 'ppill'), null, 'the default says nothing new');
  assert.match(texts(cls(card({ profile: team }, 'max'), 'ppill')).join(''), /Team plan/);
  assert.ok(cls(card({ profile: max }, null), 'ppill'), 'not known: the chip stays');
  assert.equal(cls(card({ profile: { name: 'auto', label: 'Auto' } }, 'auto'), 'ppill'), null, 'Auto mode is the default');
});

test('the computer chip only with two or more computers; the project by its name, not its path', () => {
  const one = card({ profile: max }, 'max');
  assert.doesNotMatch(texts(one).join(' '), /This computer/);
  assert.match(texts(card({ profile: max }, 'max', true)).join(' '), /This computer/);
  assert.equal(cls(one, 'card-path'), null, 'a session in projects/<name> shows no path');
  assert.doesNotMatch(texts(one).join(' '), /~\/w/);
});

test('Home hands each card the default of its own computer, read from the list it has', () => {
  const js = fs.readFileSync(new URL('../../web/home.js', import.meta.url), 'utf8');
  assert.match(js, /sessionCard\(s, profilesOf\.get\(s\.machine\) \|\| \[\], after, multi, \{ defaultProvider: defaultProviderOf\(s, machineOf\.get\(s\.machine\)\) \}\)/);
  assert.match(js, /m\.recommended, m\.recommendedIn, m\.toolDefaults/, 'a new default draws the cards again');
});

test('on a phone Get started with every step done is one line: the line opens the list, the rest is in it', async () => {
  const steps = [
    { id: 'claude', title: 'Claude Code', optional: false, done: true },
    { id: 'phone', title: 'Your phone signed in', optional: true, done: false, action: { kind: 'page', target: 'settings/phones' } },
  ];
  let opened = 0;
  const folded = getStartedCard({ steps }, { phone: true, onToggle: () => opened++ });
  const line = cls(folded, 'gs-line');
  assert.equal(line.tag, 'button');
  await line.listeners.click({ preventDefault() {}, stopPropagation() {}, currentTarget: line, target: line });
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(opened, 1, 'a tap on the line opens the list');
  assert.ok(cls(folded, 'gs-notnow'), 'Not needed now is marked for the phone rule');
  const css = fs.readFileSync(new URL('../../web/page-home.css', import.meta.url), 'utf8');
  const phone = /@media \(max-width: 600px\) \{\n {2}\.getstarted\.collapsed \.gs-line \{([^}]*)\}\n {2}\.getstarted\.collapsed \.gs-phone, \.getstarted\.collapsed \.gs-notnow \{ display: none; \}\n\}/.exec(css);
  assert.ok(phone, 'the phone rules of the folded card');
  assert.match(phone[1], /white-space: nowrap; overflow: hidden; text-overflow: ellipsis;/);
  assert.doesNotMatch(css, /\.getstarted\.collapsed \{ flex-wrap: wrap; \}/, 'no second row');
  const open = texts(getStartedCard({ steps }, { phone: true, expanded: true })).join(' ');
  assert.match(open, /Open it on your phone/, 'the phone line is in the opened list');
  assert.match(open, /Not needed now/);
});
