// A card that waits for the person stays where the person types (web/chat/waitdock.js, web/chat/timeline.js). The
// cause it mends: the card was one more line of the conversation, at the place of its event. Every later line (an
// agent's steps, task notices, a second question) went under it and the view followed the bottom, so it scrolled away;
// and a page that started over (a reload, a phone back from sleep) drew only the newest 300 events
// (src/chat/timeline.mjs window), so a question asked before them was behind "Show earlier messages" while Claude Code
// waited. Now the card sits in the dock above the box while it waits, comes with a page that starts over
// (src/chat/waiting.mjs), and goes back to its place, answered.
import assert from 'node:assert/strict';
import test from 'node:test';
import { FakeElement, byClass, texts } from './fakedom.mjs';

// A field's value is a string in a browser, '' before anything is typed.
Object.defineProperty(FakeElement.prototype, 'value', { get() { return this.typed ?? ''; }, set(v) { this.typed = String(v); }, configurable: true });

globalThis.requestAnimationFrame = (fn) => fn();
globalThis.ResizeObserver = class { observe() {} disconnect() {} };
const { createTimeline } = await import('../../web/chat/timeline.js');
const { Timeline } = await import('../../src/chat/timeline.mjs');
const { waitingBefore } = await import('../../src/chat/waiting.mjs');

let olderAnswer = null;
globalThis.fetch = async (url) => ({ ok: true, status: 200, headers: { get: () => 'application/json' }, json: async () => (String(url).includes('/older') ? olderAnswer : {}), text: async () => '' });

function page() {
  const scroll = document.createElement('div');
  Object.assign(scroll, { scrollHeight: 0, scrollTop: 0, clientHeight: 0 });
  const tl = createTimeline({ scroll, A: '/api/chats/c1', cwd: () => '/p', canRewind: () => false, rewind() {}, who: () => 'Claude' });
  scroll.append(tl.el);
  // The old page had no dock: an empty one stands for it there, so the cause shows as a failed assertion.
  tl.waitEl ||= document.createElement('div');
  document.body.append(scroll, tl.waitEl);
  return tl;
}
const question = (request, i, q = 'Which color?') => ({ kind: 'ask', type: 'question', tool: 'AskUserQuestion', request, i, input: { questions: [{ question: q, header: 'Color', options: [{ label: 'Red' }, { label: 'Blue (Recommended)' }] }] } });
const notes = (from, n) => Array.from({ length: n }, (_, k) => ({ kind: 'notice', level: 'info', text: `agent step ${from + k}`, i: from + k }));
const inDock = (tl) => byClass(tl.waitEl, 'chat-ask');
const inList = (tl) => byClass(tl.el, 'chat-ask');
const said = (n) => texts(n).join('');

test('the cause, live: later lines go under the question, and it stays above the box', () => {
  const tl = page();
  tl.apply({ reset: true, events: [{ kind: 'user', text: 'go', messageId: 'm1', i: 0 }, question('r1', 1)], next: 2 });
  tl.apply({ events: notes(2, 60), next: 62 });
  assert.equal(inDock(tl).length, 1, 'the card is where the person types');
  assert.equal(inList(tl).length, 0, 'not a line of the conversation that scrolls away');
  assert.match(said(inDock(tl)[0]), /Which color\?/);
  assert.equal(byClass(tl.el, 'chat-askplace').length, 1, 'its place is kept');
  assert.equal(tl.openAsk(), inDock(tl)[0], 'the number keys answer it');
});

test('answered: it goes back to its place in the conversation, answered, and the dock is empty', () => {
  const tl = page();
  tl.apply({ reset: true, events: [question('r1', 0)], next: 1 });
  tl.apply({ events: [...notes(1, 5), { kind: 'ask-closed', request: 'r1', outcome: 'allowed', i: 6 }], next: 7 });
  assert.equal(inDock(tl).length, 0);
  const back = inList(tl);
  assert.equal(back.length, 1);
  assert.match(said(back[0]), /You answered/);
  assert.equal(byClass(tl.el, 'chat-askplace').length, 0, 'the mark went');
  const group = back[0].parentNode;
  assert.ok(group.children.indexOf(back[0]) < group.children.findIndex((x) => said(x) === 'agent step 1'), 'in its place, before the lines after it');
  assert.equal(tl.openAsk(), null);
});

test('the cause, a page that starts over: the server window leaves the question out, `waiting` brings it', () => {
  const t = new Timeline();
  t.pending = new Map([['r1', {}]]);
  t.push(question('r1'));
  for (let k = 0; k < 400; k++) t.push({ kind: 'notice', level: 'info', text: `step ${k}` });
  const w = t.window(0, -1);
  assert.equal(w.reset, true);
  assert.equal(w.events.some((e) => e.kind === 'ask'), false, 'the newest 300 do not hold it');
  const waiting = waitingBefore(t, w.events[0].i);
  assert.deepEqual(waiting.map((e) => e.request), ['r1']);
  assert.deepEqual(waitingBefore(t, 0), [], 'one the window holds is not sent twice');
  t.pending.clear();
  assert.deepEqual(waitingBefore(t, w.events[0].i), [], 'one that no longer waits is not sent');

  const tl = page();
  tl.apply({ reset: true, events: w.events, next: t.next, first: w.events[0].i, older: true, waiting });
  assert.equal(inDock(tl).length, 1, 'after a reload it is above the box, not behind Show earlier messages');
  assert.equal(byClass(tl.el, 'chat-more').length, 1, 'the earlier messages are still folded');
});

test('Show earlier messages draws its place; answered, it goes there', async () => {
  const tl = page();
  const ask = question('r1', 3);
  tl.apply({ reset: true, events: notes(10, 3), next: 13, first: 10, older: true, waiting: [ask] });
  tl.pending(['r1']);
  olderAnswer = { events: [...notes(0, 3), ask, ...notes(4, 6)], base: 0, more: false };
  await byClass(tl.el, 'chat-more')[0].listeners.click({ currentTarget: byClass(tl.el, 'chat-more')[0] });
  assert.equal(inDock(tl).length, 1, 'still waits above the box');
  assert.equal(byClass(tl.el, 'chat-askplace').length, 1, 'its place, in the earlier chunk');
  tl.apply({ events: [{ kind: 'ask-closed', request: 'r1', outcome: 'allowed', i: 13 }], next: 14 });
  const back = inList(tl)[0];
  assert.ok(back && byClass(tl.el, 'chat-older')[0].contains(back), 'back in the earlier chunk, at its place');
});

test('two at once: the oldest with a count, then the next', () => {
  const tl = page();
  tl.apply({ reset: true, events: [question('r1', 0, 'First?'), question('r2', 1, 'Second?')], next: 2 });
  assert.equal(inDock(tl).length, 1, 'one at a time');
  assert.match(said(tl.waitEl), /^1 of 2 waiting/);
  assert.match(said(inDock(tl)[0]), /First\?/);
  tl.apply({ events: [{ kind: 'ask-closed', request: 'r1', outcome: 'allowed', i: 2 }], next: 3 });
  assert.equal(inDock(tl).length, 1);
  assert.match(said(inDock(tl)[0]), /Second\?/);
  assert.doesNotMatch(said(tl.waitEl), /waiting/, 'no count for one');
  assert.equal(tl.openAsk(), inDock(tl)[0]);
});

test('a question no longer waited for (the state says so) closes and goes back', () => {
  const tl = page();
  tl.apply({ reset: true, events: [question('r1', 0)], next: 1 });
  tl.pending([]);
  assert.equal(inDock(tl).length, 0);
  assert.match(said(inList(tl)[0]), /No longer waiting/);
});

test('an OK folded into its tool card leaves nothing behind', () => {
  const tl = page();
  tl.apply({ reset: true, events: [
    { kind: 'tool', id: 't1', name: 'Bash', input: { command: 'npm test' }, i: 0 },
    { kind: 'ask', type: 'permission', tool: 'Bash', request: 'r1', toolId: 't1', input: { command: 'npm test' }, i: 1 },
  ], next: 2 });
  assert.equal(inDock(tl).length, 1);
  tl.apply({ events: [{ kind: 'ask-closed', request: 'r1', outcome: 'allowed', i: 2 }], next: 3 });
  assert.equal(inDock(tl).length + inList(tl).length, 0);
  assert.equal(byClass(tl.el, 'chat-askplace').length, 0);
});

test('answered by Allow everything: the card says so, with what was chosen', () => {
  const tl = page();
  tl.apply({ reset: true, events: [question('r1', 0), { kind: 'ask-closed', request: 'r1', outcome: 'answered-all', said: 'Which color? → Blue (Recommended)', answers: { 'Which color?': 'Blue (Recommended)' }, i: 1 }], next: 2 });
  assert.deepEqual(byClass(inList(tl)[0], 'chat-choice').map((b) => b.attrs['aria-checked']), ['false', 'true'], 'the option it chose shows as chosen');
  assert.equal(inDock(tl).length, 0);
  assert.match(said(byClass(inList(tl)[0], 'chat-ask-status')[0]), /^Answered by Hoprig \(Allow everything\): Which color\? → Blue \(Recommended\)$/);
});

// The seam with the transcript view's tool groups (web/chat/toolgroup.js): a waiting card is never folded into a group
// line or hidden by a view, and an answered card goes back to its own place in the turn, never into a group.
test('with tool groups: a waiting question stays above the box in every view, and answered it is no part of a group', () => {
  const tl = page();
  const read = (id, i) => [{ kind: 'tool', id, name: 'Read', toolKind: 'read', input: { file_path: `/p/${id}.js` }, i }, { kind: 'tool-result', id, ok: true, text: 'ok', i: i + 1 }];
  tl.apply({ reset: true, events: [{ kind: 'user', text: 'go', messageId: 'm1', i: 0 }, ...read('a', 1), ...read('b', 3), ...read('c', 5), question('r1', 7), ...read('d', 8), ...read('e', 10)], next: 12 });
  const groups = () => byClass(tl.el, 'chat-toolgroup');
  assert.equal(groups().length, 2, 'the question closes the run: one group before it, one after');
  for (const v of ['normal', 'thinking', 'verbose']) {
    tl.setView(v);
    assert.equal(inDock(tl).length, 1, `${v}: waits above the box`);
    assert.equal(inDock(tl)[0].closest('.chat-toolgroup'), null, `${v}: in no group`);
  }
  tl.setView('normal');
  const mark = byClass(tl.el, 'chat-askplace')[0];
  assert.equal(mark.closest('.chat-toolgroup'), null, 'its place is in the turn, between the groups');
  tl.apply({ events: [{ kind: 'ask-closed', request: 'r1', outcome: 'allowed', i: 12 }, ...read('f', 13)], next: 15 });
  const back = inList(tl)[0];
  assert.ok(back, 'back in the conversation');
  assert.equal(back.closest('.chat-toolgroup'), null, 'not inside a group');
  const turn = back.parentNode;
  const at = turn.children.indexOf(back);
  assert.ok(turn.children[at - 1].className.includes('chat-toolgroup') && turn.children[at + 1].className.includes('chat-toolgroup'), 'between the group before it and the one after');
  assert.equal(byClass(tl.el, 'chat-toolgroup').every((g) => byClass(g, 'chat-ask').length === 0), true, 'no group holds a card');
});

test('with tool groups: an OK of a call inside a group waits above the box; answered, the call says it on its own row', () => {
  const tl = page();
  const read = (id, i) => [{ kind: 'tool', id, name: 'Read', toolKind: 'read', input: { file_path: `/p/${id}.js` }, i }, { kind: 'tool-result', id, ok: true, text: 'ok', i: i + 1 }];
  tl.apply({ reset: true, events: [{ kind: 'user', text: 'go', messageId: 'm1', i: 0 }, ...read('a', 1), ...read('b', 3),
    { kind: 'tool', id: 't1', name: 'Bash', toolKind: 'shell', input: { command: 'npm test' }, i: 5 },
    { kind: 'ask', type: 'permission', tool: 'Bash', request: 'r1', toolId: 't1', input: { command: 'npm test' }, i: 6 }], next: 7 });
  assert.equal(inDock(tl).length, 1, 'the OK waits above the box, though its call is in a folded group');
  assert.equal(inDock(tl)[0].closest('.chat-toolgroup'), null);
  tl.apply({ events: [{ kind: 'ask-closed', request: 'r1', outcome: 'allowed', i: 7 }], next: 8 });
  assert.equal(inDock(tl).length + inList(tl).length, 0, 'said once, on the call');
  assert.equal(byClass(tl.el, 'chat-askplace').length, 0);
});
