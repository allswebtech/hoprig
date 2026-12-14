// Every N days (src/work/repeat.mjs kind "every"): counted from the item's date, through the one writer (store.mjs):
// done on time, early or late; a computer that was off (one move on, the days it missed kept, one run, never a burst);
// a month end, a leap day and both clock changes; the checks; a brief kept on a task changed or taken off by an edit;
// and what an older Hoprig, which knows no such kind, does with the item (it keeps it as it is).
process.env.TZ = 'America/New_York';

import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { tempWork } from './helpers.mjs';

const t = tempWork('work-repeat-every');
test.after(() => t.cleanup());
const { workStore, readDoc } = await import('../../src/work/store.mjs');
const { checkRepeat, repeatText, rollRepeats, ruleNext, ruleAtOrBefore, ruleOf, nextOccurrence } = await import('../../src/work/repeat.mjs');
const { decide } = await import('../../src/automation/itemruns.mjs');
const { briefOf } = await import('../../src/work/model.mjs');

const settings = { timeZone: '', ownerId: 'me', saveSubject: 'Update work items' };
const listText = (items) => `${JSON.stringify({ items }, null, 2)}\n`;
let n = 0;
function fresh(day, items = []) {
  const dir = path.join(t.root, `r${++n}`);
  t.repo(dir, { 'README.md': '# brain\n', 'work/tasks.json': listText(items) });
  const place = { file: path.join(dir, 'work', 'tasks.json'), folder: path.join(dir, 'work'), base: dir, label: 'brain/work', fileName: 'tasks.json', kind: 'project', settings };
  let today = day;
  const store = workStore(place, { now: () => new Date(`${today}T12:00:00`) });
  return { place, store, setDay: (d) => (today = d), items: () => readDoc(place.file).doc.items };
}
const every = (days) => ({ kind: 'every', days });

test('done on its day, early or late: the next is its date + N, or the next day of the same count after today', async () => {
  const c = fresh('2026-12-14');
  const a = await c.store.add({ title: 'Check the logs', date: '2026-12-14', repeat: every(10) });
  assert.deepEqual(a.item.repeat, { kind: 'every', days: 10 });
  const r1 = await c.store.status('check-the-logs', 'done');
  assert.equal(r1.next.date, '2026-12-24', 'on its day: + 10');
  assert.equal(r1.next.id, 'check-the-logs-20261224');
  assert.deepEqual(r1.next.repeat, { kind: 'every', days: 10, series: 'check-the-logs' });
  // done early (on the 20th, its date the 24th): from its own date
  c.setDay('2026-12-20');
  const r2 = await c.store.status(r1.next.id, 'done');
  assert.equal(r2.next.date, '2027-01-03', 'early: its date + 10, across a year end');
  // done late (on 15 Jan, its date 3 Jan): the next day of the count after today, never a day in the past
  c.setDay('2027-01-15');
  const r3 = await c.store.status(r2.next.id, 'done');
  assert.equal(r3.next.date, '2027-01-23', '3 Jan + 20 days');
  assert.equal(c.items().filter((x) => x.status === 'open').length, 1, 'one open occurrence');
});

test('a task without a date gets today; edit to every N days keeps its date as the count start', async () => {
  const c = fresh('2026-12-14');
  const a = await c.store.add({ title: 'Audit the repository', repeat: every(10) });
  assert.equal(a.item.date, '2026-12-14');
  await c.store.add({ title: 'Publish', date: '2026-12-18' });
  const e = await c.store.edit('publish', { repeat: every(7) });
  assert.equal(e.item.date, '2026-12-18');
  assert.deepEqual(e.item.repeat, every(7));
});

test('the computer was off for 25 days: the date moves on ONCE to the newest day of the count, the missed days kept; one run, never a burst', async () => {
  const c = fresh('2026-12-01', [{ id: 'check-the-logs', date: '2026-12-01', title: 'Check the logs', status: 'open', project: 'shop', repeat: every(10), work: { at: { time: '07:30', computer: 'a1a1a1a1a1a1a1a1' } } }]);
  c.setDay('2026-12-26');
  const r = await c.store.roll();
  assert.deepEqual(r.moved, [{ id: 'check-the-logs', from: '2026-12-01', to: '2026-12-21' }]);
  const it = c.items()[0];
  assert.equal(it.date, '2026-12-21');
  assert.deepEqual(it.repeat.missed, ['2026-12-01', '2026-12-11']);
  assert.equal((await c.store.roll()).moved.length, 0, 'a second look changes nothing more');
  // The run time: one slot, the newest; within the late hours it runs once, a second look runs nothing.
  const items = [{ id: it.id, title: it.title, status: 'open', date: it.date, at: it.work.at }];
  const seen = { 'check-the-logs@07:30': { seen: Date.parse('2026-11-30T12:00:00') } };
  const now = Date.parse('2026-12-21T08:30:00');
  const one = decide({ items, me: 'a1a1a1a1a1a1a1a1', lateHours: 2, data: seen, now });
  assert.deepEqual(one.actions.map((a) => a.type), ['run']);
  assert.equal(decide({ items, me: 'a1a1a1a1a1a1a1a1', lateHours: 2, data: one.data, now: now + 60_000 }).actions.length, 0);
  // Back only on the 26th, five days after that slot: missed, said once, and nothing runs until the next day of the count.
  const late = decide({ items, me: 'a1a1a1a1a1a1a1a1', lateHours: 2, data: seen, now: Date.parse('2026-12-26T12:00:00') });
  assert.deepEqual(late.actions.map((a) => a.type), ['skip']);
});

test('calendar days: a month end, a leap day and both clock changes move nothing', () => {
  assert.equal(ruleNext(every(10), '2027-01-25'), '2027-02-04');
  assert.equal(ruleNext(every(10), '2028-02-25'), '2028-03-06', '2028 has 29 February');
  assert.equal(ruleNext(every(10), '2027-02-25'), '2027-03-07');
  assert.equal(ruleNext(every(10), '2026-03-05'), '2026-03-15', 'over the start of summer time (8 March in New York)');
  assert.equal(ruleNext(every(10), '2026-10-28'), '2026-11-07', 'over its end (1 November)');
  assert.equal(ruleNext(every(365), '2026-12-14'), '2027-12-14');
  // the count is the item's date: a later day finds the same days
  assert.equal(ruleNext(every(10), '2026-12-17', '2026-12-01'), '2026-12-21');
  assert.equal(ruleAtOrBefore(every(10), '2026-12-17', '2026-12-01'), '2026-12-11');
  assert.equal(ruleAtOrBefore(every(10), '2026-12-21', '2026-12-01'), '2026-12-21');
  // a roll across the start of summer time: the same date on every clock
  const doc = { items: [{ id: 'x', date: '2026-03-01', title: 'X', status: 'open', repeat: every(10) }] };
  rollRepeats(doc, '2026-03-12');
  assert.equal(doc.items[0].date, '2026-03-11');
});

test('the checks: 2 to 365 whole days, strict keys, plain words', () => {
  assert.deepEqual(checkRepeat(every(2)), every(2));
  assert.deepEqual(checkRepeat(every(365)), every(365));
  for (const bad of [every(1), every(366), every(0), every(2.5), every('10'), { kind: 'every' }]) assert.throws(() => checkRepeat(bad), /every few days is a whole number of days from 2 to 365/);
  assert.throws(() => checkRepeat({ kind: 'every', days: 10, day: 3 }), /"day" is not part of an every repeat/);
  assert.throws(() => checkRepeat({ kind: 'fortnightly' }), /a repeat is "daily", "weekly", "monthly" or "every"/);
  assert.equal(repeatText(every(10)), 'every 10 days');
  assert.deepEqual(ruleOf({ repeat: { kind: 'every', days: 10, series: 's', missed: [] } }), every(10));
});

test('a brief kept on a task: an edit changes it (what a run gets), null takes it off and the run gets the title and note again', async () => {
  const c = fresh('2026-12-14', [{ id: 'check-the-logs', date: '2026-12-14', title: 'Check the logs', status: 'open', note: 'Read them', project: 'shop', repeat: every(10), work: { brief: 'Old brief\n\nAfter the last run: fix it', at: { time: '07:30', computer: null } } }]);
  const e1 = await c.store.edit('check-the-logs', { brief: 'Read the production logs and fix what they show' });
  assert.equal(briefOf(c.items()[0]), 'Read the production logs and fix what they show');
  assert.equal(e1.item.work.at.time, '07:30', 'the run time stays');
  await c.store.edit('check-the-logs', { brief: null });
  const raw = c.items()[0];
  assert.deepEqual(raw.work, { at: { time: '07:30', computer: null } }, 'only the brief went');
  assert.equal(briefOf(raw), 'Check the logs\n\nRead them');
  await assert.rejects(c.store.edit('check-the-logs', { brief: 'x'.repeat(5000) }), /the brief is 1 to/);
  // the next occurrence gets what the run gets: the edited text
  await c.store.edit('check-the-logs', { note: 'Read the production logs' });
  const r = await c.store.status('check-the-logs', 'done');
  assert.equal(briefOf(c.items().find((x) => x.id === r.next.id)), 'Check the logs\n\nRead the production logs');
});

// An older Hoprig knows the rules daily, weekly and monthly only. Its reading is the same code with a kind it does not
// know: here a made-up one stands for "every" as an older version sees it (repeat.mjs ruleOf: null).
test('a kind this version does not know (as an older Hoprig sees every N days): kept as it is; no crash, no move, no next one, an edit of its text keeps it', async () => {
  const future = { kind: 'fortnightly', weeks: 2, series: 'check-the-logs' };
  const c = fresh('2026-12-01', [{ id: 'check-the-logs', date: '2026-12-01', title: 'Check the logs', status: 'open', project: 'shop', repeat: future }]);
  assert.equal(c.store.list().items[0].title, 'Check the logs', 'it is read and shown');
  c.setDay('2026-12-26');
  assert.equal((await c.store.roll()).moved.length, 0, 'its date is not moved');
  await c.store.edit('check-the-logs', { title: 'Check the logs and fix' });
  assert.deepEqual(c.items()[0].repeat, future, 'an edit of its text keeps the rule and its keys as they were');
  const r = await c.store.status('check-the-logs', 'done');
  assert.equal(r.next, undefined, 'a close makes no next one there');
  assert.equal(c.items().length, 1, 'nothing dropped, nothing added');
  assert.deepEqual(c.items()[0].repeat, future);
  assert.equal(nextOccurrence({ items: c.items() }, c.items()[0], '2026-12-26'), null);
});
