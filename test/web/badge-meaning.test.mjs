// A5 and A10: one "Needs you" number (Home's, in the menu and the phone bar); the other numbers say their own thing in
// a neutral colour; More's number is the sum of its rows, and each row shows its own.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { texts } from '../chat/fakedom.mjs';

globalThis.window = globalThis.window || { addEventListener() {}, removeEventListener() {}, dispatchEvent() {} };
globalThis.location = { hash: '#/', pathname: '/', protocol: 'http:', hostname: 'localhost', origin: 'http://localhost', href: '' };
globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
globalThis.matchMedia = () => ({ matches: false, addEventListener() {} });
globalThis.window.dispatchEvent ||= () => true;
const { navBadge, needsCount, pageBadgeLabel } = await import('../../web/shell.js');

test('the demo badges read as three different sentences', () => {
  const said = [pageBadgeLabel('home', 2), pageBadgeLabel('operator', 13), pageBadgeLabel('connectors', 1), pageBadgeLabel('tia', 1)];
  assert.deepEqual(said, ['2 things need you', '13 to look at', '1 to fix', '1 to look at']); // Connectors counts its Needs you rows: a sign-in, a key, a failure or a yes
  assert.equal(new Set(said.map((x) => x.replace(/^\d+ /, ''))).size, 3);
});

test('only Home has the warm colour; every other number is neutral', () => {
  assert.ok(!navBadge('home', 2).className.split(' ').includes('soft'));
  for (const id of ['operator', 'connectors', 'tia', 'more']) assert.ok(navBadge(id, 1).className.split(' ').includes('soft'), id);
  assert.equal(texts(navBadge('home', 2)).join(''), '2');
  assert.equal(navBadge('home', 0), null);
});

test('Home number: the sessions of every computer that need you', () => {
  const all = [
    { sessions: [{ status: 'attention', kind: 'claude' }, { status: 'working', kind: 'claude' }, { status: 'waiting', kind: 'claude', limit: {} }] },
    { sessions: [{ status: 'waiting', kind: 'claude', lastMessage: 'x' }, { status: 'waiting', kind: 'claude', startFailed: true }] },
  ];
  assert.equal(needsCount(all), 3);
});

test('More: each row its own number in its own words, drawn again when they change; the intro in one line', () => {
  const src = fs.readFileSync(new URL('../../web/app.js', import.meta.url), 'utf8');
  assert.match(src, /intro: 'Everything that is not in the bar below\.'/);
  assert.match(src, /h\('span\.badge\.soft', \{ 'aria-label': pageBadgeLabel\(p\.id, p\.count\) \}/);
  assert.match(src, /window\.addEventListener\('nav-changed', paint\);\n  return \(\) => window\.removeEventListener\('nav-changed', paint\);/);
  const shell = fs.readFileSync(new URL('../../web/shell.js', import.meta.url), 'utf8');
  assert.match(shell, /const waiting = rest\.reduce\(\(n, p\) => n \+ p\.count, 0\);/);
});
