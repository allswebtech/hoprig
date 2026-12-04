// Schedules run in local time; these tests fix the zone to one with summer time (US Eastern: clocks go forward
// on 2026-03-08 at 02:00 and back on 2026-11-01 at 02:00).
process.env.TZ = 'America/New_York';

import assert from 'node:assert/strict';
import test from 'node:test';
import * as sch from '../../src/automation/schedules.mjs';
import { cleanSchedule } from '../../src/automation/settings.mjs';
import { fakeDeck, recorder } from './helpers.mjs';

const at = (y, mo, d, h = 0, mi = 0, s = 0) => new Date(y, mo - 1, d, h, mi, s).getTime();
const make = (when, o = {}) => ({ id: 'abcd1', enabled: true, when, action: { type: 'start', dir: '/w', profile: 'sub' }, since: 0, ...o });

/** Tick every `stepMs` from `from` to `to`; returns the slots that ran (as local strings) and the skipped ones. */
function run(schedule, from, to, stepMs, { lateHours = 2, data = {} } = {}) {
  const ran = [];
  const skipped = [];
  schedule = { ...schedule, since: schedule.since || from - 1 }; // made just before the first tick
  for (let t = from; t <= to; t += stepMs) {
    const r = sch.decide({ schedules: [schedule], lateHours, data, now: t });
    data = r.data;
    for (const a of r.actions) (a.type === 'run' ? ran : skipped).push(new Date(a.slot).toString().slice(0, 21));
  }
  return { ran, skipped, data };
}

test('time zone is fixed for these tests', () => {
  assert.equal(new Date(at(2026, 1, 15, 12)).getTimezoneOffset(), 300);
  assert.equal(new Date(at(2026, 7, 15, 12)).getTimezoneOffset(), 240);
});

test('daily across midnight: once per day, at the minute', () => {
  const s = make({ kind: 'daily', time: '23:59' });
  const { ran, skipped } = run(s, at(2026, 6, 1, 23, 50), at(2026, 6, 3, 0, 10), 30_000);
  assert.deepEqual(ran, ['Mon Jun 01 2026 23:59', 'Tue Jun 02 2026 23:59']);
  assert.deepEqual(skipped, []);
});

test('weekly: only on the chosen weekdays', () => {
  const s = make({ kind: 'weekly', time: '09:00', days: [1, 3] }); // Monday, Wednesday
  const { ran } = run(s, at(2026, 6, 1, 0, 0), at(2026, 6, 8, 23, 0), 5 * 60_000);
  assert.deepEqual(ran, ['Mon Jun 01 2026 09:00', 'Wed Jun 03 2026 09:00', 'Mon Jun 08 2026 09:00']);
});

test('summer time starts: a time inside the skipped hour runs once, just after the jump', () => {
  const s = make({ kind: 'daily', time: '02:30' });
  const { ran } = run(s, at(2026, 3, 7, 0, 0), at(2026, 3, 9, 6, 0), 5 * 60_000);
  assert.deepEqual(ran, ['Sat Mar 07 2026 02:30', 'Sun Mar 08 2026 03:30', 'Mon Mar 09 2026 02:30']);
});

test('summer time ends: a time that happens twice runs once', () => {
  const s = make({ kind: 'daily', time: '01:30' });
  const { ran } = run(s, at(2026, 10, 31, 23, 0), at(2026, 11, 1, 6, 0), 5 * 60_000);
  assert.deepEqual(ran, ['Sun Nov 01 2026 01:30']);
});

test('across a clock change a daily 09:00 stays 09:00 local', () => {
  const s = make({ kind: 'daily', time: '09:00' });
  const { data } = run(s, at(2026, 3, 7, 8, 0), at(2026, 3, 7, 10, 0), 60_000);
  const before = data.abcd1.last;
  const after = run(s, at(2026, 3, 8, 8, 0), at(2026, 3, 8, 10, 0), 60_000, { data }).data.abcd1.last;
  assert.equal(new Date(before).getHours(), 9);
  assert.equal(new Date(after).getHours(), 9);
  assert.equal(after - before, 23 * 3600_000, 'the day of the jump is 23 hours long');
});

test('a run missed while the computer was off: inside the grace window it runs once, late', () => {
  const s = make({ kind: 'daily', time: '09:00' });
  const data = { abcd1: { last: at(2026, 6, 1, 9, 0) } };
  // Off from Jun 1 evening to Jun 4 10:30: three missed days, one run.
  const r = sch.decide({ schedules: [s], lateHours: 2, data, now: at(2026, 6, 4, 10, 30) });
  assert.deepEqual(r.actions.map((a) => [a.type, a.late]), [['run', 90 * 60_000]]);
  assert.equal(r.data.abcd1.last, at(2026, 6, 4, 9, 0));
  assert.deepEqual(sch.decide({ schedules: [s], lateHours: 2, data: r.data, now: at(2026, 6, 4, 10, 31) }).actions, []);
});

test('a run missed by more than the grace window is skipped, and logged', async () => {
  const s = make({ kind: 'daily', time: '09:00' });
  const r = sch.decide({ schedules: [s], lateHours: 2, data: { abcd1: { last: at(2026, 6, 1, 9) } }, now: at(2026, 6, 2, 11, 1) });
  assert.deepEqual(r.actions.map((a) => a.type), ['skip']);
  const rec = recorder();
  const deck = fakeDeck();
  await sch.apply(r.actions, { deck, record: rec.record, notify: rec.notify, enqueue: () => {} });
  assert.deepEqual(deck.started, []);
  assert.match(rec.entries[0].outcome, /^missed: 2(\.\d)? hours late/);
  // lateHours 0 still allows a normal, slightly late tick.
  assert.equal(sch.decide({ schedules: [s], lateHours: 0, data: {}, now: at(2026, 6, 2, 9, 0, 20) }).actions[0].type, 'run');
});

test('once: runs on its day and never again', () => {
  const s = make({ kind: 'once', time: '10:00', date: '2026-06-10' });
  const { ran } = run(s, at(2026, 6, 9, 9, 0), at(2026, 6, 12, 12, 0), 10 * 60_000);
  assert.deepEqual(ran, ['Wed Jun 10 2026 10:00']);
  assert.equal(sch.nextSlot(s.when, at(2026, 6, 10, 9, 0)), at(2026, 6, 10, 10, 0));
  assert.equal(sch.nextSlot(s.when, at(2026, 6, 10, 10, 0)), null, 'nothing next once past');
});

test('a schedule made after today\'s time starts tomorrow; a disabled one never runs', () => {
  const s = make({ kind: 'daily', time: '09:00' }, { since: at(2026, 6, 1, 10, 0) });
  const { ran } = run(s, at(2026, 6, 1, 10, 0), at(2026, 6, 2, 10, 0), 10 * 60_000);
  assert.deepEqual(ran, ['Tue Jun 02 2026 09:00']);
  assert.deepEqual(run({ ...s, enabled: false }, at(2026, 6, 1, 10), at(2026, 6, 3, 10), 3600_000).ran, []);
});

test('next run shown for daily and weekly', () => {
  assert.equal(sch.nextSlot({ kind: 'daily', time: '08:00' }, at(2026, 6, 1, 9)), at(2026, 6, 2, 8));
  assert.equal(sch.nextSlot({ kind: 'weekly', time: '08:00', days: [0] }, at(2026, 6, 1, 9)), at(2026, 6, 7, 8));
  assert.equal(sch.lastSlot({ kind: 'weekly', time: '08:00', days: [0] }, at(2026, 6, 1, 9)), at(2026, 5, 31, 8));
});

test('apply: start (first message goes to the queue) and send (to an existing session only)', async () => {
  const deck = fakeDeck([{ name: 'live', kind: 'claude' }]);
  deck.has = async (n) => deck.cards.some((c) => c.name === n);
  const rec = recorder();
  const queued = [];
  const start = make({ kind: 'daily', time: '07:00' }, { label: 'Morning', action: { type: 'start', dir: '/w', profile: 'auto', prompt: 'check the build' } });
  const send = make({ kind: 'daily', time: '07:00' }, { id: 'abcd2', action: { type: 'send', session: 'live', text: 'status?' } });
  const lost = make({ kind: 'daily', time: '07:00' }, { id: 'abcd3', label: 'Lost', action: { type: 'send', session: 'gone', text: 'x' } });
  const actions = [start, send, lost].map((schedule) => ({ type: 'run', schedule, slot: 1, late: 0 }));
  await sch.apply(actions, { deck, record: rec.record, notify: rec.notify, enqueue: (s, t) => queued.push([s, t]) });
  assert.deepEqual(deck.started, [{ dir: '/w', profile: 'auto', mode: 'new' }]);
  assert.deepEqual(queued, [['s1', 'check the build'], ['live', 'status?']]);
  assert.deepEqual(rec.entries.map((e) => e.outcome), ['ok', 'ok', 'failed: there is no session "gone"']);
  assert.equal(rec.notes.length, 1);
  assert.match(rec.notes[0].title, /Lost/);
});

test('schedule validation: plain refusals, strict keys', () => {
  const ok = { when: { kind: 'weekly', time: '07:05', days: [5, 1, 1] }, action: { type: 'start', dir: '/w', profile: 'auto' } };
  assert.deepEqual(cleanSchedule(ok), { enabled: true, when: { kind: 'weekly', time: '07:05', days: [1, 5] }, action: { type: 'start', dir: '/w', profile: 'auto' } });
  const bad = [
    [{ ...ok, cron: '* * * * *' }, /"cron" is not part/],
    [{ ...ok, when: { kind: 'daily', time: '7:05' } }, /09:30/],
    [{ ...ok, when: { kind: 'daily', time: '24:00' } }, /09:30/],
    [{ ...ok, when: { kind: 'weekly', time: '07:00', days: [] } }, /weekday/],
    [{ ...ok, when: { kind: 'weekly', time: '07:00', days: [7] } }, /weekday/],
    [{ ...ok, when: { kind: 'daily', time: '07:00', days: [1] } }, /"days" is not part/],
    [{ ...ok, when: { kind: 'once', time: '07:00', date: '2026-02-30' } }, /real day/],
    [{ ...ok, when: { kind: 'hourly', time: '07:00' } }, /once", "daily" or "weekly/],
    [{ ...ok, action: { type: 'start', dir: 'relative', profile: 'sub' } }, /folder/],
    [{ ...ok, action: { type: 'start', dir: '/w', profile: 'Bad Name' } }, /provider/],
    [{ ...ok, action: { type: 'start', dir: '/w', profile: 'sub', prompt: 'x'.repeat(32 * 1024 + 1) } }, /32 KiB/],
    [{ ...ok, action: { type: 'send', session: '-x', text: 'hi' } }, /session/],
    [{ ...ok, action: { type: 'send', session: 'w', text: '' } }, /empty/],
    [{ ...ok, action: { type: 'exec', cmd: 'rm' } }, /starts a session or sends/],
    [{ ...ok, label: 'two\nlines' }, /one line/],
  ];
  for (const [s, re] of bad) assert.throws(() => cleanSchedule(s), re, JSON.stringify(s));
  assert.throws(() => cleanSchedule(ok, { dirOk: () => false }), /not a folder the dashboard may use/);
  assert.throws(() => cleanSchedule(ok, { profileOk: () => false }), /no provider "auto"/);
});

test('a schedule can start a chat (with that folder\'s last settings) and message an open chat; a terminal stays as before', async () => {
  const ID = '44444444-4444-4444-8444-444444444444';
  const deck = fakeDeck([{ name: `chat:${ID}`, kind: 'chat' }]);
  deck.has = async (n) => deck.cards.some((c) => c.name === n);
  const chats = [];
  const sent = [];
  deck.startChat = async (o) => (chats.push(o), '55555555-5555-4555-8555-555555555555');
  deck.sendChat = async (id, text) => sent.push([id, text]);
  const rec = recorder();
  const queued = [];
  const start = make({ kind: 'daily', time: '07:00' }, { label: 'Morning', action: { type: 'start', in: 'chat', dir: '/w', profile: 'sub', prompt: 'check the build' } });
  const bare = make({ kind: 'daily', time: '07:00' }, { id: 'abcd4', action: { type: 'start', in: 'chat', dir: '/w', profile: 'sub' } });
  const send = make({ kind: 'daily', time: '07:00' }, { id: 'abcd2', action: { type: 'send', session: `chat:${ID}`, text: 'status?' } });
  await sch.apply([start, bare, send].map((schedule) => ({ type: 'run', schedule, slot: 1, late: 0 })), { deck, record: rec.record, notify: rec.notify, enqueue: (s, t) => queued.push([s, t]) });
  assert.deepEqual(chats, [{ dir: '/w', profile: 'sub', text: 'check the build' }, { dir: '/w', profile: 'sub', text: null }], 'the first message goes with the chat');
  assert.deepEqual(sent, [[ID, 'status?']], 'a chat queues a message itself: not through the terminal queue');
  assert.deepEqual(queued, [], 'nothing in the terminal queue');
  assert.deepEqual(deck.started, [], 'no terminal started');
  assert.equal(rec.entries[0].session, 'chat:55555555-5555-4555-8555-555555555555');
  assert.match(rec.entries[0].did, /started "Morning" in a chat/);
  assert.equal(rec.entries[1].did, 'started "start a chat in w on sub"', 'a schedule without a name says "a chat" once');
  assert.equal(sch.describeAction(start.action), 'start a chat in w on sub');
  assert.equal(sch.describeAction(start.action, (p) => (p === 'sub' ? 'Main' : p)), 'start a chat in w on Main', 'Activity shows the provider as the owner named it');
  // In the Schedules list's words: the folder by its name, another coding tool by its name, a chat not by its id.
  assert.equal(sch.describeAction({ ...start.action, dir: '/home/owner/projects/blog', tool: 'opencode' }, () => 'Gateway'), 'start a chat with OpenCode in blog on Gateway');
  assert.equal(sch.describeAction({ type: 'start', dir: '/w/shop', profile: 'sub' }), 'start a session in shop on sub');
  assert.equal(sch.describeAction(send.action), 'send a message to a chat');
  // validation: "in" is chat or terminal; a chat's name is a target; a terminal start keeps its old shape
  assert.deepEqual(cleanSchedule({ when: { kind: 'daily', time: '07:00' }, action: { type: 'start', in: 'chat', dir: '/w', profile: 'sub' } }).action, { type: 'start', dir: '/w', profile: 'sub', in: 'chat' });
  assert.deepEqual(cleanSchedule({ when: { kind: 'daily', time: '07:00' }, action: { type: 'start', in: 'terminal', dir: '/w', profile: 'sub' } }).action, { type: 'start', dir: '/w', profile: 'sub' });
  assert.throws(() => cleanSchedule({ when: { kind: 'daily', time: '07:00' }, action: { type: 'start', in: 'browser', dir: '/w', profile: 'sub' } }), /a chat or in a terminal/);
  assert.equal(cleanSchedule({ when: { kind: 'daily', time: '07:00' }, action: { type: 'send', session: `chat:${ID}`, text: 'hi' } }).action.session, `chat:${ID}`);
  assert.throws(() => cleanSchedule({ when: { kind: 'daily', time: '07:00' }, action: { type: 'send', session: 'chat:nope', text: 'hi' } }), /choose the session/);
});

test('WORKREST-8: a skipped slot is kept as missed, never as ran; the next slot that runs clears it', () => {
  const s = make({ kind: 'daily', time: '09:00' });
  const ranOn1 = { abcd1: { last: at(2026, 6, 1, 9), ran: at(2026, 6, 1, 9) } };
  const r = sch.decide({ schedules: [s], lateHours: 2, data: ranOn1, now: at(2026, 6, 2, 11, 1) });
  assert.deepEqual(r.actions.map((a) => a.type), ['skip']);
  assert.deepEqual(sch.slotsOf(r.data.abcd1), { lastAt: at(2026, 6, 1, 9), missedAt: at(2026, 6, 2, 9) });
  const next = sch.decide({ schedules: [s], lateHours: 2, data: r.data, now: at(2026, 6, 3, 9, 0, 20) });
  assert.deepEqual(next.actions.map((a) => a.type), ['run']);
  assert.deepEqual(sch.slotsOf(next.data.abcd1), { lastAt: at(2026, 6, 3, 9), missedAt: null });
  // A record of an earlier version (only `last`) still reads as the slot that ran.
  assert.deepEqual(sch.slotsOf({ last: at(2026, 6, 1, 9) }), { lastAt: at(2026, 6, 1, 9), missedAt: null });
  assert.deepEqual(sch.slotsOf(undefined), { lastAt: null, missedAt: null });
});

test('WORKREST-3: a schedule without a name hands its sentence to the run, so every line names it the same', async () => {
  const s = make({ kind: 'daily', time: '09:00' }, { action: { type: 'alone', project: 'shop', prompt: 'Look', provider: 'plana', minutes: 30 } });
  const rec = recorder();
  const got = [];
  const alone = async (x) => (got.push(x.label), { waiting: true, why: 'another run of shop works now' });
  await sch.apply([{ type: 'run', schedule: s, slot: 0, late: 0 }], { deck: fakeDeck(), record: rec.record, notify: rec.notify, enqueue: () => {}, label: () => 'Plan A', alone });
  assert.deepEqual(got, ['run by itself in shop for at most 30 minutes on Plan A']);
  assert.equal(rec.entries[0].did, '"run by itself in shop for at most 30 minutes on Plan A" waits to run');
  assert.doesNotMatch(JSON.stringify(rec.entries), /abcd1/, 'never the id');
});
