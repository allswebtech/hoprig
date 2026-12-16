// The Providers page after the walk of 2 Dec 2026: the back line names where it goes (PROVIDERS-4), Refresh only where
// it asks something (PROVIDERS-10), a row's name said once (PROVIDERS-10), one line per Auto mode choice (PROVIDERS-15),
// and Auto mode's own parts only once it is chosen, each saved at once (PROVIDERS-11).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { FakeElement, FakeText } from '../chat/fakedom.mjs';

globalThis.location = { hash: '#/providers', pathname: '/', protocol: 'http:', hostname: 'localhost', origin: 'http://localhost', href: '' };
globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
globalThis.matchMedia = () => ({ matches: false, addEventListener() {} });

const A = await import('../../web/accounts.js');
const W = await import('../../web/providerwords.js');
const page = fs.readFileSync(new URL('../../web/accounts.js', import.meta.url), 'utf8');
const texts = (n) => (n instanceof FakeText ? [n.text] : n instanceof FakeElement ? n.children.flatMap(texts) : []);
const find = (n, f, out = []) => { if (n instanceof FakeElement) { if (f(n)) out.push(n); n.children.forEach((c) => find(c, f, out)); } return out; };
const limitBody = page.slice(page.indexOf('function limitBody'), page.indexOf('/** Advanced: sessions'));

test('PROVIDERS-4: the back line of Add provider says it goes back to all the choices', () => {
  assert.match(page, /h\('span', 'All choices'\)\);/);
  assert.doesNotMatch(page, /'Other ways'/);
});

test('PROVIDERS-10: the Refresh sentence and button only where Refresh asks a Claude plan', () => {
  assert.equal(W.readLine(true, null, [{ kind: 'api' }]), '', 'only a key: nothing to say');
  assert.equal(W.readLine(true, null, [{ kind: 'api' }, { kind: 'subscription', signedIn: true }]), 'Refresh asks each Claude plan one small question and uses a very small part of its limit');
  assert.match(page, /here && subs \? h\('button\.btn\.small\.secondary\.prov-refresh'/);
});

test('PROVIDERS-10, P3 (R-05): every row says Plan or Pay per use after its name; plan name and kind on line two, said once', () => {
  assert.equal(A.rowPlan({ kind: 'api', label: 'Claude API', paid: true }), 'Pay per use');
  assert.equal(A.rowPlan({ kind: 'api', label: 'Work key' }), 'Pay per use', 'a key of an older computer: the safe side');
  assert.equal(A.rowPlan({ kind: 'openai', label: 'OpenAI API', paid: true }), 'Pay per use');
  assert.equal(A.rowPlan({ kind: 'subscription', plan: 'max', label: 'Claude subscription' }), 'Plan');
  assert.equal(A.rowPlan({ kind: 'login', paid: true, label: 'Console' }), 'Pay per use', 'a Console sign-in is never a plan');
  assert.equal(A.rowPlan({ kind: 'subscription', label: 'Team plan' }), null, 'the name says it already');
  assert.deepEqual(A.kindWords({ kind: 'subscription', plan: 'max', label: 'Claude subscription' }), ['Max', 'sign-in']);
  assert.deepEqual(A.kindWords({ kind: 'subscription', plan: 'max', label: 'Claude Max 3' }), ['sign-in'], 'Max is in the name');
  assert.deepEqual(A.kindWords({ kind: 'login', paid: true, label: 'Console' }), ['sign-in', 'Console account']);
  assert.deepEqual(A.kindWords({ kind: 'api', label: 'Claude API', paid: true }), ['key']);
  assert.deepEqual(A.kindWords({ kind: 'api', label: 'Gemini', viaGateway: { id: 'trouteai', title: 'TRouteAI' } }), ['gateway', 'TRouteAI']);
  assert.deepEqual(A.kindWords({ kind: 'api', label: 'Work key', paid: true }), [], 'key is in the name');
  assert.match(page, /const plan = rowPlan\(a\);/);
  assert.match(page, /kindLine\(a\) \? h\('span\.row-sub\.acct-kind', kindLine\(a\)\) : null,\n\s+h\('span\.row-sub\.state'/, 'line two, above the state');
});

test('P3 (R-05): Add provider asks for the key first; the address and the gateway details sit under Advanced', () => {
  const form = page.slice(page.indexOf('function apiForm('), page.indexOf('function modelStep('));
  assert.match(form, /warnRow, keyRow,\n\s+h\('details\.adv', h\('summary', 'Advanced'\), addrRow, more, field\('Short name'/);
  assert.doesNotMatch(form, /\[addrRow, warnRow, keyRow\]|\[keyRow, addrRow, warnRow\]/, 'the address is not in the open form');
  const paste = page.slice(page.indexOf('function pasteKey('), page.indexOf('// Signing an existing provider in again'));
  assert.doesNotMatch(paste, /h\('span\.hint\.mono', pcUrl\)/, 'the gateway page address is not beside its button');
  assert.match(paste, /more: h\('div',\n\s+pcUrl \? h\('p\.hint', `\$\{g\.title\}'s page: `, h\('span\.mono', pcUrl\)\) : null,/);
});

test('PROVIDERS-15: each of the two choices says in one line what it does', () => {
  const b = A.autoModeBlock('chooses', 'Claude API: first in your order.', () => {});
  assert.deepEqual(find(b, (n) => /radiocard-sub/.test(n.className)).map((n) => texts(n).join('')),
    ['Most limit left first, then your order; pay-per-use last', 'The first in the order below that can work']);
});

test('PROVIDERS-11: How it works and Advanced only once Carry on is chosen; no Save button, no Tia in it', () => {
  const carry = limitBody.slice(limitBody.indexOf("choice === 'carry' ? ["));
  assert.ok(limitBody.indexOf("choice === 'carry' ? [") > 0);
  for (const w of ["fold('auto-how', 'How it works'", "fold('limit-advanced', 'Advanced', fixedPanel(auto, save))"]) {
    assert.ok(carry.includes(w), w);
    assert.equal(limitBody.indexOf(w), limitBody.lastIndexOf(w), `${w} once`);
  }
  const fixed = page.slice(page.indexOf('/** Advanced: sessions'), page.indexOf('// What a provider is in one word'));
  assert.doesNotMatch(fixed, /saveBar\(/, 'one way of saving');
  assert.match(fixed, /save\(\{ returnToPreferred: v \}\)/);
  assert.match(fixed, /save\(\{ prompt: v \}\)/);
  assert.doesNotMatch(limitBody, /Tia starts an OpenCode session/);
  assert.doesNotMatch(limitBody, /An API key straight to Anthropic costs money for every use/, 'the pay-per-use switch says it');
  assert.match(limitBody, /Auto mode works with Claude Code only: a session of another coding tool is never moved\./);
});

test('the docs say where Refresh and Auto mode\'s parts show', () => {
  const doc = fs.readFileSync(new URL('../../docs/PROVIDERS.md', import.meta.url), 'utf8').replace(/\s+/g, ' ');
  assert.ok(doc.includes('**Refresh** (where there is a subscription) to read the limits again'));
  assert.ok(doc.includes('**Carry on with the next provider** and, once that is chosen, how it works, **Hoprig chooses** or **My order** (each says in one line what it does), the order of the providers and, under **Advanced**, the rest.'));
});
