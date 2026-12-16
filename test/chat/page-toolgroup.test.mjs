// The transcript view's tool groups (web/chat/toolgroup.js), on the page tests' DOM: Normal and Thinking fold a run of
// tool calls into one line with its failed count, Verbose opens every call; what Allow everything let through is said
// on the call's own row; a background task's end is one line; a retry that got its answer folds; Verbose names the
// model of each reply.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { byClass, texts } from './fakedom.mjs';

globalThis.window = globalThis.window || { addEventListener() {} };
globalThis.requestAnimationFrame ||= () => 0;
const W = await import('../../web/chat/words.js');
const { createTimeline } = await import('../../web/chat/timeline.js');
const CSS = fs.readFileSync(new URL('../../web/chat/chat-cards.css', import.meta.url), 'utf8');

const timeline = (o = {}) => {
  const scroll = document.createElement('div');
  Object.assign(scroll, { scrollHeight: 0, scrollTop: 0, clientHeight: 0 });
  return createTimeline({ scroll, A: '/x', cwd: () => '/p', canRewind: () => false, who: () => 'Claude', ...o });
};
let n = 0;
const KIND = { Read: 'read', Bash: 'shell', Edit: 'edit', Agent: 'agent' };
const tool = (id, name, input) => [{ kind: 'tool', id, name, toolKind: KIND[name] || 'other', input, i: n++ }];
const ran = (id, name, input, res = { ok: true, text: 'ok' }) => [...tool(id, name, input), { kind: 'tool-result', id, ...res, i: n++ }];
const reads = (ids) => ids.flatMap((id) => ran(id, 'Read', { file_path: `/p/${id}.js` }));
const line = (g) => byClass(g, 'chat-group-line')[0];
const lineText = (g) => [texts(byClass(line(g), 'chat-group-words')[0]).join(''), texts(byClass(line(g), 'chat-group-said')[0]).join('')].filter(Boolean).join(' ');
const cards = (el) => byClass(el, 'chat-tool');

// The paper's case: a reply, 5 reads, 2 commands (one ends with exit 1), 2 github calls, a reply.
const longTurn = () => [
  { kind: 'user', text: 'go', i: n++ },
  { kind: 'text', blockId: 'm1:0', text: 'Let me look.', i: n++ },
  { kind: 'thinking', blockId: 'm2:0', text: 'which files', i: n++ },
  ...reads(['r1', 'r2', 'r3', 'r4', 'r5']),
  ...ran('b1', 'Bash', { command: 'npm test' }, { ok: true, text: 'pass' }),
  ...ran('b2', 'Bash', { command: 'grep -n nothing src' }, { ok: false, text: 'Exit code 1' }),
  ...ran('g1', 'mcp__github__list_issues', { repo: 'a/b' }),
  ...ran('g2', 'mcp__github__get_issue', { number: 3 }),
  { kind: 'text', blockId: 'm9:0', text: 'Done.', i: n++ },
  { kind: 'turn-end', ok: true, i: n++ },
];

test('Normal folds a run of calls into one line with its failed count; Thinking shows its thinking; Verbose opens every call', () => {
  const tl = timeline();
  tl.apply({ reset: true, events: longTurn(), next: n });
  assert.equal(tl.view(), 'normal');
  const groups = byClass(tl.el, 'chat-toolgroup');
  assert.equal(groups.length, 1, 'one group between the two replies');
  const [g] = groups;
  assert.equal(g.dataset.many, '1');
  assert.equal(line(g).hidden, false, 'its line shows');
  assert.equal(lineText(g), 'Read 5 files, ran 2 commands, called github 2 times · 1 failed');
  assert.deepEqual(texts(byClass(g, 'chat-group-said')[0]), ['· 1 failed'], 'the failure apart, in the error colour');
  assert.equal(g.dataset.open, undefined, 'folded');
  assert.equal(cards(g).length, 9);
  assert.ok(cards(g).every((c) => c.open === false), 'no card body shown, the failed one neither');
  assert.equal(byClass(g, 'chat-think').length, 1, 'the thinking is inside the group');
  assert.equal(byClass(g, 'chat-think')[0].open, false);
  // What the CSS hides while a group is folded, and the thinking in Normal.
  assert.match(CSS, /\.chat-timeline:not\(\[data-view='verbose'\]\) \.chat-toolgroup\[data-many\]:not\(\[data-open\]\) > \.chat-group-body > :not\(\.chat-think\) \{ display: none; \}/);
  assert.match(CSS, /\.chat-timeline\[data-view='normal'\] \.chat-toolgroup\[data-many\]:not\(\[data-open\]\) > \.chat-group-body \{ display: none; \}/);

  tl.setView('thinking');
  assert.equal(g.dataset.open, undefined, 'still folded');
  assert.equal(line(g).hidden, false);
  assert.equal(byClass(g, 'chat-think')[0].open, true, 'the thinking under its line');

  tl.setView('verbose');
  assert.equal(line(g).hidden, true, 'no group line');
  assert.equal(cards(g).filter((c) => c.open).length, 9, 'nine open cards');

  tl.setView('normal');
  assert.ok(cards(g).every((c) => c.open === false));
  // A press opens the group: each call as its own line, the failed one open.
  line(g).listeners.click({});
  assert.equal(g.dataset.open, '1');
  assert.equal(line(g).attrs['aria-expanded'], 'true');
  const failed = cards(g).find((c) => c.classList.contains('chat-is-err'));
  assert.equal(failed.open, true, 'a failed call in an opened group is open');
  assert.equal(cards(g).filter((c) => c.open).length, 1);
  // A change of view folds it again.
  tl.setView('thinking');
  assert.equal(g.dataset.open, undefined);
  assert.equal(line(g).attrs['aria-expanded'], 'false');
});

test('an agent card closes the run: two groups, the agent a row of its own; one call is its own row', () => {
  const tl = timeline();
  tl.apply({ reset: true, events: [{ kind: 'user', text: 'go', i: n++ }, ...reads(['a1', 'a2']), ...tool('ag', 'Agent', { description: 'Review the diff', prompt: 'x' }), ...reads(['a3', 'a4']), { kind: 'text', blockId: 'x:0', text: 'One more.', i: n++ }, ...reads(['a5'])], next: n });
  const groups = byClass(tl.el, 'chat-toolgroup');
  assert.equal(groups.length, 3);
  assert.deepEqual(groups.map((g) => g.dataset.many), ['1', '1', undefined]);
  assert.deepEqual(groups.map((g) => cards(g).length), [2, 2, 1]);
  const agent = cards(tl.el).find((c) => c.dataset.kind === 'agent');
  assert.ok(!groups.some((g) => g.contains(agent)), 'the agent card is not in a group');
  assert.equal(line(groups[2]).hidden, true, 'a group of one call has no line: the call is its own row');
  // An agent's own steps group inside its card.
  tl.apply({ events: [...['s1', 's2'].flatMap((id) => [{ ...tool(id, 'Read', { file_path: `/p/${id}` })[0], agent: 'ag' }])] });
  const inner = byClass(agent, 'chat-toolgroup');
  assert.equal(inner.length, 1);
  assert.equal(lineText(inner[0]), 'Reading s2 and 1 more', 'two reads that still run');
});

test('the line says what runs now, and calls that never ran apart', () => {
  const tl = timeline();
  tl.apply({ reset: true, events: [{ kind: 'user', text: 'go', i: n++ }, ...reads(['c1']), ...ran('c2', 'Edit', { file_path: '/p/a.js', old_string: 'a\n', new_string: 'b\nc\n' }), ...tool('c3', 'Bash', { command: 'npm test' })], next: n });
  const [g] = byClass(tl.el, 'chat-toolgroup');
  assert.equal(lineText(g), 'Read 1 file, edited 1 file +2 −1 · running npm test');
  tl.apply({ events: [{ kind: 'tool-result', id: 'c3', ok: false, text: 'Permission to use Bash has been denied.', i: n++ }] });
  assert.equal(lineText(g), 'Read 1 file, edited 1 file +2 −1 · 1 not run');
  assert.equal(W.groupWords([{ name: 'Grep', fate: 'ok' }, { name: 'WebFetch', fate: 'ok' }, { name: 'TodoWrite', fate: 'ok' }, { name: 'Skill', fate: 'ok' }, { name: 'mcp__github__x', fate: 'ok' }]).line, 'Searched once, fetched 1 page, called github once, used 1 skill, updated the to-do list');
  assert.equal(W.groupWords([{ name: 'Monitor', fate: 'ok' }, { name: 'SendMessage', fate: 'ok' }]).line, 'Used 2 tools');
});

test('what Allow everything let through is said on the call\'s own row; its own row only in Verbose', () => {
  const tl = timeline();
  tl.apply({ reset: true, events: [{ kind: 'user', text: 'go', i: n++ }, ...ran('p1', 'Bash', { command: 'rm -rf build' }), { kind: 'allowed', toolId: 'p1', tool: 'Bash', what: 'rm -rf build', by: 'all', i: n++ }, ...ran('p2', 'Bash', { command: 'rm x' }), { kind: 'allowed', toolId: 'p2', tool: 'Bash', what: 'rm x', i: n++ }, { kind: 'allowed', tool: 'Bash', what: 'an older record', by: 'all', i: n++ }], next: n });
  const [c1, c2] = cards(tl.el);
  assert.match(texts(c1).join('|'), /allowed by Allow everything/);
  assert.match(texts(c2).join('|'), /allowed by Hoprig \(bypass\)/);
  assert.equal(byClass(c1, 'when')[0].dataset.tip, 'rm -rf build', 'what was held, as the words\' tip');
  const rows = byClass(tl.el, 'chat-allowed');
  assert.equal(rows.length, 3);
  assert.deepEqual(rows.map((r) => r.classList.contains('chat-allowed-on-card')), [true, true, false], 'an older record without a card: the row as today');
  assert.match(CSS, /\.chat-timeline:not\(\[data-view='verbose'\]\) \.chat-allowed-on-card \{ display: none; \}/, 'hidden outside Verbose');
  assert.equal(byClass(tl.el, 'chat-toolgroup')[0].dataset.many, '1', 'the rows do not split the run');
});

test('a background task\'s end is one line that closes the run; the auto turn\'s head says no reason', () => {
  const tl = timeline();
  tl.apply({ reset: true, events: [{ kind: 'user', text: 'go', i: n++ }, ...reads(['t1', 't2']), { kind: 'task-ended', taskId: 'x1', toolId: 't1', type: 'agent', status: 'completed', title: 'Review the diff', summary: '', at: 1, agent: null, i: n++ }, ...reads(['t3', 't4']), { kind: 'turn-end', ok: true, i: n++ }, { kind: 'turn-start', auto: true, i: n++ }], next: n });
  // The line itself is tasknote.js's (lane tevents): here only that it is drawn once, between the two runs.
  const turn = byClass(tl.el, 'chat-turn')[0];
  const at = turn.children.findIndex((c) => /Review the diff/.test(texts(c).join('')));
  assert.ok(at > 0, 'the line is drawn in the turn');
  assert.deepEqual(turn.children.map((c) => (c.className.includes('chat-toolgroup') ? 'group' : c === turn.children[at] ? 'line' : 'other')).filter((x) => x !== 'other'), ['group', 'line', 'group']);
  assert.equal(byClass(tl.el, 'chat-toolgroup').length, 2, 'it closed the run');
  assert.equal(texts(byClass(tl.el, 'chat-auto')[0]).join(''), 'Claude went on by itself');
});

test('a retry that got its answer folds away outside Verbose; a turn that fails keeps it, tried no more', () => {
  const tl = timeline();
  const retry = { kind: 'notice', level: 'warning', text: 'The provider did not answer (overloaded); trying again…' };
  tl.apply({ reset: true, events: [{ kind: 'user', text: 'go', i: n++ }, { ...retry, i: n++ }, { kind: 'text', blockId: 'q:0', text: 'Here.', i: n++ }, { kind: 'turn-end', ok: true, i: n++ }], next: n });
  const [got] = byClass(tl.el, 'chat-note');
  assert.ok(got.classList.contains('chat-retried'));
  assert.match(CSS, /\.chat-timeline:not\(\[data-view='verbose'\]\) \.chat-retried \{ display: none; \}/);
  tl.apply({ events: [{ kind: 'user', text: 'again', i: n++ }, { ...retry, i: n++ }, { kind: 'turn-end', ok: false, error: 'overloaded', i: n++ }] });
  const failed = byClass(tl.el, 'chat-note').at(-1);
  assert.ok(!failed.classList.contains('chat-retried'));
  assert.equal(texts(failed).join(''), 'The provider did not answer (overloaded).');
});

test('Verbose names the model of each reply, after its time; never a synthetic one', () => {
  const tl = timeline();
  tl.apply({ reset: true, events: [{ kind: 'user', text: 'go', i: n++ }, { kind: 'text', blockId: 'v:0', text: 'Hi.', model: 'claude-opus-5-5', at: Date.now(), i: n++ }, { kind: 'user', text: 'b', i: n++ }, { kind: 'text', blockId: 'v2:0', text: 'No.', model: '<synthetic>', at: Date.now(), i: n++ }], next: n });
  const slots = byClass(tl.el, 'chat-modelslot');
  assert.equal(slots.length, 2);
  assert.deepEqual(texts(slots[0]), ['Opus 5.5']);
  assert.deepEqual(texts(slots[1]), []);
  assert.match(CSS, /\.chat-timeline:not\(\[data-view='verbose'\]\) \.chat-modelslot \{ display: none; \}/);
});

test('a code review card: its own row, open in every view with its list, a head in plain words; Fix fills the box', async () => {
  const { inputView } = await import('../../web/chat/tools.js');
  const put = [];
  const one = { level: 'high', findings: [{ file: 'src/a.js', line: 3, summary: 'Off by one.', failure_scenario: 'x' }] };
  const box = inputView({ name: 'ReportFindings', toolKind: 'other', input: one }, '/p', (t) => put.push(t));
  byClass(box, 'chat-find-fix')[0].listeners.click({});
  assert.deepEqual(put, ['Fix finding 1: Off by one. (src/a.js:3)'], 'the chat\'s own way into the box');
  assert.equal(W.toolLine('ReportFindings', one).verb, 'Code review');
  assert.equal(W.toolLine('ReportFindings', one).detail, '1 finding');
  assert.equal(W.toolLine('ReportFindings', { findings: [one.findings[0], one.findings[0], one.findings[0]] }).detail, '3 findings');
  assert.equal(W.toolLine('ReportFindings', { findings: [] }).detail, 'no findings');
  for (const v of ['normal', 'thinking', 'verbose']) {
    const tl = timeline();
    tl.setView(v);
    tl.apply({ reset: true, events: [{ kind: 'user', text: 'review', i: n++ }, ...reads(['f1', 'f2']), ...ran('rf', 'ReportFindings', one, { ok: true, text: '1 finding reported.' }), ...reads(['f3', 'f4'])], next: n });
    const card = cards(tl.el).find((c) => c.call().name === 'ReportFindings');
    assert.equal(card.open, true, `open in ${v}`);
    assert.ok(!byClass(tl.el, 'chat-toolgroup').some((g) => g.contains(card)), `its own row in ${v}`);
    assert.equal(byClass(tl.el, 'chat-toolgroup').filter((g) => g.dataset.many).length, 2, 'it closes the run');
    assert.match(texts(card).join('|'), /^Code review\|1 finding/);
    assert.doesNotMatch(texts(card).join('|'), /finding reported|ReportFindings/, 'Claude Code\'s own result line is not shown again');
    tl.setView(v === 'verbose' ? 'normal' : 'verbose');
    tl.setView(v);
    assert.equal(card.open, true, `still open after a change of view (${v})`);
  }
});

test('the page hands the message box to the chat cards (Fix this one, Fix all)', () => {
  const page = fs.readFileSync(new URL('../../web/chat/page.js', import.meta.url), 'utf8');
  assert.match(page, /fill: \(t\) => composer\.putBack\(t\)/);
});
