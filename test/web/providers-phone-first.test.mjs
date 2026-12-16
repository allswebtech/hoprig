// P4 (F44): the phone's first screen of Providers is the status line, then Auto mode as one row (what it does now and
// a tap to change it), then the providers; only the first Sign in of the page is a filled button.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import '../chat/fakedom.mjs';

globalThis.location = { hash: '#/providers', pathname: '/', protocol: 'http:', hostname: 'localhost', origin: 'http://localhost', href: '' };
globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
globalThis.matchMedia = () => ({ matches: false, addEventListener() {} });

const A = await import('../../web/accounts.js');
const { groupRows } = await import('../../web/providerwords.js');
const page = fs.readFileSync(new URL('../../web/accounts.js', import.meta.url), 'utf8');
const css = fs.readFileSync(new URL('../../web/page-providers.css', import.meta.url), 'utf8');

// Three that need a sign-in (as in the demo), one that works, one at a limit on the stored sign-in.
const accounts = [
  { name: 'pro', label: 'Claude Pro', kind: 'subscription', signedIn: false },
  { name: 'max3', label: 'Claude Max 3', kind: 'subscription', signinRefused: 'refused' },
  { name: 'max6', label: 'Claude Max 6', kind: 'subscription', signedOut: true, signedIn: false },
  { name: 'key', label: 'Work key', kind: 'api', paid: true },
];

test('only the first Sign in of the page is filled; none away from this computer', () => {
  const groups = groupRows(accounts);
  assert.equal(groups[0].key, 'signin', 'the sign-in group is drawn first');
  assert.equal(groups[0].rows.length, 3);
  assert.equal(A.filledSignIn(groups, true), groups[0].rows[0].name, 'the first row of the first group');
  assert.equal(A.filledSignIn(groups, false), null, 'another computer: no button at all');
  assert.equal(A.filledSignIn(groupRows([accounts[3]]), true), null, 'nobody to sign in: none');
  assert.match(page, /button\.kind === 'signin' && filled \? 'primary' : 'secondary'/, 'the others are secondary');
  assert.match(page, /reading, a\.name === filled\);/);
});

test('Auto mode is one row after the status line and before the providers, on the phone only', () => {
  assert.equal(A.autoRowWords({ enabled: true }), 'On: at a limit, the session goes on with the next provider');
  assert.equal(A.autoRowWords({ enabled: false }), 'Off: at a limit, the session waits and asks you');
  const paint = page.slice(page.indexOf('  function paint() {'), page.indexOf('  let shownOnce'));
  const [summary, row, groups] = [paint.indexOf("h('div.prov-summary'"), paint.indexOf('autoRow(auto,'), paint.indexOf('groups.map((g) =>')];
  assert.ok(summary > 0 && summary < row && row < groups, 'status line, Auto mode, providers');
  assert.match(page, /listRow\(\{ onclick: \(\) => showPart\('at-limit', \{ alive \}\), icon: 'zap', title: 'Auto mode'/, 'a tap brings the panel where it is changed');
  assert.match(css, /@media \(min-width: 900px\) \{ \.prov-autorow \{ display: none; \} \}/, 'wide, the panel is beside the list');
  // A change in the panel says itself in the row at once.
  assert.match(page, /\(a\) => \{ auto = a; paint\(\); store\.refresh\(\); \}/);
});
