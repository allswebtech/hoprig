// LBL-52: the page of a provider whose gateway holds no account that is turned on said "Needs an account in TRouteAI"
// and right under it "No usage figures yet: they appear after the first answer on this provider", as if an answer would
// come. It says now why no answer comes and where an account is added.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

class FakeNode {}
class FakeElement extends FakeNode {
  constructor(t) {
    super();
    Object.assign(this, { tag: t, className: '', dataset: {}, style: {}, attrs: {}, children: [] });
  }
  setAttribute(k, v) { this.attrs[k] = v; }
  addEventListener() {}
  append(...n) { this.children.push(...n); }
  replaceChildren(...n) { this.children = n; }
}
globalThis.Node = FakeNode;
globalThis.document = { createElement: (t) => new FakeElement(t), createElementNS: (ns, t) => new FakeElement(t), createTextNode: (t) => ({ text: t }), getElementById: () => null, addEventListener: () => {}, visibilityState: 'visible' };

const A = await import('../../web/accounts.js');
const via = (more) => ({ name: 'viagw', label: 'OpenAI via TRouteAI', kind: 'api', viaGateway: { id: 'trouteai', title: 'TRouteAI' }, ...more });

test('LBL-52: a provider whose gateway needs an account says so and where to add one, not "No usage figures yet"', () => {
  const w = A.noFiguresWords(via({ gatewayNeeds: 'account' }));
  assert.equal(w, 'TRouteAI holds no account that is turned on, so this provider gets no answer. Add an account on the TRouteAI page.');
  assert.doesNotMatch(w, /No usage figures/);
});

test('LBL-52: a gateway that is not installed says that, with where it is set up', () => {
  assert.equal(A.noFiguresWords(via({ gatewayNeeds: 'install' })), 'TRouteAI is not installed, so this provider gets no answer. Set it up on the TRouteAI page.');
});

test('LBL-52: a provider that can answer keeps the line it had', () => {
  assert.equal(A.noFiguresWords(via({})), 'No usage figures yet: they appear after the first answer on this provider.');
  assert.equal(A.noFiguresWords({ kind: 'subscription' }), 'No usage figures yet: they appear after the first answer on this provider.');
});

test('LBL-52: the page shows that line with the press that opens the gateway page', () => {
  const s = fs.readFileSync(path.resolve('web/accounts.js'), 'utf8');
  const page = s.slice(s.indexOf('const statePanel = panel('), s.indexOf('// Where each press stands'));
  assert.match(page, /a\.gatewayNeeds && a\.viaGateway\s*\? h\('div\.banner\.warn\.mbanner', icon\('alert', \{ size: 18 \}\), h\('span', noFiguresWords\(a\)\)/);
  assert.match(page, /label: a\.gatewayNeeds === 'install' \? `Set up \$\{a\.viaGateway\.title\}` : 'Add an account'/);
  assert.doesNotMatch(page, /'No usage figures yet/, 'the sentence lives in noFiguresWords only');
});
