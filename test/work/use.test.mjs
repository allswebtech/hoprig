// The weekly line (src/work/use.mjs): what each finished piece of work cost, kept on this computer, one plain line for
// this week beside last week, a small table by kind, and the one row that asks whether code should go to a stronger
// model. All on made-up records: the line, the alarm only at 10 tasks and 15 points, never a move down.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

const state = fs.mkdtempSync(path.join(os.tmpdir(), 'hoprig-use-'));
process.env.HOPRIG_STATE_DIR = state;
test.after(() => fs.rmSync(state, { recursive: true, force: true }));
const U = await import('../../src/work/use.mjs');

const NOW = Date.parse('2026-11-29T12:00:00.000Z');
const DAY = 86_400_000;
let n = 0;
/** A made record, `ago` days before NOW. */
const rec = (ago, x = {}) => ({ id: `t${++n}`, at: new Date(NOW - ago * DAY).toISOString(), source: 'mission', kind: 'coder', tokens: 10_000, minutes: 10, first: true, ...x });
const many = (count, ago, x) => Array.from({ length: count }, () => rec(ago, x));

test('tokens are written short', () => {
  assert.equal(U.shortCount(999), '999');
  assert.equal(U.shortCount(380_400), '380k');
  assert.equal(U.shortCount(1_240_000), '1.2M');
});

test('a record that is not whole is refused, a whole one is kept as plain numbers', () => {
  assert.equal(U.cleanRecord({ id: 'a' }), null);
  assert.equal(U.cleanRecord({ ...rec(1), kind: 'cook' }), null);
  assert.equal(U.cleanRecord({ ...rec(1), tokens: -4 }), null);
  const r = U.cleanRecord({ ...rec(1), project: 'shop', models: ['sonnet', 5], extra: 'x', first: 'yes' });
  assert.deepEqual(r.models, ['sonnet']);
  assert.equal(r.first, null);
  assert.equal(r.extra, undefined);
});

test('the line says this week beside last week, in the words of the design', () => {
  const list = [...many(41, 2, { tokens: 380_000, minutes: 11, first: true }), ...many(7, 3, { first: false, tokens: 380_000, minutes: 11 }), ...many(30, 9, { tokens: 520_000, minutes: 15, first: true })];
  const w = U.weekLine(list, NOW);
  assert.equal(w.line, 'This week: 48 tasks done, 380k tokens and about 11 min each, 41 right first time. Last week: 30 tasks, 520k tokens and about 15 min each, 30 right first time.');
});

test('with nothing last week the line says only this week; with nothing at all there is no line', () => {
  assert.equal(U.weekLine(many(2, 1, { tokens: 4000, minutes: 3 }), NOW).line, 'This week: 2 tasks done, 4k tokens and about 3 min each, 2 right first time.');
  assert.equal(U.weekLine([], NOW), null);
  assert.equal(U.weekLine(many(3, 40), NOW), null, 'older than two weeks is not shown');
  assert.match(U.weekLine(many(1, 10, { tokens: 1000, minutes: 2 }), NOW).line, /^This week: nothing yet\. Last week: 1 task, 1k tokens and about 2 min each, 1 right first time\.$/);
});

test('right first time counts only the work that had a check', () => {
  const w = U.weekLine([...many(4, 1, { kind: 'chat', first: null, tokens: 1000, minutes: 1 })], NOW);
  assert.equal(w.line, 'This week: 4 tasks done, 1k tokens and about 1 min each.');
});

test('the tokens part shows only when reported: the line of the design', () => {
  const w = U.weekLine(many(4, 1, { kind: 'chat', first: null, tokens: null, minutes: 28 }), NOW);
  assert.equal(w.line, 'This week: 4 tasks done, about 28 min each.');
  assert.doesNotMatch(w.line, /not reported|Nothing last week/);
  assert.equal(U.weekLine(many(1, 1, { first: null, tokens: null, minutes: null }), NOW).line, 'This week: 1 task done.');
});

test('the table has one row per kind that has work, this week beside last week', () => {
  const list = [...many(3, 1, { kind: 'runner' }), ...many(2, 2, { kind: 'coder', first: false }), ...many(1, 8, { kind: 'coder' }), ...many(5, 1, { kind: 'chat', first: null })];
  const t = U.weekTable(list, NOW);
  assert.deepEqual(t.rows.map((r) => r.kind), ['runner', 'coder', 'chat']);
  const coder = t.rows.find((r) => r.kind === 'coder');
  assert.equal(coder.label, 'Code');
  assert.equal(coder.now.tasks, 2);
  assert.equal(coder.now.right, 0);
  assert.equal(coder.before.tasks, 1);
  assert.equal(t.rows.find((r) => r.kind === 'chat').label, 'Plain chats');
  assert.equal(coder.nowText, '2 tasks · 10k · 10 min · 0 right');
  assert.equal(coder.beforeText, '1 task · 10k · 10 min · 1 right');
  assert.equal(t.rows.find((r) => r.kind === 'runner').beforeText, '-');
  assert.equal(t.rows.find((r) => r.kind === 'chat').nowText, '5 tasks · 10k · 10 min', 'no check, no right count');
});

test('the alarm asks only at 10 tasks this week and 15 points below the four weeks before', () => {
  const before = many(20, 12, { kind: 'coder', first: true }); // 100 percent
  const nine = many(9, 1, { kind: 'coder', first: false });
  assert.equal(U.alarm([...before, ...nine], NOW), null, 'nine tasks are too few');
  const ten = [...many(6, 1, { kind: 'coder', first: true }), ...many(4, 1, { kind: 'coder', first: false })]; // 60 percent
  const a = U.alarm([...before, ...ten], NOW);
  assert.equal(a.kind, 'coder');
  assert.equal(a.now, 6);
  assert.equal(a.tasks, 10);
  assert.equal(a.beforeRight, 20);
  assert.equal(a.beforeTasks, 20);
  assert.equal(a.model, 'fable');
  assert.equal(a.text, 'Code tasks were right first time 6 of 10 this week (20 of 20 before). Use Fable for code?');
  // 10 points below is not enough: 9 of 10 against all of them
  const near = [...many(20, 12, { kind: 'coder', first: true }), ...many(7, 1, { kind: 'coder', first: true }), ...many(1, 1, { kind: 'coder', first: false })];
  assert.equal(U.alarm([...near, ...many(2, 1, { kind: 'coder', first: true })], NOW), null);
});

test('the alarm never has a move down: the thinker has none above it and chats have no check', () => {
  const before = (k) => many(20, 12, { kind: k, first: true });
  const bad = (k) => many(10, 1, { kind: k, first: false });
  assert.equal(U.alarm([...before('thinker'), ...bad('thinker')], NOW), null);
  assert.equal(U.alarm([...before('chat'), ...bad('chat')], NOW), null);
  assert.equal(U.alarm([...before('runner'), ...bad('runner')], NOW).model, 'opus', 'one kind up from the runner, never a lower one');
  for (const k of ['runner', 'coder']) assert.ok(U.rank(U.UP[k]) > U.rank(U.OWN[k]), `${k} goes up`);
});

test('records are kept in a file of this computer, once each, the newest of an id winning', () => {
  U.keepUse(rec(1, { id: 'chat:abc', source: 'chat', kind: 'chat', tokens: 100 }));
  U.keepUse(rec(1, { id: 'chat:abc', source: 'chat', kind: 'chat', tokens: 900 }));
  U.keepUse(rec(1, { id: 'mission:m:1' }));
  const got = U.readUse();
  assert.equal(got.length, 2);
  assert.equal(got.find((r) => r.id === 'chat:abc').tokens, 900);
  assert.ok(fs.existsSync(path.join(state, 'work-use.jsonl')));
  fs.appendFileSync(path.join(state, 'work-use.jsonl'), 'not json\n{"id":1}\n');
  assert.equal(U.readUse().length, 2, 'a damaged line is passed over');
});

test('the owner answers the alarm: Use sets the override, Keep silences it for four weeks, Undo takes it back', () => {
  const before = many(20, 12, { kind: 'coder', first: true });
  const ten = many(10, 1, { kind: 'coder', first: false });
  const list = [...before, ...ten];
  assert.ok(U.alarm(list, NOW, U.readChoices()));
  U.choose('coder', 'use', NOW);
  assert.equal(U.overrideFor('coder'), 'fable');
  assert.equal(U.alarm(list, NOW, U.readChoices()), null, 'answered: no second row');
  U.choose('coder', 'undo', NOW);
  assert.equal(U.overrideFor('coder'), null);
  assert.ok(U.alarm(list, NOW, U.readChoices()));
  U.choose('coder', 'keep', NOW);
  assert.equal(U.alarm(list, NOW, U.readChoices()), null);
  const later = NOW + 29 * DAY;
  const again = [...many(20, 12, { kind: 'coder', first: true }), ...many(10, 1, { kind: 'coder', first: false })].map((r) => ({ ...r, at: new Date(Date.parse(r.at) + 29 * DAY).toISOString() }));
  assert.ok(U.alarm(again, later, U.readChoices()), 'asked again after four weeks');
  assert.equal(U.overrideFor('coder'), null, 'Keep changes nothing');
  assert.throws(() => U.choose('thinker', 'use', NOW), /no stronger/);
  assert.throws(() => U.choose('coder', 'down', NOW), /use, keep or undo/);
});

test('the cache note names a provider that reported no cache reads over 20 or more turns', () => {
  const quiet = many(1, 1, { kind: 'chat', first: null, provider: 'gateway', cacheSilent: true });
  assert.equal(U.cacheNote([...quiet, ...many(2, 1)], NOW), 'Cache: not reported by gateway.');
  assert.equal(U.cacheNote(many(2, 1), NOW), null);
});

// ---------- where the records come from ----------

const task = (x = {}) => ({ id: 'task-1', title: 'a task', role: 'developer', model: 'opus', state: 'done', fixes: 0, firstPass: true, runs: [{ id: 'r1', provider: 'main', tokens: 1000, minutes: 4 }, { id: 'r2', provider: 'main', tokens: 500, minutes: 2.5 }], ...x });
const mission = (tasks, x = {}) => ({ id: 'm-20261129-abcdef', project: 'shop', createdAt: new Date(NOW - 3 * DAY).toISOString(), endedAt: new Date(NOW - 2 * DAY).toISOString(), line: [], tasks, ...x });

test('a finished mission task becomes one record: its kind by the role, its sums over its runs, its first time', () => {
  const got = U.missionRecords([mission([task(), task({ id: 'task-2', role: 'ops', model: 'sonnet', firstPass: false, fixes: 2, state: 'his' }), task({ id: 'task-3', state: 'running' }), task({ id: 'task-4', role: null })])], (role) => (role === 'ops' ? 'run' : 'code'));
  assert.equal(got.length, 2, 'only a task that ended, and one with a role');
  assert.equal(got[0].id, 'mission:m-20261129-abcdef:task-1');
  assert.equal(got[0].kind, 'coder');
  assert.equal(got[0].tokens, 1500);
  assert.equal(got[0].minutes, 6.5);
  assert.equal(got[0].first, true);
  assert.equal(got[0].project, 'shop');
  assert.equal(got[1].kind, 'runner');
  assert.equal(got[1].first, false);
  assert.equal(got[1].fixes, 2);
  assert.ok(got.every((r) => U.cleanRecord(r)), 'each is a whole record');
});

test('a task on the strongest model is hard thinking; a task without a first-time verdict has none', () => {
  const got = U.missionRecords([mission([task({ model: 'fable', firstPass: null })])], () => 'code');
  assert.equal(got[0].kind, 'thinker');
  assert.equal(got[0].first, null);
});

test('a Work run that no mission owns is one record without a check; a mission run is not counted twice', () => {
  const runs = [
    { id: 'r-own', state: 'done', model: 'sonnet', project: 'shop', startedAt: new Date(NOW - 2 * DAY).toISOString(), endedAt: new Date(NOW - 2 * DAY + 5 * 60_000).toISOString(), used: { input: 100, output: 50, cacheRead: 9000, cacheWrite: 10 } },
    { id: 'r1', state: 'done', model: 'opus', startedAt: new Date(NOW - 2 * DAY).toISOString(), endedAt: new Date(NOW - 2 * DAY).toISOString(), used: null },
    { id: 'r-run', state: 'running', model: 'opus', startedAt: new Date(NOW).toISOString(), endedAt: null, used: null },
    { id: 'r-look', state: 'done', by: 'look', model: 'opus', startedAt: new Date(NOW).toISOString(), endedAt: new Date(NOW).toISOString(), used: null },
  ];
  const got = U.runRecords(runs, new Set(['r1']));
  assert.equal(got.length, 1);
  assert.equal(got[0].id, 'work:r-own');
  assert.equal(got[0].kind, 'runner');
  assert.equal(got[0].tokens, 160);
  assert.equal(got[0].cached, 9000);
  assert.equal(got[0].minutes, 5);
  assert.equal(got[0].first, null);
});

test('syncing keeps a record once, and a record already kept is not written again', () => {
  const recs = U.missionRecords([mission([task({ id: 'task-9' })])], () => 'code');
  assert.equal(U.keepNew(recs), 1);
  assert.equal(U.keepNew(recs), 0);
});

test('a chat is one record by its conversation: tokens new and cached apart, the minutes from its first to its last message', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hoprig-chat-'));
  const f = path.join(dir, 'c.jsonl');
  const line = (id, t, out, cached) => JSON.stringify({ type: 'assistant', timestamp: new Date(t).toISOString(), message: { id, model: 'claude-sonnet-x', usage: { input_tokens: 10, output_tokens: out, cache_read_input_tokens: cached } } });
  fs.writeFileSync(f, [line('a', NOW - 600_000, 100, 0), line('b', NOW, 200, 0)].join('\n'));
  const r = U.chatRecord({ id: 'chat-1', file: f, project: 'shop', provider: 'main' });
  assert.equal(r.id, 'chat:chat-1');
  assert.equal(r.kind, 'chat');
  assert.equal(r.tokens, 320);
  assert.equal(r.minutes, 10);
  assert.equal(r.first, null);
  assert.equal(r.cacheSilent, false, 'two turns are too few to say the provider reports nothing');
  fs.writeFileSync(f, Array.from({ length: 20 }, (_, i) => line(`m${i}`, NOW - (20 - i) * 1000, 5, 0)).join('\n'));
  assert.equal(U.chatRecord({ id: 'chat-1', file: f }).cacheSilent, true);
  assert.equal(U.chatRecord({ id: 'chat-2', file: path.join(dir, 'none.jsonl') }), null);
  fs.rmSync(dir, { recursive: true, force: true });
});
