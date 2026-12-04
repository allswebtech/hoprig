// ROOTUPD-4: on plain http to an address that is not this computer (a phone on the network address) the browser has no
// clipboard API, so web/lib.js copyText failed and about fifty copy buttons said "Select and copy it by hand" every
// time. It copies through a hidden text field there, as the session page's own copy did.
import assert from 'node:assert/strict';
import test from 'node:test';

const made = [];
class El {
  constructor(tag) {
    Object.assign(this, { tag, style: {}, attrs: {}, value: '', removed: false, focused: false, selected: false });
    made.push(this);
  }
  setAttribute(k, v) { this.attrs[k] = v; }
  focus() { this.focused = true; }
  select() { this.selected = true; }
  setSelectionRange() { this.selected = true; }
  remove() { this.removed = true; }
}
let copied = null;
let execWorks = true;
const body = { appended: [], append(n) { this.appended.push(n); } };
globalThis.document = {
  createElement: (t) => new El(t), createElementNS: (ns, t) => new El(t), createTextNode: (t) => ({ t }), getElementById: () => null, addEventListener: () => {},
  body, activeElement: null,
  execCommand: (c) => {
    if (c !== 'copy' || !execWorks) return false;
    const f = made.findLast((e) => e.tag === 'textarea' && e.selected && !e.removed);
    copied = f ? f.value : null;
    return !!f;
  },
};
globalThis.getSelection = () => ({ rangeCount: 0, removeAllRanges() {}, addRange() {} });
Object.defineProperty(globalThis, 'navigator', { value: {}, configurable: true, writable: true });

const { copyText } = await import('../../web/lib.js');

test('ROOTUPD-4: with no clipboard API copyText copies through a hidden field, which then goes', async () => {
  globalThis.navigator = {}; // plain http: navigator.clipboard is undefined
  copied = null;
  assert.equal(await copyText('http://192.0.2.5:7433/login#link=abc'), true);
  assert.equal(copied, 'http://192.0.2.5:7433/login#link=abc');
  const f = made.findLast((e) => e.tag === 'textarea');
  assert.equal(f.removed, true, 'the field is taken out again');
  assert.equal(f.attrs.readonly !== undefined || f.readOnly === true, true, 'read-only: no keyboard pops up on a phone');
});

test('ROOTUPD-4: a clipboard API that refuses falls back too; where neither works the answer is false', async () => {
  globalThis.navigator = { clipboard: { writeText: async () => { throw new Error('NotAllowedError'); } } };
  copied = null;
  assert.equal(await copyText('one'), true);
  assert.equal(copied, 'one');
  execWorks = false;
  assert.equal(await copyText('two'), false);
  execWorks = true;
  let got = null;
  globalThis.navigator = { clipboard: { writeText: async (t) => { got = t; } } };
  assert.equal(await copyText('three'), true);
  assert.equal(got, 'three', 'the clipboard API first where there is one');
});
