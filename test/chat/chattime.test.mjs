// Every message says when (lane chattime): the one set of time words of the dashboard (web/lib.js ago), the full
// date and time as a tip, one timer for the whole page, and the quiet row under a message and under an answer.
import assert from 'node:assert/strict';
import test from 'node:test';
import { byClass, texts } from './fakedom.mjs';

globalThis.window = globalThis.window || { addEventListener() {} };
globalThis.requestAnimationFrame ||= () => 0;
const L = await import('../../web/lib.js');
const { createTimeline } = await import('../../web/chat/timeline.js');

const NOW = new Date(2026, 11, 4, 14, 53).getTime();
const MIN = 60_000;
const H = 60 * MIN;

test('CT-1 the time in words under a message: just now, minutes and hours written out, yesterday, then the date', () => {
  const D = { dates: true };
  assert.equal(L.ago(NOW - 20_000, NOW, D), 'just now');
  assert.equal(L.ago(NOW - 60_000, NOW, D), '1 minute ago');
  assert.equal(L.ago(NOW - 5 * MIN, NOW, D), '5 minutes ago');
  assert.equal(L.ago(NOW - H, NOW, D), '1 hour ago');
  assert.equal(L.ago(NOW - 11 * H, NOW, D), '11 hours ago');
  assert.equal(L.ago(new Date(2026, 11, 3, 9, 0).getTime(), NOW, D), 'yesterday', 'the day before, over a day ago');
  const older = L.ago(new Date(2026, 10, 28, 9, 0).getTime(), NOW, D);
  assert.equal(older, new Date(2026, 10, 28).toLocaleDateString([], { day: 'numeric', month: 'short' }), 'then the date, in his own format');
  assert.doesNotMatch(older, /ago|2026/, 'no "days ago", no year in this year');
  assert.match(L.ago(new Date(2025, 10, 28).getTime(), NOW, D), /2025/, 'another year names it');
  assert.equal(L.ago(0, NOW, D), '');
  assert.equal(L.ago(NOW - 50 * H, NOW), '2 days ago', 'elsewhere the released words stay: Home says how long a session waited');
  assert.deepEqual([L.ago(NOW - 5 * MIN, NOW), L.ago(NOW - 11 * H, NOW)], ['5 min ago', '11 h ago'], 'Home and the lists keep the short form');
});

test('CT-1 the tip: the full date and time in his own format; a screen reader hears it; a press shows it', () => {
  const at = NOW - 11 * H;
  const full = new Date(at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
  assert.equal(L.chatFullTime(at), full, 'the chat keeps its own form; the other pages write fullTime');
  const t = L.timeTip(at, { said: 'Sent' });
  assert.equal(t.tag, 'button', 'the keyboard reaches it and a phone presses it');
  assert.equal(t.dataset.tip, full);
  assert.equal(t.attrs['aria-label'], `Sent ${full}`);
  const time = t.children.find((c) => c.tag === 'time');
  assert.equal(time.attrs.datetime, new Date(at).toISOString());
  t.listeners.click({ currentTarget: t });
  assert.ok(t.className.includes('when-on'), 'a press opens the tip');
});

test('CT-1 the times move on by themselves: one timer for the page, nothing while the tab is hidden', () => {
  const timers = [];
  const was = globalThis.setInterval;
  globalThis.setInterval = (fn, ms) => (timers.push({ fn, ms }), { unref() {} });
  try {
    const box = document.createElement('div');
    const a = L.timeTip(Date.now() - 50_000);
    const b = L.timeTip(Date.now() - 3 * MIN);
    box.append(a, b);
    assert.ok(timers.length <= 1, 'one timer, never one per time');
    L.tickTimes(box, Date.now() + 10 * MIN);
    assert.deepEqual([a, b].map((x) => texts(x).join('')), ['11 minutes ago', '13 minutes ago']);
  } finally {
    globalThis.setInterval = was;
  }
});

test('CT-1 the line when the day changes: Today, Yesterday, then the date in words', () => {
  assert.equal(L.dayWords(NOW - H, NOW), 'Today');
  assert.equal(L.dayWords(new Date(2026, 11, 3, 23).getTime(), NOW), 'Yesterday');
  assert.equal(L.dayWords(new Date(2026, 11, 1).getTime(), NOW), new Date(2026, 11, 1).toLocaleDateString([], { day: 'numeric', month: 'long' }));
});

const T0 = Date.now() - 11 * H;
const draw = (events, o = {}) => {
  const scroll = document.createElement('div');
  Object.assign(scroll, { scrollHeight: 0, scrollTop: 0, clientHeight: 0 });
  const did = [];
  const tl = createTimeline({ scroll, A: '/x', cwd: () => '/p', canRewind: () => true, rewind: (m) => did.push(['rewind', m]), branch: (b) => did.push(['branch', b]), canBranch: () => true, who: () => 'Claude', ...o });
  scroll.append(tl.el);
  tl.apply({ reset: true, events: events.map((e, i) => ({ i, agent: null, ...e })), next: events.length });
  return { tl, did };
};
const turn = [
  { kind: 'user', text: 'Add a cart page', messageId: 'm1', attachments: [], at: T0 },
  { kind: 'text', blockId: 'b1', text: 'The **cart** page is there.', at: T0 + 134_000 },
  { kind: 'turn-end', ok: true, durationMs: 134_000, at: T0 + 134_000 },
];
const labels = (row) => row.children.map((c) => c.attrs.title || c.attrs['aria-label']);

test('CT-2 under his message: Copy, Edit, Rewind to here, Branch from here, then when it was sent', () => {
  const { tl, did } = draw(turn);
  const row = byClass(tl.el, 'chat-useracts')[0];
  const l = labels(row);
  assert.deepEqual(l.slice(0, 4), ['Copy', 'Edit', 'Rewind to here', 'Branch from here']);
  assert.match(l[4], /^Sent /, 'the time last, its full date and time for a screen reader');
  assert.equal(byClass(row, 'chat-actword').length, 0, 'signs, no written words: one quiet line');
  assert.deepEqual(row.children.slice(0, 4).map((b) => b.attrs['aria-label']), ['Copy this message', 'Edit', 'Rewind to here', 'Branch from here'], 'each sign named for a screen reader');
  byClass(row, 'chat-editbtn')[0].listeners.click();
  byClass(row, 'chat-branchbtn')[0].listeners.click();
  assert.deepEqual(did, [['rewind', { messageId: 'm1', text: 'Add a cart page', edit: true }], ['branch', { before: 'm1', text: 'Add a cart page' }]]);
});

test('CT-2 under an answer: Copy, Branch from here, Read aloud where the browser has a voice, took, then when', () => {
  const spoke = [];
  globalThis.SpeechSynthesisUtterance = function (t) { this.text = t; };
  globalThis.speechSynthesis = { speak: (u) => spoke.push(u.text), cancel: () => spoke.push('cancel') };
  try {
    const { tl, did } = draw(turn);
    const row = byClass(tl.el, 'chat-copyturn')[0];
    const signs = byClass(row, 'chat-sign').map((b) => b.attrs.title);
    assert.deepEqual(signs, ['Copy', 'Branch from here', 'Read aloud']);
    const took = byClass(row, 'chat-took')[0];
    assert.equal(texts(took).join(''), 'took 2 min 14 s');
    assert.match(took.dataset.tip, /^Began .+ · ended .+/);
    assert.match(byClass(row, 'when').at(-1).attrs['aria-label'], /^Answered /);
    const read = byClass(row, 'chat-readbtn')[0];
    read.listeners.click();
    assert.deepEqual(spoke, ['cancel', 'The cart page is there.'], 'the words without the marks of Markdown');
    assert.equal(read.attrs['aria-label'], 'Stop reading');
    read.listeners.click();
    assert.equal(read.attrs['aria-label'], 'Read aloud', 'a second press stops');
    byClass(row, 'chat-branchbtn')[0].listeners.click();
    assert.deepEqual(did, [['branch', { before: null }]], 'the newest answer: a copy of all of it');
  } finally {
    delete globalThis.speechSynthesis;
    delete globalThis.SpeechSynthesisUtterance;
  }
  const { tl } = draw(turn);
  assert.equal(byClass(tl.el, 'chat-readbtn').length, 0, 'no voice in the browser: no sign');
});

test('CT-2 a sign that cannot run now is greyed, its tip says why, and a press does nothing but say it', () => {
  let no = 'not while a turn works; wait for its end, or press Stop';
  const { tl, did } = draw(turn, { why: () => no });
  const rewind = byClass(tl.el, 'chat-rewindbtn')[0];
  assert.equal(rewind.attrs['aria-disabled'], 'true');
  assert.equal(rewind.attrs.title, `Rewind to here: ${no}`);
  rewind.listeners.click();
  assert.deepEqual(did, []);
  assert.match(texts(document.body).join(''), /Not while a turn works/, 'a press says why, as a sentence');
  assert.equal(byClass(tl.el, 'chat-copybtn')[0].attrs['aria-disabled'], undefined, 'Copy always works');
  no = null;
  tl.paintSigns();
  assert.equal(rewind.attrs['aria-disabled'], undefined);
  assert.equal(rewind.attrs.title, 'Rewind to here');
});

test('CT-3 a line between messages when the day changes; none before the first', () => {
  const y = new Date();
  y.setDate(y.getDate() - 1);
  const { tl } = draw([
    { kind: 'user', text: 'one', messageId: 'm1', attachments: [], at: y.getTime() },
    { kind: 'turn-end', ok: true, at: y.getTime() + 1000 },
    { kind: 'user', text: 'two', messageId: 'm2', attachments: [], at: Date.now() },
  ]);
  assert.deepEqual(byClass(tl.el, 'chat-day').map((d) => texts(d).join('')), ['Today']);
});

test('CT-3 a tool call says how long it took once it ended, where its line says no time', async () => {
  const { tl } = draw([
    { kind: 'user', text: 'run it', messageId: 'm1', attachments: [], at: T0 },
    { kind: 'tool', id: 't1', name: 'Bash', toolKind: 'shell', input: { command: 'npm test' }, at: T0 + 1000 },
    { kind: 'tool-result', id: 't1', ok: true, text: 'ok', at: T0 + 15_000 },
  ]);
  const card = byClass(tl.el, 'chat-tool')[0];
  assert.match(texts(byClass(card, 'chat-tool-took')[0]).join(''), /^14 s$/);
});

test('CT-3 Earlier conversations: the same words with the full time as its tip', async () => {
  const src = (await import('node:fs')).readFileSync(new URL('../../web/chat/sheets.js', import.meta.url), 'utf8');
  assert.match(src, /h\('span\.choice-sub', timeTip\(c\.at, \{ inside: true \}\)\)/);
});

test('CT-3 the session list: a row says its time in the same words, with the full date and time in its tip', async () => {
  const src = (await import('node:fs')).readFileSync(new URL('../../web/chat/sidebar.js', import.meta.url), 'utf8');
  assert.match(src, /const rowTitle = \(head, at, tail\) => `\$\{head\}\$\{Number\(at\) \? ` · \$\{ago\(Number\(at\)\)\} \(\$\{fullTime\(Number\(at\)\)\}\)` : ''\}\$\{tail\}`;/);
});

test('CT-1 a tip opened by a press closes on a press elsewhere, and only one is open at a time', (t) => {
  const box = document.createElement('div');
  const a = L.timeTip(NOW - H);
  const b = L.tipWords('took 2 min', 'Began … · ended …');
  for (const x of [a, b]) {
    // The page's own classList (the test DOM's remove does nothing).
    x.classList = { add: (c) => (x.className = `${x.className} ${c}`.trim()), remove: (c) => (x.className = x.className.split(' ').filter((k) => k !== c).join(' ')), contains: (c) => x.className.split(' ').includes(c) };
  }
  box.append(a, b);
  document.body.append(box);
  const was = document.querySelectorAll;
  document.querySelectorAll = (q) => document.body.querySelectorAll(q);
  t.after(() => (document.querySelectorAll = was));
  a.listeners.click({ currentTarget: a });
  assert.ok(a.className.includes('when-on'));
  L.closeTips({ target: box });
  assert.ok(!a.classList.contains('when-on'), 'a press elsewhere closes it');
  a.listeners.click({ currentTarget: a });
  b.listeners.click({ currentTarget: b });
  assert.deepEqual([a, b].map((x) => x.classList.contains('when-on')), [false, true], 'one tip open at a time');
  box.remove();
});

test('CT-3 a tool call watched live (its card drawn from tool-start) also says how long it took', () => {
  const { tl } = draw([{ kind: 'user', text: 'run it', messageId: 'm1', attachments: [], at: T0 }]);
  tl.live([{ kind: 'tool-start', id: 't1', name: 'Bash', title: '' }]);
  tl.apply({ events: [
    { i: 1, agent: null, kind: 'tool', id: 't1', name: 'Bash', toolKind: 'shell', input: { command: 'npm test' }, at: T0 + 1000 },
    { i: 2, agent: null, kind: 'tool-result', id: 't1', ok: true, text: 'ok', at: T0 + 91_000 },
  ], next: 3 });
  const card = byClass(tl.el, 'chat-tool')[0];
  assert.equal(texts(byClass(card, 'chat-tool-took')[0] || { children: [] }).join(''), '1 min 30 s');
});
