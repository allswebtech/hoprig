// The move card repaints now and then; an open sheet (the Undo sheet on the old hub, Move it back on the new one) must
// survive that repaint, or the owner can never type and press (second real run).
import assert from 'node:assert/strict';
import test from 'node:test';

class FakeNode {}
class FakeText extends FakeNode {
  constructor(t) {
    super();
    this.text = t;
  }
}
class FakeElement extends FakeNode {
  constructor(tag) {
    super();
    Object.assign(this, { tag, className: '', dataset: {}, style: {}, attrs: {}, children: [], on: {} });
  }
  setAttribute(k, v) {
    this.attrs[k] = v;
  }
  removeAttribute(k) {
    delete this.attrs[k];
  }
  getAttribute(k) {
    return this.attrs[k] ?? null;
  }
  addEventListener(k, fn) {
    (this.on[k] ||= []).push(fn);
  }
  append(...nodes) {
    for (const n of nodes) this.children.push(n instanceof FakeNode ? n : new FakeText(String(n)));
  }
  replaceChildren(...nodes) {
    this.children = [];
    this.append(...nodes);
  }
}
globalThis.Node ??= FakeNode;
globalThis.document ??= { createElement: (t) => new FakeElement(t), createElementNS: (ns, t) => new FakeElement(t), createTextNode: (t) => new FakeText(t), getElementById: () => null, addEventListener: () => {}, visibilityState: 'visible' };
globalThis.location ??= { hostname: '127.0.0.1', pathname: '/', hash: '', origin: 'http://127.0.0.1' };
const state = { hub: false, label: 'alpha', moved: { label: 'gamma', at: 1, words: 'Hoprig moved to gamma.' }, undo: { phase: null, daysLeft: 6, words: null }, incoming: null, follow: 0 };
globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => state, headers: { get: () => null } });
const timers = [];
globalThis.setTimeout = (fn) => (timers.push(fn), timers.length);
globalThis.clearTimeout = () => {};

const texts = (n) => (n instanceof FakeText ? [n.text] : (n.children || []).flatMap(texts));
const all = (n) => (n instanceof FakeElement ? [n, ...n.children.flatMap(all)] : []);
const settle = () => new Promise((r) => setImmediate(r));
const { moveCard } = await import('../../web/move.js');

test('an open Undo sheet survives the repaint of the card', async () => {
  const card = moveCard();
  await settle();
  const undo = all(card.el).find((e) => e.tag === 'button' && texts(e).some((t) => t.startsWith('Undo (')));
  assert.ok(undo, 'the Undo button is drawn');
  undo.on.click[0]({ preventDefault() {} });
  await settle();
  assert.ok(texts(card.el).includes('Undo the move to gamma?'), 'the sheet is open');
  for (const fn of timers.splice(0)) fn();
  await settle();
  await settle();
  assert.ok(texts(card.el).includes('Undo the move to gamma?'), 'the sheet is still open after the repaint');
  card.stop();
});
