// CHATS-5: on a phone the sheet of the wider allows shows each sentence whole (its surprising end, "every edit of a
// file", was the part cut off). CHATS-7: Do not allow opens the reason field and brings it into sight.
import assert from 'node:assert/strict';
import test from 'node:test';
import { FakeElement, byClass, texts } from './fakedom.mjs';

// What the page's sheet needs of a dialog, and a record of a scroll into sight.
FakeElement.prototype.showModal ||= function () {
  this.open = true;
};
FakeElement.prototype.close ||= function () {
  this.open = false;
};
FakeElement.prototype.scrollIntoView = function (o) {
  this.scrolled = o || {};
};
FakeElement.prototype.getBoundingClientRect ||= () => ({ left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 });
globalThis.window = globalThis.window || { addEventListener() {}, removeEventListener() {} };
globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => ({}), text: async () => '' });
globalThis.innerWidth = 393;
globalThis.innerHeight = 852;
globalThis.matchMedia = () => ({ matches: true, addEventListener() {}, removeEventListener() {} }); // a touch screen

const { askCard } = await import('../../web/chat/asks.js');

const ev = () => ({
  type: 'permission', request: 'r1', tool: 'Bash', input: { command: 'touch a.txt && echo made' },
  canAlways: true, always: 'rule', alwaysText: 'Bash(touch a.txt && echo made), the folder /w/app, all edits',
  canProject: true, projectText: 'Bash(touch a.txt && echo made)',
});
const opts = () => ({ A: '/api/chats/c1', who: 'Claude', cwd: '/w/app', modes: null });
const tick = () => new Promise((r) => setTimeout(r, 0));
const click = (el) => (el.listeners.click || (() => {}))({ currentTarget: el, preventDefault() {}, stopPropagation() {} });

test('CHATS-5: the phone\'s Allow sheet shows each sentence whole', async () => {
  const card = askCard(ev(), opts());
  const arrow = byClass(card, 'chat-allow-more')[0];
  assert.ok(arrow, 'the arrow beside Allow');
  click(arrow);
  await tick();
  const subs = byClass(document.body, 'choice-sub');
  const words = subs.map((s) => texts(s).join(''));
  assert.equal(words.length, 2, words.join(' | '));
  assert.match(words[0], /^Claude does not ask again in this session for: the command “touch a\.txt && echo made”, the folder \/w\/app, every edit of a file$/);
  assert.match(words[1], /; and changes files without asking for the rest of this session$/);
  for (const s of subs) assert.equal(s.style.webkitLineClamp, 'unset', 'not cut at two lines');
});

test('CHATS-7: Do not allow brings the reason field into sight', () => {
  const card = askCard(ev(), opts());
  click(byClass(card, 'chat-deny')[0]);
  const extra = byClass(card, 'chat-ask-extra')[0];
  assert.ok(byClass(extra, 'chat-ask-note').length, 'the field is there');
  assert.ok(extra.scrolled, 'scrolled into sight');
  assert.equal(extra.scrolled.block, 'center');
});
