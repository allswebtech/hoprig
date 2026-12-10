// A long one-line message of the owner (web/chat/timeline.js userBubble) is measured when its width changes, by a
// ResizeObserver. That watch ends once the bubble folds or leaves the page: before, every such bubble kept its
// observer for as long as the page lived.
import assert from 'node:assert/strict';
import test from 'node:test';
import { byClass } from './fakedom.mjs';

globalThis.window = globalThis.window || { addEventListener() {} };
const frames = [];
globalThis.requestAnimationFrame = (fn) => frames.push(fn);
const watches = [];
globalThis.ResizeObserver = class {
  constructor(cb) {
    this.cb = cb;
    this.on = false;
    watches.push(this);
  }
  observe(el) {
    this.el = el;
    this.on = true;
  }
  disconnect() {
    this.on = false;
  }
};
const { createTimeline } = await import('../../web/chat/timeline.js');

const draw = (text) => {
  const scroll = new (document.createElement('div').constructor)('div');
  Object.assign(scroll, { scrollHeight: 0, scrollTop: 0, clientHeight: 0 });
  const tl = createTimeline({ scroll, A: '/x', cwd: () => '/p', canRewind: () => false, rewind() {}, who: () => 'Claude' });
  tl.apply({ reset: true, events: [{ kind: 'user', text, messageId: 'm1', attachments: [], i: 0 }], next: 1 });
  document.body.append(tl.el);
  const body = byClass(tl.el, 'chat-usertext')[0];
  return { tl, body, watch: watches.find((w) => w.el === body) };
};
const LONG = 'a made-up sentence that wraps on a narrow screen '.repeat(6);

test('the watch ends when the bubble folds', () => {
  const { tl, body, watch } = draw(LONG);
  assert.ok(watch && watch.on, 'a long line is watched');
  Object.assign(body, { clientWidth: 300, scrollHeight: 400, clientHeight: 160 });
  watch.cb();
  assert.equal(byClass(tl.el, 'chat-more').length, 1, 'it folds');
  assert.equal(watch.on, false);
  tl.el.remove();
});

test('the watch goes on while the bubble fits and ends when it leaves the page', () => {
  const { tl, body, watch } = draw(LONG);
  Object.assign(body, { clientWidth: 900, scrollHeight: 100, clientHeight: 160 });
  watch.cb();
  assert.equal(byClass(tl.el, 'chat-more').length, 0, 'it fits');
  watch.cb();
  assert.equal(watch.on, true, 'still watched on the page');
  tl.el.remove();
  watch.cb();
  assert.equal(watch.on, false);
});
