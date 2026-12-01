// The page's words for the way back (web/chat/words.js): what "Go back now" names before it ends running work, and the
// provider chip while Auto runs as another account.
import assert from 'node:assert/strict';
import test from 'node:test';
import { endedWords, goBackSheet, providerLabel } from '../../web/chat/words.js';
import { byClass, texts } from './fakedom.mjs';

test('the sheet names what it ends by count and title, and what is told to resume', () => {
  const tasks = [{ type: 'agent', title: 'Review lane' }, { type: 'agent', title: 'Build' }, { type: 'shell', title: 'npm run dev' }];
  assert.equal(endedWords(tasks), '2 agents (Review lane, Build) and 1 shell (npm run dev)');
  const s = goBackSheet('Max', tasks);
  assert.equal(s.title, 'Go back to Max now?');
  assert.equal(s.text, 'This ends 2 agents (Review lane, Build) and 1 shell (npm run dev). The agents are told to resume; the shell is named, to be run again if needed.');
  assert.equal(s.ok, 'Go back now');
  assert.equal(goBackSheet('Team', [{ type: 'shell', title: 'watch' }]).text, 'This ends 1 shell (watch). It is named, to be run again if needed.');
  assert.equal(goBackSheet('Team', [{ type: 'agent', title: '' }]).text, 'This ends 1 agent. The agents are told to resume.');
  assert.equal(endedWords([]), 'its background work');
});

test('a move to another provider is not worded as the way back', () => {
  const s = goBackSheet('Key', [{ type: 'shell', title: 'watch' }], false);
  assert.equal(s.title, 'Move to Key now?');
  assert.equal(s.ok, 'Move now');
});

test('the chip says Auto and the account while Auto runs as another one', () => {
  assert.equal(providerLabel({ profile: { label: 'Auto' }, autoAs: 'Plan 2' }), 'Auto · Plan 2');
  assert.equal(providerLabel({ profile: { label: 'Auto' } }), 'Auto');
  assert.equal(providerLabel({ profile: { label: 'Plan 1' } }), 'Plan 1');
  assert.equal(providerLabel(null), '…');
});

test('My order says when the chat goes back: at once, or when background work has ended', async () => {
  const { texts } = await import('./fakedom.mjs');
  const { backWhenBlock } = await import('../../web/accounts.js');
  const picked = [];
  const box = backWhenBlock('now', (v) => picked.push(v));
  const all = texts(box).join(' | ');
  assert.match(all, /Back to the first provider/);
  assert.match(all, /At once \| Background work is started again on the first provider\./);
  assert.match(all, /When background work has ended \| The work finishes on the provider it runs on\./);
});

test('the Providers page has the switch Carry on after a restart beside the choice at a limit, saved as carryRestart', async () => {
  const { texts } = await import('./fakedom.mjs');
  const { restartToggle } = await import('../../web/accounts.js');
  const picked = [];
  const row = restartToggle(true, (v) => picked.push(v));
  assert.match(texts(row).join(' | '), /Carry on after a restart \| A session that was working when the dashboard restarted goes on by itself\./);
  const fs = await import('node:fs');
  const src = fs.readFileSync(new URL('../../web/accounts.js', import.meta.url), 'utf8');
  const body = src.slice(src.indexOf('function limitBody'), src.indexOf('/** Advanced: sessions'));
  assert.match(body, /\], choice, \(v\) => save\(\{ enabled: v === 'carry'[^\n]*\n\s*restartToggle\(auto\.carryRestart === true, \(v\) => save\(\{ carryRestart: v \}\)\),/, 'right under the two choices, shown with either');
});

test('the waiting line keeps its words; "Go back now" only while that way back waits, on the newest line only', async () => {
  globalThis.window = globalThis.window || { addEventListener() {} };
  globalThis.requestAnimationFrame ||= () => 0;
  const { createTimeline } = await import('../../web/chat/timeline.js');
  const scroll = document.createElement('div');
  Object.assign(scroll, { scrollHeight: 0, scrollTop: 0, clientHeight: 0 });
  const tl = createTimeline({ scroll, A: '/x', cwd: () => '/p', canRewind: () => false, who: () => 'Claude', goBack: () => {} });
  const wait = 'Max is free again. This chat goes back to it when its background work has ended: 1 agent.';
  const buttons = () => byClass(tl.el, 'chat-note-btn');
  tl.apply({ reset: true, events: [{ kind: 'user', text: 'go', i: 0 }, { kind: 'notice', level: 'info', topic: 'back-wait', text: wait, i: 1 }], next: 2 });
  tl.backWait(true);
  assert.deepEqual(buttons().map((b) => texts(b).join('')), ['Go back now'], 'while it waits');
  tl.apply({ events: [{ kind: 'notice', level: 'info', text: 'Back on Max: it is free again.', i: 2 }] });
  tl.backWait(false);
  assert.equal(buttons().length, 0, 'the way back happened: no button left');
  const notes = byClass(tl.el, 'chat-note').map((n) => texts(n).join(''));
  assert.deepEqual(notes.map((x) => x.trim()), [wait, 'Back on Max: it is free again.'], 'the old line keeps its words');
  // A page opened later, after the move: the state came first, the line is drawn without its button.
  const late = createTimeline({ scroll, A: '/x', cwd: () => '/p', canRewind: () => false, who: () => 'Claude', goBack: () => {} });
  late.backWait(false);
  late.apply({ reset: true, events: [{ kind: 'notice', level: 'info', topic: 'back-wait', text: wait, i: 0 }], next: 1 });
  assert.equal(byClass(late.el, 'chat-note-btn').length, 0);
  // A new free-again while waiting: only the newest line has the button.
  late.backWait(true);
  late.apply({ events: [{ kind: 'notice', level: 'info', topic: 'back-wait', text: wait.replace('1 agent', '1 shell'), i: 1 }] });
  late.apply({ events: [{ kind: 'notice', level: 'info', topic: 'back-wait', text: wait.replace('1 agent', '2 shells'), i: 2 }] });
  const lines = byClass(late.el, 'chat-note');
  assert.equal(byClass(late.el, 'chat-note-btn').length, 1);
  assert.equal(byClass(lines.at(-1), 'chat-note-btn').length, 1, 'on the newest line');
});

test('live order (the line first, the state after): "Go back now" comes onto the waiting line and leaves it', async () => {
  globalThis.window = globalThis.window || { addEventListener() {} };
  globalThis.requestAnimationFrame ||= () => 0;
  const { createTimeline } = await import('../../web/chat/timeline.js');
  const scroll = document.createElement('div');
  Object.assign(scroll, { scrollHeight: 0, scrollTop: 0, clientHeight: 0 });
  const tl = createTimeline({ scroll, A: '/x', cwd: () => '/p', canRewind: () => false, who: () => 'Claude', goBack: () => {} });
  const wait = 'Max is free again. This chat goes back to it when its background work has ended: 1 agent.';
  const buttons = () => byClass(tl.el, 'chat-note-btn');
  tl.apply({ reset: true, events: [{ kind: 'user', text: 'go', i: 0 }], next: 1 });
  tl.backWait(false); // the first state: nothing waits
  tl.apply({ events: [{ kind: 'notice', level: 'info', topic: 'back-wait', text: wait, i: 1 }] });
  tl.backWait(true);
  assert.deepEqual(buttons().map((b) => texts(b).join('')), ['Go back now'], 'exactly one button while it waits');
  tl.backWait(true);
  assert.equal(buttons().length, 1, 'a repeated state adds no second button');
  tl.backWait(false);
  assert.equal(buttons().length, 0, 'nothing waits: no button');
  assert.deepEqual(byClass(tl.el, 'chat-note').map((n) => texts(n).join('').trim()), [wait], 'the line keeps its words');
  const newer = wait.replace('1 agent', '1 shell');
  tl.apply({ events: [{ kind: 'notice', level: 'info', topic: 'back-wait', text: newer, i: 2 }] });
  tl.backWait(true);
  const lines = byClass(tl.el, 'chat-note');
  assert.equal(buttons().length, 1, 'one button');
  assert.equal(byClass(lines[0], 'chat-note-btn').length, 0, 'not on the older line');
  assert.equal(byClass(lines.at(-1), 'chat-note-btn').length, 1, 'on the newer line');
});
