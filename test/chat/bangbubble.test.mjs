// A "!" run sent with a message (web/chat/bang.js shellText) shows in the person's bubble as a code block: the "$ cmd"
// line and its output in one block, his own words around it as text (web/chat/timeline.js userBubble).
import assert from 'node:assert/strict';
import test from 'node:test';
import { byClass, texts } from './fakedom.mjs';

globalThis.window = globalThis.window || { addEventListener() {} };
globalThis.requestAnimationFrame ||= () => 0;
const { shellText } = await import('../../web/chat/bang.js');
const { createTimeline } = await import('../../web/chat/timeline.js');

test('LBL-24: a "!" run in a bubble is a code block with its command and output, not indented text', () => {
  const sent = `${shellText([{ command: 'ls src', code: 0, output: 'a.js\nb.js\n' }])}\n\nWhich of these is old?`;
  const scroll = document.createElement('div');
  Object.assign(scroll, { scrollHeight: 0, scrollTop: 0, clientHeight: 0 });
  const tl = createTimeline({ scroll, A: '/x', cwd: () => '/p', canRewind: () => false, who: () => 'Claude' });
  tl.apply({ reset: true, events: [{ kind: 'user', text: sent, i: 0 }], next: 1 });
  const blocks = byClass(tl.el, 'chat-shell-out');
  assert.equal(blocks.length, 1);
  assert.equal(texts(blocks[0]).join(''), '$ ls src\na.js\nb.js');
  const all = texts(byClass(tl.el, 'chat-user')[0]).join('|');
  assert.match(all, /I ran this command in the session.s folder:/);
  assert.match(all, /Exit code 0\./);
  assert.match(all, /Which of these is old\?/);
  assert.doesNotMatch(all, / {4}a\.js/, 'no indent left');
});
