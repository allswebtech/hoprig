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

test('PROVIDERS-10: the Refresh sentence and button only where Refresh asks a subscription', () => {
  assert.equal(W.readLine(true, null, [{ kind: 'api' }]), '', 'only a key: nothing to say');
  assert.equal(W.readLine(true, null, [{ kind: 'api' }, { kind: 'subscription', signedIn: true }]), 'Refresh asks each subscription one small question and uses a very small part of its limit');
  assert.match(page, /here && subs \? h\('button\.btn\.small\.secondary\.prov-refresh'/);
});

test('PROVIDERS-10: a row says its kind only when its name does not say it already', () => {
  assert.equal(A.rowPlan({ kind: 'api', label: 'Claude API' }), null);
  assert.equal(A.rowPlan({ kind: 'api', label: 'Claude API 2' }), null);
  assert.equal(A.rowPlan({ kind: 'api', label: 'Work key' }), 'API');
  assert.equal(A.rowPlan({ kind: 'openai', label: 'OpenAI API' }), null);
  assert.equal(A.rowPlan({ kind: 'subscription', plan: 'max', label: 'Claude subscription' }), 'Max');
  assert.match(page, /const plan = rowPlan\(a\);/);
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
