// The one line of the Computers page about a move of Hoprig: nothing at all unless a computer has not followed yet.
import assert from 'node:assert/strict';
import test from 'node:test';

class FakeNode {}
class FakeElement extends FakeNode {
  constructor(tag) {
    super();
    Object.assign(this, { tag, className: '', dataset: {}, style: {}, children: [] });
  }
  setAttribute() {}
  addEventListener() {}
  append(...n) {
    this.children.push(...n);
  }
  replaceChildren(...n) {
    this.children = n;
  }
}
globalThis.Node ??= FakeNode;
globalThis.document ??= { createElement: (t) => new FakeElement(t), createElementNS: (ns, t) => new FakeElement(t), createTextNode: (t) => t, getElementById: () => null, addEventListener: () => {}, visibilityState: 'visible' };

const { followLine } = await import('../../web/computers.js');
const text = (n) => (typeof n === 'string' ? n : n && n.children ? n.children.map(text).join(' ') : '');

test('no line while nothing waits: no state, an empty state, or only a state of a stopped move', () => {
  assert.equal(followLine(null, () => {}), null);
  assert.equal(followLine({ waiting: [], expecting: [], moved: null, stopped: false }, () => {}), null);
  assert.equal(followLine({ waiting: [], expecting: [], moved: { label: 'nova' }, stopped: true }, () => {}), null);
});

test('the old hub: how many have not followed, to keep it on, and a Stop; the new hub: who it waits for', () => {
  const old = followLine({ waiting: [{ name: 'a', label: 'beta', state: 'offline' }], expecting: [], moved: { label: 'nova' }, stopped: false }, () => {});
  assert.match(text(old), /1 computer has not followed nova yet: keep this computer on until it does\./);
  assert.match(text(old), /Stop/);
  const two = followLine({ waiting: [{}, {}], expecting: [], moved: { label: 'nova' }, stopped: false }, () => {});
  assert.match(text(two), /2 computers have not followed nova yet: keep this computer on until they do\./);
  const novaSide = followLine({ waiting: [], expecting: [{ label: 'beta' }, { label: 'gamma' }], moved: null, stopped: false }, () => {});
  assert.match(text(novaSide), /Waiting for 2 computers to follow this one: beta, gamma\./);
  assert.doesNotMatch(text(novaSide), /Stop/);
});
