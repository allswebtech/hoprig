// Settings → Tia's cap card (web/tia.js spentWords): what is counted and why, that it stays counted until the day
// ends, and what he can do (zero is "$0", as the page's money() writes it). Never "held for work under way" when nothing is under way.
import assert from 'node:assert/strict';
import test from 'node:test';

class FakeNode {}
class FakeElement extends FakeNode {
  constructor(tag) {
    super();
    Object.assign(this, { tag, className: '', dataset: {}, style: {}, attrs: {}, children: [] });
  }
  setAttribute(k, v) {
    this.attrs[k] = v;
  }
  addEventListener() {}
  append(...n) {
    this.children.push(...n);
  }
  replaceChildren(...n) {
    this.children = n;
  }
}
globalThis.Node = FakeNode;
globalThis.document ??= {
  createElement: (t) => new FakeElement(t),
  createElementNS: (ns, t) => new FakeElement(t),
  createTextNode: (t) => ({ text: t }),
  getElementById: () => null,
  addEventListener: () => {},
  visibilityState: 'visible',
};


const tia = await import('../../web/tia.js');

test('TIAACTS-20: a card that ran out says so in the chat, and its chip says it ran out', () => {
  assert.equal(tia.ranOutWords('start_chat', 'Start a chat in app on Key K?'), 'Not answered in 10 minutes: nothing was started. Tia asked: Start a chat in app on Key K?');
  assert.equal(tia.ranOutWords('manage_automation', null), 'Not answered in 10 minutes: nothing was done.');
  assert.equal(tia.RAN_OUT_CHIP, 'Waited for your OK: ran out');
});
