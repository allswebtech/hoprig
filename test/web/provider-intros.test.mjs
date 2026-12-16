// P10 (F13, R-21): Providers has a sentence under its title like every main page, and the gateway page says in one
// sentence what a gateway is and why. The words are the closed list's own, word for word.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import '../chat/fakedom.mjs';

globalThis.location = { hash: '#/providers', pathname: '/', protocol: 'http:', hostname: 'localhost', origin: 'http://localhost', href: '' };
globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
globalThis.matchMedia = () => ({ matches: false, addEventListener() {} });

const read = (f) => fs.readFileSync(new URL(`../../web/${f}`, import.meta.url), 'utf8');

test('Providers: the intro under the title says what is on the page', async () => {
  const A = await import('../../web/accounts.js');
  assert.equal(A.PROVIDERS_INTRO, 'The AI accounts, keys and gateways your sessions run on.');
  const page = read('accounts.js');
  const list = page.slice(page.indexOf('function viewAccounts'));
  assert.match(list, /frame\(\{\n\s+title: 'Providers',\n\s+intro: PROVIDERS_INTRO,/, 'the list page draws it');
});

test('the gateway page: one sentence on what a gateway is and why, in place of the old one', () => {
  const src = read('trouteaipage.js');
  assert.match(src, /export const GATEWAY_INTRO = 'One address on this computer that passes sessions to other AI providers, so a limit or a phone still works\.';/);
  assert.match(src, /frame\(\{ title: 'TRouteAI', intro: GATEWAY_INTRO,/);
  assert.doesNotMatch(src, /Lets your coding tools use other AI providers\./, 'one sentence, not two');
});
