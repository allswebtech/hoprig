// W2-9: typing / on a phone listed commands with their raw flag syntax ("/auto-mode-setup [--request-id <uuid>]
// (--wi…") and cut every description at one line. A hint in flag syntax is no longer shown (the command still takes
// what is typed after it), and on a phone a description has two lines (web/chat/popovers.js, chat-input.css).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import './fakedom.mjs';

globalThis.window = globalThis.window || { addEventListener() {} };
const { shownHint } = await import('../../web/chat/popovers.js');

test('W2-9: a hint with -- flags is not shown; a plain one is', () => {
  assert.equal(shownHint({ hint: '[--request-id <uuid>] (--with-plan | --no-plan)' }), '');
  assert.equal(shownHint({ hint: '--all' }), '');
  assert.equal(shownHint({ hint: '[instructions]' }), '[instructions]');
  assert.equal(shownHint({ args: '<name>' }), '<name>');
  assert.equal(shownHint({}), '');
});

test('W2-9: on a phone a command\'s description takes two lines before it is cut', () => {
  const css = fs.readFileSync(new URL('../../web/chat/chat-input.css', import.meta.url), 'utf8');
  assert.match(css, /\.chat-pop-desc \{ grid-area: desc; white-space: normal; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; \}/);
});
