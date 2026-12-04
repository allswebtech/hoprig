// PROVIDERS-33: a sheet belongs to the page it was opened on (web/lib.js openSheet). The browser's Back (or a
// link) that changes the address closes it with that page, for every sheet; a sheet opened right after the address
// was set stays, and a sheet kept for its own button (the token shown once) stays until that button.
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
    Object.assign(this, { tag, className: '', dataset: {}, style: {}, attrs: {}, children: [], listeners: {}, isConnected: true });
  }
  setAttribute(k, v) { this.attrs[k] = v; }
  getAttribute(k) { return this.attrs[k] ?? null; }
  addEventListener(k, fn) { (this.listeners[k] ||= []).push(fn); }
  dispatch(type, props = {}) {
    const e = { type, target: this, preventDefault() {}, ...props };
    for (const fn of this.listeners[type] || []) fn(e);
  }
  append(...nodes) { for (const n of nodes) this.children.push(n instanceof FakeNode ? n : new FakeText(String(n))); }
  replaceChildren(...nodes) {
    this.children = [];
    this.append(...nodes);
  }
  focus() { document.activeElement = this; }
  querySelector() { return null; }
  querySelectorAll() { return []; }
}
class FakeDialog extends FakeElement {
  constructor() {
    super('dialog');
    this.open = false;
    this.classList = { toggle() {} };
  }
  showModal() { this.open = true; }
  close() {
    if (!this.open) return;
    this.open = false;
    setTimeout(() => this.dispatch('close'), 0); // a browser reports a close a moment later
  }
}
globalThis.Node = FakeNode;
let dialog = null;
globalThis.document = {
  createElement: (t) => (t === 'dialog' ? (dialog = new FakeDialog()) : new FakeElement(t)),
  createElementNS: (ns, t) => new FakeElement(t),
  createTextNode: (t) => new FakeText(t),
  getElementById: () => null,
  addEventListener: () => {},
  visibilityState: 'visible',
  body: { append() {} },
  activeElement: null,
};
const heard = {};
globalThis.window = { addEventListener: (k, fn) => (heard[k] ||= []).push(fn), removeEventListener() {} };
globalThis.location = { hash: '#/providers', pathname: '/', search: '', protocol: 'http:', host: 'localhost', hostname: 'localhost', origin: 'http://localhost' };
/** The address changes, as the browser's Back or a link does it: the new hash at once, the event a moment later. */
const go = (hash) => {
  location.hash = hash;
  for (const fn of heard.hashchange || []) fn({ type: 'hashchange' });
};
const { openSheet } = await import('../../web/lib.js');
const tick = () => new Promise((r) => setTimeout(r, 5));

test('PROVIDERS-33: Back closes the sheet of the page that was shown, and forward brings no sheet back', async () => {
  go('#/providers');
  const add = openSheet({ title: 'Add provider', subtitle: 'Choose what you want to add' }, () => []);
  assert.equal(dialog.open, true);
  go('#/');
  assert.equal(dialog.open, false, 'closed with its page');
  assert.equal(await add, null, 'answered as its Close button would');
  go('#/providers');
  await tick();
  assert.equal(dialog.open, false, 'forward: the page without the sheet');
});

test('PROVIDERS-33: a sheet opened right after the address was set stays; a kept sheet stays until its button', async () => {
  location.hash = '#/work/plans'; // a press that goes to a page and opens a sheet there, in the same step
  let ended = false;
  let close;
  const plan = openSheet({ title: 'New plan' }, (c) => ((close = c), []));
  plan.then(() => (ended = true));
  go('#/work/plans');
  await tick();
  assert.equal(dialog.open, true, 'it belongs to the page now shown');
  assert.equal(ended, false);
  close('x');
  assert.equal(await plan, 'x');
  await tick();
  let closeKept;
  const kept = openSheet({ title: 'The token', keep: true }, (c) => ((closeKept = c), [new FakeText('hwt_...')]));
  go('#/');
  await tick();
  assert.equal(dialog.open, true, 'shown once: not lost unread');
  closeKept(true);
  assert.equal(await kept, true);
});
