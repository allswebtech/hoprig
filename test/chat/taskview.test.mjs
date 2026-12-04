// The background tasks as the panel and the tasks view draw them (web/chat/taskview.js), without a browser: the counts
// in words, a dot per agent by its state, which fold is open, the ended ones in one row and one fold, the Stop that
// keeps its node (and so its focus) across the state's updates, and the line above the box that is not drawn twice.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { byClass, texts } from './fakedom.mjs';

const kept = new Map();
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, String(v)) } });
const V = await import('../../web/chat/taskview.js');
const said = (n) => texts(n).join('');

const agent = (index, label, phase, state, extra = {}) => ({ index, label, phase, state, model: 'claude-sonnet-4-5', effort: 'medium', tokens: 12_000, tools: 4, ...extra });
const wf = (extra = {}) => ({
  taskId: 'w1', type: 'workflow', status: 'running', title: 'cart-audit', background: true, startedAt: 1000, now: 'Read-only audit of the cart',
  phases: [{ index: 0, title: 'Find' }, { index: 1, title: 'Verify' }],
  agents: [agent(0, 'totals', 0, 'done', { ms: 423_000 }), agent(1, 'discounts', 0, 'done'), agent(2, 'taxes', 0, 'running'), agent(3, 'coupons', 0, 'queued'), agent(4, 'check', 1, 'queued')],
  ...extra,
});
const shell = (id, extra = {}) => ({ taskId: id, type: 'shell', status: 'running', title: `npm run ${id}`, background: true, startedAt: 1000, toolId: `u-${id}`, ...extra });
const ended = (id, status, extra = {}) => ({ taskId: id, type: 'shell', status, title: `ended ${id}`, startedAt: 1000, updatedAt: 1000 + Number(id.replace(/\D/g, '') || 1) * 1000, ...extra });

test('the counts in words: agents by their state, the failed apart; the ended ones without a zero', () => {
  assert.deepEqual(V.agentWords(wf().agents), { text: '1 agent running · 2 done · 2 waiting', failed: '' });
  assert.deepEqual(V.agentWords([agent(0, 'a', 0, 'running'), agent(1, 'b', 0, 'running'), agent(2, 'c', 0, 'failed')]), { text: '2 agents running', failed: '1 failed' });
  assert.deepEqual(V.agentWords([agent(0, 'a', 0, 'error')]), { text: '', failed: '1 agent failed' });
  assert.deepEqual(V.endedWords([ended('d1', 'completed'), ended('d2', 'completed'), ended('d3', 'failed'), shell('r')]), { finished: '2 finished', failed: '1 failed' });
  assert.deepEqual(V.endedWords([ended('d1', 'completed')]), { finished: '1 finished', failed: '' });
  assert.deepEqual(V.endedWords([shell('r')]), { finished: '', failed: '' });
  assert.equal(V.KIND.shell, 'Command', 'one plain word per kind');
  assert.equal(V.KIND.monitor, 'Watcher');
});

test('a dot per agent by its state; more than 24 agents make one thin bar', () => {
  const dots = V.agentDots(wf().agents);
  const kinds = byClass(dots, 'chat-tv-dot').map((d) => d.className.split(' ').find((c) => c.startsWith('is-')));
  assert.deepEqual(kinds, ['is-done', 'is-done', 'is-running', 'is-waiting', 'is-waiting']);
  assert.equal(dots.attrs['aria-label'], '2 done, 1 running, 2 waiting');
  const many = V.agentDots(Array.from({ length: 25 }, (_, i) => agent(i, `a${i}`, 0, i < 10 ? 'done' : 'running')));
  assert.equal(byClass(many, 'chat-tv-dot').length, 0);
  assert.ok(many.className.includes('chat-tv-bar'));
  assert.deepEqual(many.children.map((s) => s.style.width), ['40%', '60%']);
});

test('the tasks view: Running 2, the workflow card with its count, the phase that runs open, the others closed', () => {
  const jumped = [];
  const shown = [];
  const view = V.tasksView({ stop: () => () => {}, skew: () => 0, show: (id) => shown.push(id), jump: (id) => jumped.push(id) });
  const realNow = Date.now;
  Date.now = () => 1000 + 425_000;
  try {
    view.paint([wf({ toolId: 'u-wf' }), shell('dev'), ended('d1', 'completed')]);
  } finally {
    Date.now = realNow;
  }
  assert.equal(said(byClass(view.el, 'chat-tv-sub')[0]), 'Running 2');
  const card = byClass(view.el, 'chat-tv-wf')[0];
  assert.match(said(card), /^cart-audit7m 05s/, 'its title, how long it runs');
  assert.equal(said(byClass(card, 'chat-tv-count')[0]), '1 agent running · 2 done · 2 waiting');
  const phases = byClass(card, 'chat-tv-phase');
  assert.deepEqual(phases.map((p) => [said(byClass(p, 'chat-tv-phasename')[0]), said(p.children[0].children.find((c) => c.className === 'chat-tv-end')), !!p.open]), [['Find', '2/4', true], ['Verify', '0/1', false]]);
  const rows = byClass(phases[0], 'chat-tv-agent');
  assert.deepEqual(rows.map((r) => said(r.children[0])), ['totals7m 03s', 'discountsDone', 'taxesRunning', 'couponsWaiting']);
  assert.match(said(rows[2]), /Sonnet 4\.5 · effort medium · 4 tools · 12k tokens/, 'the small print is one press away');
  // A running workflow has Output and Show in the chat, as every other running task.
  const acts = byClass(card, 'btn');
  assert.deepEqual(acts.map(said), ['Output', 'Show in the chat']);
  acts[0].listeners.click();
  acts[1].listeners.click();
  assert.deepEqual([shown, jumped], [['w1'], ['u-wf']]);
  // The other running task: one fold with Output and Show in the chat.
  const fold = byClass(view.el, 'chat-tv-task')[0];
  assert.equal(fold.tag, 'details');
  assert.ok(!fold.open, 'closed until he opens it');
  assert.deepEqual(byClass(fold, 'btn').map(said), ['Output', 'Show in the chat']);
  assert.equal(byClass(fold, 'btn')[0].attrs['aria-label'], 'Output of npm run dev');
  // Phase Find ends and Verify runs: the open fold follows.
  const next = wf({ agents: wf().agents.map((a) => (a.phase === 0 ? { ...a, state: 'done' } : { ...a, state: 'running' })) });
  view.paint([next]);
  assert.deepEqual(phases.map((p) => !!p.open), [false, true]);
});

test('the ended ones: one fold, the failed first with its error, then the newest; closed while something runs, open when nothing does', () => {
  const opened = [];
  const view = V.tasksView({ stop: () => null, skew: () => 0, show: (id) => opened.push(id), jump: null });
  const list = [ended('d1', 'completed'), ended('d2', 'failed', { error: 'Exit code 1' }), ended('d3', 'completed', { usage: { ms: 21_000 } }), ended('d4', 'stopped')];
  view.paint([shell('dev'), ...list]);
  const done = byClass(view.el, 'chat-tv-done')[0];
  assert.equal(said(done.children[0]), 'Finished 3 · 1 failed');
  assert.ok(!done.open, 'closed while something runs');
  const rows = byClass(done, 'chat-tv-ended');
  assert.deepEqual(rows.map((r) => said(byClass(r, 'chat-tv-title')[0])), ['ended d2', 'ended d4', 'ended d3', 'ended d1']);
  assert.ok(rows[0].className.includes('is-failed'));
  assert.equal(said(byClass(rows[0], 'chat-tv-err')[0]), 'Exit code 1');
  assert.equal(said(byClass(rows[2], 'chat-tv-end')[0]), '21 s', 'what the coding tool reported it took');
  byClass(rows[0], 'chat-tv-endrow')[0].listeners.click();
  assert.deepEqual(opened, ['d2'], 'a press opens its output');
  assert.equal(byClass(view.el, 'chat-taskstop').length, 0, 'no Stop where the coding tool cannot stop one task');
  view.paint(list);
  assert.ok(done.open, 'nothing runs any more: open');
  view.paint([ended('d2', 'failed')]);
  assert.equal(said(done.children[0]), 'Ended · 1 failed', 'only failed ones: Ended, as the panel says, never Finished 0');
  assert.ok(byClass(view.el, 'chat-tv-sub')[0].hidden, 'no Running heading');
});

test('the panel\'s section: a row per running task with its square Stop, one row for the ended ones; no task ever, no section', () => {
  let opened = 0;
  const stopped = [];
  const sec = V.tasksSection({ open: () => opened++, stop: () => (id) => stopped.push(id), skew: () => 0 });
  sec.paint([]);
  assert.ok(sec.el.hidden, 'no task ever: no section');
  sec.paint([shell('dev'), wf(), ended('d1', 'completed'), ended('d2', 'completed'), ended('d3', 'failed')]);
  assert.ok(!sec.el.hidden);
  const rows = byClass(sec.el, 'chat-rt-row');
  assert.equal(rows.length, 3);
  assert.deepEqual(rows.map((r) => said(byClass(r, 'chat-rt-title')[0])), ['npm run dev', 'cart-audit', '2 finished']);
  assert.equal(said(byClass(rows[2], 'chat-rt-failed')[0]), '1 failed');
  const stop = byClass(rows[0], 'chat-taskstop')[0];
  assert.equal(stop.attrs['aria-label'], 'Stop npm run dev', 'an icon only, named for a screen reader');
  assert.deepEqual(texts(stop), [], 'no word on it');
  stop.listeners.click({ preventDefault() {}, stopPropagation() {} });
  assert.deepEqual(stopped, ['dev']);
  byClass(sec.el, 'chat-rt-head')[0].listeners.click();
  byClass(rows[1], 'chat-rt-open')[0].listeners.click();
  assert.equal(opened, 2, 'the heading and a row open the tasks view');
  // The state comes again (every update paints): the same Stop node, never taken out, so its focus stays.
  const taken = stop.taken || 0;
  // The ended ones' row too: painted again with the same list, it stays the same node and is never taken out.
  const endedOne = rows[2];
  const endedTaken = endedOne.taken || 0;
  sec.paint([shell('dev'), wf(), ended('d1', 'completed'), ended('d2', 'completed'), ended('d3', 'failed')]);
  assert.equal(byClass(sec.el, 'chat-rt-row')[2], endedOne);
  assert.equal(endedOne.taken || 0, endedTaken, 'the ended row stayed in the page');
  sec.paint([shell('dev', { now: 'still going' }), wf(), ended('d1', 'completed')]);
  assert.equal(byClass(byClass(sec.el, 'chat-rt-row')[0], 'chat-taskstop')[0], stop);
  assert.equal(stop.taken || 0, taken, 'the Stop stayed in the page');
  assert.equal(byClass(sec.el, 'chat-rt-failed').map(said).join(''), '', 'no failed one: no red part');
});

test('a Stop in the tasks view keeps its node across a repaint too', () => {
  const view = V.tasksView({ stop: () => () => {}, skew: () => 0, show: null, jump: null });
  view.paint([wf(), shell('dev')]);
  const stops = byClass(view.el, 'chat-taskstop');
  assert.equal(stops.length, 2);
  const taken = stops.map((s) => s.taken || 0);
  view.paint([wf({ now: 'next' }), shell('dev', { now: 'more' })]);
  assert.deepEqual(byClass(view.el, 'chat-taskstop'), stops);
  assert.deepEqual(stops.map((s) => s.taken || 0), taken);
});

test('while the panel shows, the line above the box is not drawn; the tasks view widens the panel', () => {
  const css = fs.readFileSync(new URL('../../web/chat/tasks.css', import.meta.url), 'utf8');
  assert.match(css, /@media \(min-width: 1100px\) \{[^@]*\.chat-wrap:not\(\.chat-rail-off\):not\(\.chat-diff-open\) \.chat-bg \{ display: none; \}/);
  assert.match(css, /\.chat-rail\.chat-rail-tv \{ width: 400px; \}/);
  assert.match(fs.readFileSync(new URL('../../web/index.html', import.meta.url), 'utf8'), /href="chat\/tasks\.css"/);
});

test('CHATDESK2-2: one sign for a running task: a dot that breathes in the accent, still for reduced motion with a ring', async () => {
  const runs = (n) => byClass(n, 'chat-run-dot').filter((d) => d.className.includes('is-running')).length;
  const sec = V.tasksSection({ open() {}, stop: () => null, skew: () => 0 });
  sec.paint([shell('a'), ended('d1', 'completed')]);
  assert.equal(runs(sec.el), 1, 'the panel: the running row has the dot, the ended row has none');
  const view = V.tasksView({ stop: () => null, skew: () => 0 });
  view.paint([wf(), shell('b')]);
  const card = byClass(view.el, 'chat-tv-wf')[0];
  assert.equal(runs(byClass(card, 'chat-tv-top')[0]), 1, 'the workflow card');
  assert.equal(runs(byClass(view.el, 'chat-tv-task')[0].children[0]), 1, 'a task fold');
  assert.equal(byClass(card, 'chat-tv-agent').filter((a) => runs(a)).length, 1, 'the one running agent');
  const Ag = await import('../../web/chat/agents.js');
  const strip = Ag.agentsStrip({ stop() {}, jump() {} });
  strip.paint([shell('c')]);
  assert.equal(runs(strip.el), 1, 'the line above the box');
  const css = fs.readFileSync(new URL('../../web/chat/tasks.css', import.meta.url), 'utf8');
  const rule = (sel) => (css.match(new RegExp(`${sel.replace(/[.]/g, '\\.')}\\s*\\{([^}]*)\\}`)) || [])[1] || '';
  assert.match(rule('.chat-run-dot'), /background: var\(--accent\)/);
  assert.match(rule('.chat-run-dot.is-running'), /animation: chat-breathe 1\.6s ease-in-out infinite/, 'a soft beat of 1.6 s, not a hard flash');
  assert.match(css, /@keyframes chat-breathe \{[^}]*opacity/);
  const endedView = V.tasksView({ stop: () => null, skew: () => 0 });
  endedView.paint([ended('d1', 'completed'), ended('d2', 'failed')]);
  assert.equal(byClass(endedView.el, 'chat-run-dot').length, 0, 'ended: a still check, a cross in the danger colour, no dot');
  assert.match(css, /\.is-failed > \.chat-tv-endrow > \.chat-tv-mark[^{]*\{[^}]*var\(--danger\)/);
  const still = css.match(/@media \(prefers-reduced-motion: reduce\) \{([\s\S]*?)\n\}/);
  assert.ok(still && /\.chat-run-dot\.is-running \{[^}]*animation: none;[^}]*box-shadow/.test(still[1]), 'less motion: no beat, a ring says it works');
});
