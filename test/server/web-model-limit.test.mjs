// A provider at the limit of ONE model is shown as one that can work, with the model named: "Fable at its limit · back
// … · other models free" on the Providers page, Home and the terminal menu; never in the group at a limit. A limit of
// the whole provider is shown as before.
import assert from 'node:assert/strict';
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
globalThis.document ??= { createElement: (t) => new FakeElement(t), createElementNS: (ns, t) => new FakeElement(t), createTextNode: (t) => ({ text: t }), getElementById: () => null, addEventListener: () => {}, visibilityState: 'visible' };

const { limitModels, profileState } = await import('../../web/lib.js');
const W = await import('../../web/providerwords.js');
const { accountsLine } = await import('../../web/home.js');
const { groupOf } = await import('../../src/mainmenu/facts.mjs');
const { stateWords } = await import('../../src/mainmenu/entries.mjs');

const H = 3600_000;
const sub = (o) => ({ name: 'sub2', label: 'Max 2', kind: 'subscription', signedIn: true, ...o });
const fable = (until) => ({ until, exact: true, reason: 'chat', text: "You've hit your Fable limit · resets Dec 18, 4:30am", model: 'fable' });

test('the Providers page: a Fable limit can work, names the model and when it is back; a whole limit is at a limit', () => {
  const p = sub({ limited: fable(Date.now() + 40 * H), usage: { week: { pct: 50 } } });
  const s = profileState(p);
  assert.equal(s.key, 'free');
  assert.match(s.text, /^Fable at its limit · back .+ · other models free$/);
  assert.equal(W.groupOf(p), 'work');
  assert.equal(profileState({ ...p, inUse: 2 }).key, 'inuse');
  assert.equal(limitModels({ model: 'fable,opus' }), 'Fable and Opus');
  assert.match(profileState(sub({ limited: { ...fable(Date.now() + H), model: 'fable,opus' } })).text, /^Fable and Opus at their limits · /);
  const whole = sub({ limited: { until: Date.now() + H, exact: true, reason: 'chat', text: "You've hit your 5-hour limit" } });
  assert.equal(profileState(whole).key, 'limit');
  assert.equal(W.groupOf(whole), 'limit');
});

test('Home: a Fable limit says the other models are free and offers no other provider', () => {
  const free = { name: 'sub', label: 'Max', kind: 'subscription', signedIn: true };
  const one = accountsLine([{ machine: null, profiles: [sub({ limited: fable(Date.now() + 40 * H) }), free] }], false);
  assert.equal(one.lines.length, 1);
  assert.match(one.text, /^Max 2: Fable is at its limit, free .+\. Other models are free\.$/);
  const two = accountsLine([{ machine: null, profiles: [sub({ limited: fable(Date.now() + 40 * H) }), { ...free, limited: { until: Date.now() + H, reason: 'chat' } }, { name: 'k', label: 'Kimi', kind: 'api' }] }], false);
  assert.match(two.text, /Max 2 · Fable at its limit · free .+ · other models free\./);
  assert.match(two.text, /Max · at its limit · free [^.]+\. Sessions can go on with Kimi/);
});

test('the terminal menu: a Fable limit can work, with the model and its end', () => {
  const p = sub({ limited: fable(Date.now() + 40 * H) });
  assert.equal(groupOf(p), 'work');
  assert.equal(stateWords({ state: 'work', only: 'Fable', back: 'Thu 04:30', about: false }), 'can work, Fable at a limit until Thu 04:30');
  assert.equal(groupOf(sub({ limited: { until: Date.now() + H, reason: 'chat' } })), 'limit');
});
