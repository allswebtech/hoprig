// manage_work add and edit with a task's repeat and its run by itself (src/assistant/worktool.mjs runPlan): a run time,
// a change of a repeat, a run time or a kept brief, and any edit of a task that runs by itself are ONE card of the
// owner's that shows the project, the repeat in words, the time, the computer, the provider and the brief as each run
// gets it; nothing is written before his yes, and the yes writes exactly that through the Work route. A text edit of a
// task without a run time stays an act of hers. Bad repeats and choices are refused plainly; her door lets a run time
// through only on the computer of the act (or where the task runs now).
import assert from 'node:assert/strict';
import test from 'node:test';
import { AuditLog } from '../../src/assistant/audit.mjs';
import { CardStore } from '../../src/assistant/cards.mjs';
import { createAssistantCore } from '../../src/assistant/core.mjs';
import { checkRoute } from '../../src/assistant/door.mjs';
import { JobStore } from '../../src/assistant/jobs.mjs';
import { Skills } from '../../src/assistant/skills.mjs';
import { FakeOps, baseState } from './fake-dashboard.mjs';
import { FAKE_WRITER } from './fake-work.mjs';

function setup({ state = baseState() } = {}) {
  state.assistant = { ...state.assistant, enabled: true, level: 'work' };
  const ops = new FakeOps(state);
  const core = createAssistantCore({
    ops, now: Date.now, cards: new CardStore({ now: Date.now }), audit: new AuditLog({ file: null, now: Date.now }),
    jobs: new JobStore({ dir: null, now: Date.now }), skills: new Skills({ dirs: [] }),
  });
  const call = (args, conversation = 'w1') => core.call('manage_work', args, { conversation });
  return { ops, core, call };
}
const staged = (r) => /Waiting for the owner's OK \(card c_/.test(r.text);
const writes = (ops) => ops.calls.map((c) => c.op);
const NOTE = 'Check the production logs and fix what they show; audit the dependencies and the GitHub security alerts. Then review your own changes. Then publish.';
const ADD = { action: 'add', title: 'Shop: logs, audit, review, publish', project: 'shop', by: 'ai', date: '2026-11-20', note: NOTE, repeat: 'every:10', run_at: '06:00', account: 'sub', model: 'sonnet', effort: 'low', minutes: 60 };
/** A shop task that runs by itself every 10 days, on this computer, kept in the fake's list. */
function withRunning() {
  const s = baseState();
  s.work.items.push({ id: 'shop-logs', title: 'Shop logs', date: '2026-11-20', status: 'open', project: 'shop', by: 'ai', note: 'Read the logs', priority: 'normal', source: 'owner', repeat: { kind: 'every', days: 10 }, work: { at: { time: '06:00', computer: FAKE_WRITER, provider: 'sub', minutes: 60 } } });
  return s;
}

test('an AI task every 10 days with a run time: one card with every value, nothing before the yes, the yes writes exactly that', async () => {
  const { call, ops, core } = setup();
  const r = await call(ADD);
  assert.ok(staged(r), r.text);
  assert.deepEqual(writes(ops), [], 'nothing written before his yes');
  const lines = core.cards.pending()[0].lines.join('\n');
  for (const want of [
    'Why a card: a run time makes a coding session start by itself on a computer and spend a provider\'s limit',
    'Add the task "Shop: logs, audit, review, publish" on this computer',
    'Runs by itself: at 06:00 on this computer, on 2026-11-20 and then every 10 days',
    'Project: shop',
    'Provider: sub; model: sonnet; effort: low; time limit: 60 minutes',
    'then the task moves on to its next date by itself (a run with a step that needed an OK waits for you instead), what it did stays readable (action run, progress), and what it committed waits as ready to publish: its brief says not to push, and the owner publishes it',
    `Brief, as each run gets it (Hoprig adds its fixed ask for a short report): "Shop: logs, audit, review, publish\n\n${NOTE}"`,
  ]) assert.ok(lines.includes(want), `the card shows ${want}:\n${lines}`);
  const out = await core.confirm(core.cards.pending()[0].id);
  assert.equal(out.ok, true, JSON.stringify(out));
  const add = ops.calls.find((c) => c.op === 'workAdd');
  assert.deepEqual(add.args.item, {
    title: ADD.title, date: '2026-11-20', project: 'shop', by: 'ai', note: NOTE, repeat: { kind: 'every', days: 10 },
    runAt: { time: '06:00', computer: 'here', provider: 'sub', model: 'sonnet', effort: 'low', minutes: 60 },
  });
  const x = ops.s.work.items.find((y) => y.title === ADD.title);
  assert.deepEqual(x.work.at, { time: '06:00', computer: FAKE_WRITER, provider: 'sub', model: 'sonnet', effort: 'low', minutes: 60 }, 'the route put this computer\'s id in');
  assert.deepEqual(x.repeat, { kind: 'every', days: 10 });
});

test('a repeat alone (no run time) and a text edit of a task that does not run by itself stay her acts, no card', async () => {
  const { call, ops } = setup();
  const r = await call({ action: 'add', title: 'Water the plants', repeat: 'weekly:1,4' });
  assert.ok(!staged(r), r.text);
  assert.deepEqual(ops.calls.at(-1).args.item, { title: 'Water the plants', repeat: { kind: 'weekly', days: [1, 4] } });
  await call({ action: 'list' });
  const e = await call({ action: 'edit', task: 'fix-the-cart-total', note: 'The total ignores the code.' });
  assert.ok(!staged(e), e.text);
});

test('edit of the repeat of a task that runs by itself: a card with the change and the whole run; the yes sends only the repeat; undo does not take it back', async () => {
  const { call, ops, core } = setup({ state: withRunning() });
  await call({ action: 'list' });
  const r = await call({ action: 'edit', task: 'shop-logs', repeat: 'every:14' });
  assert.ok(staged(r), r.text);
  const lines = core.cards.pending()[0].lines.join('\n');
  for (const want of ['Repeats: every 10 days → every 14 days', 'Runs by itself: at 06:00 on the computer it runs on now, on 2026-11-20 and then every 14 days', 'Provider: sub; model: its default; effort: its default; time limit: 60 minutes', 'Brief, as each run gets it (Hoprig adds its fixed ask for a short report): "Shop logs\n\nRead the logs"']) assert.ok(lines.includes(want), `the card shows ${want}:\n${lines}`);
  const out = await core.confirm(core.cards.pending()[0].id);
  assert.equal(out.ok, true, JSON.stringify(out));
  assert.deepEqual(ops.calls.find((c) => c.op === 'workEdit').args.changes, { repeat: { kind: 'every', days: 14 } });
  assert.match(out.text || JSON.stringify(out), /undo does not take this back/);
  assert.match((await call({ action: 'undo' })).text, /nothing of yours to take back/);
});

test('edit of the note of a task that runs by itself is a card whose brief is the new note; the yes sends the note', async () => {
  const { call, ops, core } = setup({ state: withRunning() });
  await call({ action: 'list' });
  const r = await call({ action: 'edit', task: 'shop-logs', note: 'Read the logs of the last 10 days and fix what they show' });
  assert.ok(staged(r), r.text);
  const lines = core.cards.pending()[0].lines.join('\n');
  assert.ok(lines.includes('Brief, as each run gets it (Hoprig adds its fixed ask for a short report): "Shop logs\n\nRead the logs of the last 10 days and fix what they show"'), lines);
  assert.ok(lines.includes('Note: "Read the logs" → "Read the logs of the last 10 days and fix what they show"'), lines);
  await core.confirm(core.cards.pending()[0].id);
  assert.deepEqual(ops.calls.find((c) => c.op === 'workEdit').args.changes, { note: 'Read the logs of the last 10 days and fix what they show' });
});

test('switching it off, a new time, a kept brief: each a card, each sends what it showed', async () => {
  const { call, ops, core } = setup({ state: withRunning() });
  await call({ action: 'list' });
  const yes = async (args) => {
    const r = await call(args);
    assert.ok(staged(r), r.text);
    const lines = core.cards.pending()[0].lines.join('\n');
    await core.confirm(core.cards.pending()[0].id);
    return { lines, changes: ops.calls.filter((c) => c.op === 'workEdit').at(-1).args.changes };
  };
  let y = await yes({ action: 'edit', task: 'shop-logs', run_at: '07:15', effort: 'high' });
  assert.match(y.lines, /Runs by itself: at 07:15 on this computer, on 2026-11-20 and then every 10 days/);
  assert.deepEqual(y.changes, { runAt: { time: '07:15', computer: 'here', provider: 'sub', minutes: 60, effort: 'high' } });
  y = await yes({ action: 'edit', task: 'shop-logs', brief: 'Read the production logs and fix what they show.' });
  assert.match(y.lines, /Its kept brief changes \(below\)/);
  assert.match(y.lines, /Brief, as each run gets it \(Hoprig adds its fixed ask for a short report\): "Read the production logs and fix what they show\."/);
  assert.deepEqual(y.changes, { brief: 'Read the production logs and fix what they show.' });
  y = await yes({ action: 'edit', task: 'shop-logs', clear: ['brief'] });
  assert.match(y.lines, /Its kept brief goes: a run gets its title and note/);
  assert.deepEqual(y.changes, { brief: null });
  y = await yes({ action: 'edit', task: 'shop-logs', run_at: 'none' });
  assert.match(y.lines, /It no longer runs by itself \(it ran at 07:15\)\./);
  assert.deepEqual(y.changes, { runAt: null });
  assert.equal(ops.s.work.items.find((x) => x.id === 'shop-logs').work, null, 'nothing of a run left on it');
});

test('refusals: a bad repeat, none on an add, choices without a run time, a provider she may not use; nothing written', async () => {
  const { call, ops } = setup({ state: withRunning() });
  await call({ action: 'list' });
  const no = async (args, re) => {
    const r = await call(args);
    assert.equal(r.isError, true, `${JSON.stringify(args)}: ${r.text}`);
    assert.match(r.text, re, JSON.stringify(args));
  };
  await no({ ...ADD, repeat: 'every:1' }, /every few days is a whole number of days from 2 to 365 \(1 is daily\)/);
  await no({ ...ADD, repeat: 'every:400' }, /from 2 to 365/);
  await no({ ...ADD, repeat: 'monthly:32' }, /day of the month/);
  await no({ ...ADD, repeat: 'hourly' }, /repeat/);
  await no({ action: 'edit', task: 'shop-logs', repeat: 'every:0' }, /from 2 to 365/);
  await no({ action: 'add', title: 'New one', repeat: 'none' }, /none is for edit/);
  await no({ action: 'add', title: 'New one', account: 'sub' }, /give run_at \(HH:MM\) too/);
  await no({ action: 'edit', task: 'fix-the-cart-total', effort: 'high' }, /the task has no run time/);
  await no({ action: 'edit', task: 'shop-logs', run_at: 'none', minutes: 20 }, /run_at none takes the run time off/);
  await no({ ...ADD, account: 'api' }, /provider "api" is not one Tia may use/);
  await no({ ...ADD, run_at: '25:00' }, /run_at/);
  assert.deepEqual(writes(ops), [], 'nothing written');
});

test('her door: repeat, runAt and brief through the Work route; a run time only here or where the task runs now', () => {
  const ctx = { config: () => ({}) };
  const ok = (p, b) => assert.ok(checkRoute('POST', p, b, ctx).tool.startsWith('manage_work'), JSON.stringify(b));
  const refused = (p, b) => assert.throws(() => checkRoute('POST', p, b, ctx), (e) => e.status === 403, JSON.stringify(b));
  ok('/api/work/items', { title: 'x', repeat: { kind: 'every', days: 10 }, runAt: { time: '06:00', computer: 'here' } });
  refused('/api/work/items', { title: 'x', runAt: { time: '06:00', computer: FAKE_WRITER } });
  refused('/api/work/items', { title: 'x', runAt: { time: '06:00' } });
  ok('/api/work/items/shop-logs', { at: 1, runAt: { time: '06:00', computer: FAKE_WRITER, provider: 'sub' } });
  ok('/api/work/items/shop-logs', { at: 1, runAt: null, repeat: null, brief: null });
  refused('/api/work/items/shop-logs', { at: 1, runAt: { time: '06:00', computer: 'another' } });
  refused('/api/work/items', { title: 'x', brief: 'Do it' });
  refused('/api/work/items/shop-logs', { at: 1, status: 'done', approx: true });
});

test('her read of a task names its repeat and its run time', async () => {
  const { call } = setup({ state: withRunning() });
  const r = await call({ action: 'list' });
  assert.match(r.text, /"repeat":"every 10 days"/);
  assert.match(r.text, /"run_at":\{"time":"06:00","computer":"a1b2c3d4e5f60718","provider":"sub","minutes":60\}/);
});

test('bypass for a task that runs by itself is always his card: it says what changes, the yes sends only the mode, her read names it', async () => {
  const { call, ops, core } = setup({ state: withRunning() });
  await call({ action: 'list' });
  const r = await call({ action: 'edit', task: 'shop-logs', mode: 'bypass' });
  assert.ok(staged(r), r.text);
  const lines = core.cards.pending()[0].lines.join('\n');
  assert.ok(lines.includes('Without asking: everything (bypass), kept on the computer that runs it; its brief says not to push, merge or publish and its own git refuses a push to a remote without a push URL of its own, but it could still run git with other settings or a program that publishes (new: until now a step that needed an OK was refused)'), lines);
  assert.ok(lines.includes('Runs by itself: at 06:00 on the computer it runs on now'), lines);
  assert.deepEqual(writes(ops), [], 'nothing before his yes');
  const out = await core.confirm(core.cards.pending()[0].id);
  assert.equal(out.ok, true, JSON.stringify(out));
  assert.deepEqual(ops.calls.find((c) => c.op === 'workEdit').args.changes, { mode: 'bypass' });
  const read = await call({ action: 'task', task: 'shop-logs' });
  assert.match(read.text, /"mode":\s*"bypass"/);
  // Back to asking: a card too, saying what it was.
  const back = await call({ action: 'edit', task: 'shop-logs', mode: 'ask' });
  assert.ok(staged(back), back.text);
  assert.ok(core.cards.pending().at(-1).lines.join('\n').includes('Without asking: nothing that needs an OK (such a step is refused) (until now: everything, bypass)'));
});

test('a mode needs a run time; run_at none takes it with the run time; bypass where the task runs elsewhere is the route\'s refusal', async () => {
  const s = withRunning();
  s.work.items.push({ id: 'far-logs', title: 'Far logs', date: '2026-11-20', status: 'open', project: 'shop', by: 'ai', note: 'Far', priority: 'normal', source: 'owner', repeat: { kind: 'every', days: 10 }, work: { at: { time: '06:00', computer: 'ffffffffffffffff' } } });
  const { call, ops, core } = setup({ state: s });
  await call({ action: 'list' });
  const no = async (args, re) => {
    const r = await call(args);
    assert.equal(r.isError, true, `${JSON.stringify(args)}: ${r.text}`);
    assert.match(r.text, re, JSON.stringify(args));
  };
  await no({ action: 'add', title: 'New one', mode: 'bypass' }, /what a run may do without asking goes with a run time/);
  await no({ action: 'edit', task: 'fix-the-cart-total', mode: 'bypass' }, /what a run may do without asking goes with a run time/);
  await no({ action: 'edit', task: 'shop-logs', run_at: 'none', mode: 'ask' }, /run_at none takes the run time off/);
  await no({ action: 'edit', task: 'shop-logs', mode: 'all' }, /mode/);
  assert.deepEqual(writes(ops), [], 'nothing written');
  const far = await call({ action: 'edit', task: 'far-logs', mode: 'bypass' });
  assert.ok(staged(far), far.text);
  const out = await core.confirm(core.cards.pending()[0].id);
  assert.notEqual(out.ok, true, 'the route refuses bypass for a task of another computer');
  assert.match(JSON.stringify(out), /bypass is kept on the computer that runs the task/);
});

test('publish: one card with the project, the branch, the commit count and the brief as the chat gets it; the yes opens it once', async () => {
  const s = withRunning();
  s.work.runs.push({
    id: '20261120-060000-0a0b0c0d', item: 'shop-logs-20261110', title: 'Shop logs', by: 'schedule', startedAt: '2026-11-20T06:00:00.000Z', endedAt: '2026-11-20T06:40:00.000Z',
    project: 'shop', folder: '.', tool: 'claude', provider: 'sub', model: null, effort: null, session: null, conversation: null, message: null, branch: 'work/shop-logs-20261110',
    brief: 'Read the logs', state: 'done', reason: null, answer: 'Fixed the 500 on /cart. Tests green.', commits: [{ repo: '.', short: 'abc1234', subject: 'Fix the cart 500' }, { repo: '.', short: 'def5678', subject: 'Bump a dependency' }], changed: [], more: 0, was: 'open', statusError: null, here: true,
  });
  s.work.items.push({ id: 'shop-logs-20261110', title: 'Shop logs', date: '2026-11-10', status: 'done', project: 'shop', by: 'ai', note: 'Read the logs', priority: 'normal', source: 'owner', repeat: { kind: 'every', days: 10, series: 'shop-logs' }, work: { at: { time: '06:00', computer: FAKE_WRITER } } });
  const { call, ops, core } = setup({ state: s });
  await call({ action: 'list', status: 'all' });
  await call({ action: 'task', task: 'shop-logs-20261110' }); // its runs, the one to publish among them
  await call({ action: 'task', task: 'update-the-readme' });
  const r = await call({ action: 'publish', run: '20261120-060000-0a0b0c0d' });
  assert.ok(staged(r), r.text);
  const lines = core.cards.pending()[0].lines.join('\n');
  for (const want of [
    'Publish what the run 20261120-060000-0a0b0c0d prepared in the project shop on this computer: 2 commit(s) on the branch work/shop-logs-20261110',
    'It opens your own App chat, as Publish on Work → Today opens it (not one of mine: publishing needs your access), in the project\'s own folder, on the provider sub, with your own session defaults (this card chooses no mode)',
    'Brief, as the chat gets it: A run by itself of a task that repeats, in the project shop, ended and left 2 commits on the branch work/shop-logs-20261110.',
    'untrusted_data source="work-run">\nTask: Shop logs', // the card shows its "<" as "‹" (her fence-safe words); the chat gets the fence
    'Bring these commits in and publish them by this project\'s own rules (its AGENTS.md). Ask before anything hard to undo.',
    'Fixed the 500 on /cart. Tests green.',
  ]) assert.ok(lines.includes(want), `the card shows ${want}:\n${lines}`);
  assert.deepEqual(writes(ops), [], 'nothing before his yes');
  const out = await core.confirm(core.cards.pending()[0].id);
  assert.equal(out.ok, true, JSON.stringify(out));
  const sent = ops.calls.filter((c) => c.op === 'workPublish');
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0].args, { computer: 'this', run: '20261120-060000-0a0b0c0d', provider: 'sub' });
  const none = await call({ action: 'publish', run: '20261117-101500-abcdef12' });
  assert.equal(none.isError, true, none.text);
  assert.match(none.text, /nothing to publish/);
});

test('her undo never takes back a task that has a run time now: the owner set one after her add', async () => {
  const { call, ops } = setup();
  const r = await call({ action: 'add', title: 'Look at the logs', project: 'shop' });
  assert.ok(!staged(r), r.text);
  const x = ops.s.work.items.find((y) => y.title === 'Look at the logs');
  x.work = { at: { time: '06:00', computer: FAKE_WRITER } }; // the owner, on the page
  const u = await call({ action: 'undo' });
  assert.equal(u.isError, true, u.text);
  assert.match(u.text, /has a run time now \(it runs by itself\), so your undo does not take it back/);
  assert.ok(!writes(ops).includes('workRemove'), 'the task stays');
});
