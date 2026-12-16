// P8 (F46): TRouteAI is set up in one place, its own page (#/providers/trouteai). The Add provider entry and
// Settings → Add-ons lead there instead of running set-ups of their own; nothing is removed, they become links.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

const read = (f) => fs.readFileSync(new URL(`../../web/${f}`, import.meta.url), 'utf8');

test('the page address is one constant, and the page itself holds the set-up', () => {
  assert.match(read('trouteai.js'), /export const SHIPPED_ID = 'trouteai';\nexport const SHIPPED_PAGE = `#\/providers\/\$\{SHIPPED_ID\}`;/);
  const page = read('trouteaipage.js');
  assert.match(page, /function setupPart\(/, 'Set up TRouteAI is on its page');
  assert.match(read('accounts.js'), /if \(sub === 'trouteai'\) return viewTrouteai\(/, 'the address opens it');
});

test('Add provider: Other providers through TRouteAI leads to the page; pasting a key stays', () => {
  const acc = read('accounts.js');
  const door = acc.slice(acc.indexOf('      if (g.setup) {'), acc.indexOf('      return pasteKey(g, signedIn, again, missing, job, run);'));
  assert.match(door, /btn\('primary block', \{ icon: 'chevronRight', label: `Set up \$\{g\.title\} on its page`, onclick: \(\) => \{ close\(\); location\.hash = link\(SHIPPED_PAGE\); \} \}\)/);
  assert.match(door, /'Paste a key you made yourself instead', onclick: \(\) => pasteKey\(/, 'the other way is kept');
  assert.doesNotMatch(acc, /setupBlock/, 'no set-up flow of its own');
  assert.doesNotMatch(read('gateways.js'), /export function setupBlock/, 'the second set-up flow is gone with its last door');
});

test('Settings → Add-ons: on this computer TRouteAI Install and Set up as a provider lead to the page', () => {
  const src = read('addons.js');
  assert.match(src, /const own = here && a\.id === SHIPPED_ID && !a\.defined;/, 'only the shipped one, only on this computer');
  assert.match(src, /h\('a\.btn\.small\.secondary', \{ href: link\(SHIPPED_PAGE\),/);
  assert.match(src, /\? \(own \? toPage\(`Set up \$\{a\.title\}`\) : install\(\)\) : null,/, 'Install becomes the link; another gateway keeps Install');
  assert.match(src, /href: link\(own \? SHIPPED_PAGE : '#\/providers'\)/, 'Set up as a provider leads to the page too');
  assert.match(src, /a\.running \? b\('stop', 'Stop', 'stop'\) : null,/, 'Stop stays');
  assert.match(src, /b\('refresh', 'Update', 'update'\)/, 'Update stays');
});
