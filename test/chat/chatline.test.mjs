// The chat's STATUS in one line above the box (web/chat/stateline.js, its place in page.js, its look in chat.css): the
// words the title's status said (words.js chatState), now said only there, in a bubble-grey row with a dot (breathing
// while it works, amber while it waits for you, red after a limit, a refused sign-in or an error); at rest no line;
// the count of running background tasks at its end, and a press to a waiting card. The STEP (Thinking, Running · 14 s)
// stays the living line at the end of the conversation (statusline.js): the two never say the same thing.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { byClass, texts } from './fakedom.mjs';

globalThis.window = globalThis.window || { addEventListener() {} };
globalThis.location ||= { hash: '', search: '', pathname: '/' };
const S = await import('../../web/chat/stateline.js');
const { chatState } = await import('../../web/chat/words.js');
const read = (f) => fs.readFileSync(new URL(`../../web/chat/${f}`, import.meta.url), 'utf8');
const css = read('chat.css');
const rule = (sel) => (new RegExp(`(?:^|\\n)\\s*${sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} \\{([^}]*)\\}`).exec(css) || [])[1] || '';

const idle = { status: 'waiting', engine: { id: 'claude' }, live: [], tasks: [], hasMessage: true };
const turn = { ...idle, status: 'working', turn: true };
const task = (id, extra = {}) => ({ taskId: id, type: 'shell', status: 'running', title: `task ${id}`, background: true, startedAt: 1, ...extra });
const words = (el) => texts(el).join('').replace(/\s+/g, ' ').trim();
const said = (el) => words(el).replace(/^· ?/, ''); // the count, without the dot that parts it from the word
const part = (line, c) => byClass(line.el, c)[0];

// Every state of a chat, as the title's status said it before (words.js chatState), and what the line does with it.
const STATES = [
  ['a turn runs', turn, ['Working', 'work', 'breathe', null]],
  ['a turn runs a command', { ...turn, live: [{ kind: 'tool', id: 't', written: true, command: 'npm test' }] }, ['Working', 'work', 'breathe', null]],
  ['background work only', { ...turn, turn: false, tasks: [task('a')] }, ['Working in the background', 'work', 'breathe', null]],
  ['starting', { ...idle, status: 'starting' }, ['Starting', 'work', 'breathe', null]],
  ['an OK waits', { ...idle, status: 'attention', asking: 'permission' }, ['Needs your OK', 'wait', 'steady', 'ask']],
  ['a question waits', { ...idle, status: 'attention', asking: 'question' }, ['Needs your answer', 'wait', 'steady', 'ask']],
  ['a plan waits', { ...idle, status: 'attention', asking: 'plan' }, ['Needs your approval', 'wait', 'steady', 'ask']],
  ['a usage limit', { ...idle, limit: { text: 'x' } }, ['Limit reached', 'stop', 'steady', null]],
  ['a refused sign-in', { ...idle, limit: { error: 'auth' } }, ['Sign-in refused', 'stop', 'steady', null]],
  ['an error', { ...idle, lastEnd: 'error' }, ['Stopped with an error', 'stop', 'steady', null]],
  // At rest: no line (the answer stands there, the step line is gone, the send button is back).
  ['a finished reply', { ...idle, lastEnd: 'ok' }, null],
  ['after your Stop', { ...idle, lastEnd: 'stopped' }, null],
  ['ended', { ...idle, status: 'ended' }, null],
  ['a terminal runs it', { ...turn, terminal: { name: 'w1' } }, null],
  ['nothing written yet', { ...idle, hasMessage: false }, null],
];

test('chatline 2: every state of a chat to the title\'s status word, its tone, its dot and its press', () => {
  for (const [name, v, want] of STATES) {
    const s = S.statusOf(v);
    if (!want) {
      assert.equal(s, null, `${name}: no line at rest`);
      continue;
    }
    assert.deepEqual([s.word, s.tone, s.dot, s.go], want, name);
    assert.equal(s.word, chatState(v).text, `${name}: the same word the title said (chatState)`);
    assert.equal(s.key, chatState(v).key, name);
  }
});

test('chatline 2: a new chat with nothing written says nothing (no "Ready"); a chat not known yet neither', () => {
  assert.equal(S.statusOf({ ...idle, hasMessage: false }), null);
  assert.equal(S.statusOf({ ...idle, hasMessage: false, lastEnd: 'stopped' }), null);
  assert.equal(S.statusOf(null), null);
  const line = S.createStateLine();
  assert.equal(line.paint({ ...idle, hasMessage: false }), false);
  assert.equal(part(line, 'chat-stateline').hidden, true);
});

test('chatline 2: the line says the status, never the step: no Running, no seconds, no Esc', () => {
  const line = S.createStateLine();
  line.paint({ ...turn, turnAt: 1, live: [{ kind: 'tool', id: 't', written: true, command: 'npm test' }] });
  assert.equal(words(part(line, 'chat-sl-word')), 'Working');
  assert.doesNotMatch(words(line.el), /Running|Thinking|Writing|\d+ s\b|Esc/);
  assert.equal(part(line, 'chat-stateline').dataset.tone, 'work');
});

test('chatline 5: no line for the rest states, a line for every other state of chatState', () => {
  const LINE = ['working', 'background', 'starting', 'attention', 'limit', 'error'];
  const REST = ['finished', 'stopped', 'ended', 'terminal', 'ready'];
  const seen = new Set();
  for (const [name, v] of STATES) {
    const key = chatState(v).key;
    seen.add(key);
    assert.ok(LINE.includes(key) || REST.includes(key), `${name}: ${key} is in one of the two lists`);
    assert.equal(!!S.statusOf(v), LINE.includes(key), `${name} (${key})`);
  }
  assert.deepEqual([...seen].sort(), [...LINE, ...REST].sort(), 'every key of chatState is in the table');
});

test('chatline 5: when the work ends the line goes, also after a Stop; tasks that run on keep it, with their count', () => {
  const line = S.createStateLine();
  const row = part(line, 'chat-stateline');
  line.paint(turn);
  assert.equal(row.hidden, false);
  for (const v of [{ ...idle, lastEnd: 'ok' }, { ...idle, lastEnd: 'stopped' }, { ...idle, status: 'ended' }]) {
    line.paint(turn);
    assert.equal(line.paint(v), false, JSON.stringify(v));
    assert.equal(row.hidden, true);
    assert.equal(words(part(line, 'chat-sl-say')), '', 'the live region is empty, so the next status is heard');
    assert.doesNotMatch(words(line.el).replace(/Working/, ''), /Finished|Ended/);
  }
  line.paint({ ...idle, status: 'working', turn: false, tasks: [task('a')] });
  assert.equal(row.hidden, false, 'the chat rests, its task runs');
  assert.equal(words(part(line, 'chat-sl-word')), 'Working in the background');
  assert.equal(said(part(line, 'chat-sl-tasks')), '1 task');
  assert.doesNotMatch(css, /data-tone='rest'/, 'no look for a rest line: there is none');
});

test('chatline 2: the dot breathes with the side panel\'s keyframes while it works; amber and red stand still', () => {
  const line = S.createStateLine();
  const dot = () => part(line, 'chat-sl-dot');
  line.paint(turn);
  assert.ok(dot().className.split(' ').includes('chat-run-dot') && dot().className.split(' ').includes('is-running'));
  for (const v of [{ ...idle, status: 'attention', asking: 'question' }, { ...idle, limit: { text: 'x' } }]) {
    line.paint(v);
    assert.ok(!dot().className.split(' ').includes('is-running'), JSON.stringify(v));
  }
  assert.match(rule('.chat-stateline[data-tone=\'wait\'] .chat-sl-dot'), /var\(--warn\)/);
  assert.match(rule('.chat-stateline[data-tone=\'stop\'] .chat-sl-dot'), /var\(--danger\)/);
  // The word keeps the title's colours: the accent while it works, amber while it waits, red when it stopped.
  assert.match(rule('.chat-stateline[data-tone=\'work\'] .chat-sl-word'), /var\(--accent\)/);
  assert.match(rule('.chat-stateline[data-tone=\'wait\'] .chat-sl-word'), /var\(--warn\)/);
  assert.match(rule('.chat-stateline[data-tone=\'stop\'] .chat-sl-word'), /var\(--danger\)/);
  const tasks = read('tasks.css');
  assert.match(tasks, /prefers-reduced-motion: reduce\) \{\s*\.chat-run-dot\.is-running \{ animation: none;/, 'reduce motion: the panel\'s own still dot');
});

test('chatline 3: the count of running background tasks at the end, and a press on it opens Background tasks', () => {
  let opened = 0;
  const line = S.createStateLine({ tasks: () => opened++ });
  line.paint({ ...turn, tasks: [task('a'), task('b'), task('c', { status: 'completed' })] });
  const count = part(line, 'chat-sl-tasks');
  assert.equal(count.tag, 'button');
  assert.equal(count.hidden, false);
  assert.equal(said(count), '2 background tasks');
  assert.equal(count.attrs['aria-label'], '2 background tasks. Open Background tasks');
  count.listeners.click();
  assert.equal(opened, 1);
  line.paint({ ...turn, turn: false, tasks: [task('a')] });
  assert.equal(said(count), '1 task', 'the word already says "in the background"');
  line.paint({ ...turn, tasks: [] });
  assert.equal(count.hidden, true);
  const phone = css.slice(css.indexOf('@media (max-width: 599px)'));
  assert.match(phone, /\.chat-sl-nword \{ display: none; \}/, 'a phone: the sign and the number');
});

test('chatline 3: a waiting status is a press that brings you to the card; the others are no press', () => {
  let went = 0;
  const line = S.createStateLine({ ask: () => went++ });
  line.paint({ ...idle, status: 'attention', asking: 'question' });
  const go = part(line, 'chat-sl-go');
  assert.equal(go.disabled, false);
  assert.equal(go.attrs['aria-label'], 'Needs your answer. Show the question');
  go.listeners.click();
  assert.equal(went, 1);
  for (const v of [turn, { ...idle, limit: { text: 'x' } }]) {
    line.paint(v);
    assert.equal(go.disabled, true, JSON.stringify(v));
  }
});

test('chatline 3: a screen reader hears each new status once, in a polite region outside the part that hides', () => {
  const line = S.createStateLine();
  const say = part(line, 'chat-sl-say');
  assert.equal(say.attrs.role, 'status');
  assert.equal(say.attrs['aria-live'], 'polite');
  assert.ok(!part(line, 'chat-stateline').contains(say));
  line.paint(turn);
  const first = say.children.slice();
  line.paint({ ...turn, live: [{ kind: 'text', text: 'x' }] });
  assert.deepEqual(say.children, first, 'the same status is not filled again, whatever the step');
  line.paint({ ...idle, status: 'attention', asking: 'plan' });
  assert.equal(words(say), 'Needs your approval');
  assert.equal(part(line, 'chat-sl-dot').attrs['aria-hidden'], 'true');
});

test('chatline 3: painted from the chat\'s state alone, so a reload or a second device shows the same at once', () => {
  const v = { ...turn, tasks: [task('a'), task('b')] };
  const [one, two] = [S.createStateLine(), S.createStateLine()];
  one.paint(v);
  two.paint(v);
  for (const c of ['chat-sl-word', 'chat-sl-tasks']) assert.equal(words(part(two, c)), words(part(one, c)), c);
});

test('chatline 3: 393 px: one row that never wraps; the word gives way, the count is never cut', () => {
  assert.match(rule('.chat-stateline'), /display: flex/);
  assert.match(rule('.chat-stateline'), /white-space: nowrap/);
  assert.match(rule('.chat-stateline'), /min-width: 0/);
  assert.match(rule('.chat-stateline'), /background: var\(--chat-bubble\)/);
  assert.match(rule('.chat-sl-text'), /text-overflow: ellipsis/);
  assert.match(rule('.chat-sl-tasks'), /flex: none/);
});

test('chatline 1 and 4: the step stays the living line at the end of the conversation; the status is only above the box', () => {
  const page = read('page.js');
  assert.match(page, /add\(timeline\.tail, live\.el\)/, 'the step line where it was');
  // A card that waits sits over them (waitdock.js): the status line stays right above the box.
  assert.match(page, /h\('div\.chat-dock', h\('div\.chat-col', todos, limitSlot, timeline\.waitEl, statusLine\.el, composer\.el\)\)/, 'the status right above the box');
  assert.doesNotMatch(page, /strip\.el/, 'the count is in the status line: no second line for the tasks');
  assert.match(read('statusline.js'), /export function createLiveLine/);
  assert.match(css, /\.chat-live-mark \{[^}]*spin 2\.4s linear infinite/, 'the step line keeps its turning sign');
});

test('chatline 4: the status is no longer under the title: only the folder and the provider stay there', async () => {
  const { createHeader } = await import('../../web/chat/header.js');
  const v = { title: 'Fix the cart', cwd: '/w/shop', profile: { name: 'sub', label: 'Max' }, engine: { id: 'claude' } };
  const hd = createHeader({ A: '/api/chats/x', way: null, act: {}, view: null });
  for (const [, s] of STATES) {
    hd.paint({ ...v, ...s, title: v.title, cwd: v.cwd, profile: v.profile });
    assert.equal(byClass(hd.el, 'chat-state').length, 0);
    assert.equal(words(byClass(hd.el, 'chat-title-sub')[0]), 'shop · Max');
  }
  assert.doesNotMatch(css, /\.chat-state(slot|chip)?[\s[{]/, 'no rule for a status word in the head');
});
