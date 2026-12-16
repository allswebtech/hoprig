// Providers, the panel of the limit rule: while the switch is on, ONE choice of two (Hoprig chooses / My order), under it
// ONE sentence that says why the provider in use was chosen; the order stays below it, nothing else is new.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

class FakeNode {}
class FakeText extends FakeNode {
  constructor(t) {
    super();
    this.text = t;
  }
}
class FakeElement extends FakeNode {
  constructor(t) {
    super();
    Object.assign(this, { tag: t, className: '', dataset: {}, style: {}, attrs: {}, children: [], listeners: {} });
  }
  setAttribute(k, v) { this.attrs[k] = v; }
  addEventListener(k, fn) { this.listeners[k] = fn; }
  append(...n) { for (const x of n) this.children.push(x instanceof FakeNode ? x : new FakeText(String(x))); }
  replaceChildren(...n) { this.children = []; this.append(...n); }
}
globalThis.Node = FakeNode;
globalThis.document = { createElement: (t) => new FakeElement(t), createElementNS: (ns, t) => new FakeElement(t), createTextNode: (t) => new FakeText(t), getElementById: () => null, addEventListener: () => {}, visibilityState: 'visible' };
const texts = (n) => (n instanceof FakeText ? [n.text] : n.children.flatMap(texts));
const find = (n, f, out = []) => { if (n instanceof FakeElement) { if (f(n)) out.push(n); n.children.forEach((c) => find(c, f, out)); } return out; };

const A = await import('../../web/accounts.js');

test('the block is two choices side by side and one sentence, in this order, with the saved one on', () => {
  const picked = [];
  const b = A.autoModeBlock('chooses', 'Plan B: 80% of the 5-hour limit left, week 60% left until Tue.', (v) => picked.push(v));
  assert.deepEqual(picked, []);
  const radios = find(b, (n) => n.tag === 'input');
  assert.equal(radios.length, 2);
  assert.deepEqual(find(b, (n) => /radiocard-title/.test(n.className)).map((n) => texts(n).join('')), ['Hoprig chooses', 'My order']);
  assert.equal(find(b, (n) => /radiocard-sub/.test(n.className)).length, 2, 'one line under each choice (PROVIDERS-15)');
  assert.equal(find(b, (n) => /\bon\b/.test(n.className) && /radiocard/.test(n.className)).length, 1);
  const why = find(b, (n) => /mode-why/.test(n.className));
  assert.equal(why.length, 1, 'one sentence');
  assert.equal(texts(why[0]).join(''), 'Plan B: 80% of the 5-hour limit left, week 60% left until Tue.');
});

test('no sentence when there is none to say (no order yet); the choices stay', () => {
  const b = A.autoModeBlock('order', '', () => {});
  assert.equal(find(b, (n) => /mode-why/.test(n.className)).length, 0);
  assert.equal(find(b, (n) => /radiocard-title/.test(n.className)).length, 2);
});

test('limitBody puts the block only while the switch is on, before the order, and saves the mode through the same call', () => {
  const s = fs.readFileSync(new URL('../../web/accounts.js', import.meta.url), 'utf8');
  const body = s.slice(s.indexOf('function limitBody'), s.indexOf('/** Advanced: sessions'));
  const on = body.slice(body.indexOf("choice === 'carry' ? ["));
  assert.ok(on.indexOf('autoModeBlock(') >= 0 && on.indexOf('autoModeBlock(') < on.indexOf("'Order of providers'"), 'the choice and its sentence come before the order');
  assert.match(body, /save\(\{ mode: v \}\)/);
  assert.match(body, /autoWhy/);
  assert.match(body, /Hoprig chooses at the start of work, when a session has paused, and before a limit at the end of a reply, so that the cache is kept\./);
  assert.match(body, /auto\.mode === 'order' \? h\('li', 'Providers lower in the order are used only while the ones above are at their limit\.'\) : null/, 'a line about the order only where the order decides');
  assert.match(body, /fold\('auto-how', 'How it works'/, 'the fold is still one fold');
  assert.match(body, /fold\('limit-advanced', 'Advanced', fixedPanel\(auto, save\)\)/);
  assert.match(body, /toggle\('Also use pay-per-use providers'/, 'no control removed');
});

test('P7: the two choices are stacked, each the full width, and the sentence wraps', () => {
  const css = fs.readFileSync(new URL('../../web/page-providers.css', import.meta.url), 'utf8');
  assert.match(css, /\.modechoice \.radiocards \{ grid-template-columns: 1fr; \}/);
  assert.doesNotMatch(css, /\.modechoice \.radiocards \{ grid-template-columns: 1fr 1fr; \}/, 'no longer side by side');
  assert.match(css, /\.mode-why \{[^}]*overflow-wrap: anywhere/);
});
