// P6 of the round of 16 Dec 2026 (walk F47): on the TRouteAI page the Set up button was 720 px wide, unlike every
// other button, and while it set up the heading still said "TRouteAI is not set up on this computer" above "Waiting
// until TRouteAI is ready…". The heading now follows the state, and the button has the normal width.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

const page = fs.readFileSync(new URL('../../web/trouteaipage.js', import.meta.url), 'utf8');
const part = page.slice(page.indexOf('function setupPart('), page.indexOf('export function trouteaiPage('));

test('P6: the heading says Setting up while the set-up runs, and not set up again when it failed', () => {
  assert.match(page, /export const SETTING_UP = 'Setting up TRouteAI on this computer…';/);
  assert.match(page, /export const NOT_SET_UP = 'TRouteAI is not set up on this computer\.';/);
  const follow = part.slice(part.indexOf('async function follow('));
  assert.ok(follow.indexOf('say(SETTING_UP)') > -1 && follow.indexOf('say(SETTING_UP)') < follow.indexOf('for (;;)'), 'said as the following starts, before the first wait');
  assert.match(part, /const idle = \(failed = null\) => \(say\(NOT_SET_UP\),/, 'a failed or a not started set-up says not set up');
  // Both pages that hold a set-up hand their heading in: a fresh one and one found running after a reload.
  const load = page.slice(page.indexOf('export function trouteaiPage('));
  assert.equal((load.match(/setupPart\(\{[^}]*head \}\)/g) || []).length, 2);
  assert.match(load, /const head = h\('p\.tr-state-text', SETTING_UP\);/, 'a set-up found running starts with the running words');
});

test('P6: Set up has the normal width of a button', () => {
  assert.match(part, /btn\('primary', \{ icon: 'play', label: failed \? 'Set up again' : label,/);
  assert.doesNotMatch(part, /btn\('primary block'/);
});

test('P6: the set-up part is a grid, so its button is told to keep its own width', () => {
  const css = fs.readFileSync(new URL('../../web/page-gatewaymanage.css', import.meta.url), 'utf8');
  assert.match(css, /^\.tr-setup \{ display: grid;/m);
  assert.match(css, /^\.tr-setup > \.btn \{ justify-self: start; \}/m);
});
