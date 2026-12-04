// WORKREST-12: Today's Needs you lists at most five rows, the most pressing first (overdue, waiting for you, then due
// this week), then one line "and N more …" that opens Tasks, where every one of them still is (web/work.js needsCut).
import assert from 'node:assert/strict';
import test from 'node:test';
import { texts } from '../chat/fakedom.mjs';

globalThis.location ||= { hash: '#/work', pathname: '/', search: '', protocol: 'http:', hostname: 'localhost', origin: 'http://localhost', href: '', replace() {} };
globalThis.localStorage ||= { getItem: () => null, setItem() {}, removeItem() {} };
globalThis.matchMedia ||= () => ({ matches: false, addEventListener() {} });

const { needsCut, NEEDS_MAX } = await import('../../web/work.js');
const { todayView } = await import('../../src/work/today.mjs');

const task = (i, extra) => ({ id: `t${i}`, title: `Task ${i}`, status: 'open', priority: 'normal', ...extra });

test('WORKREST-12: 47 tasks due this week show as five rows and one line "and 42 more due this week" to Tasks', () => {
  assert.equal(NEEDS_MAX, 5);
  const items = Array.from({ length: 47 }, (_, i) => task(i, { date: '2026-12-0' + (4 + (i % 5)), days: i % 5 }));
  const { shown, more } = needsCut(items, 0);
  assert.equal(shown.length, 5);
  assert.equal(more.getAttribute('href'), '#/work/tasks');
  assert.match(texts(more).join(' '), /and 42 more due this week/);
  assert.match(texts(more).join(' '), /All of them are in Tasks/);
});

test('WORKREST-12: overdue and waiting for you come first, and the line names what is left without a false word', () => {
  const items = [
    ...Array.from({ length: 4 }, (_, i) => task(`d${i}`, { date: '2026-12-06', days: 2 })),
    task('late', { date: '2026-12-01', days: -3 }),
    task('wait', { status: 'waiting' }),
    ...Array.from({ length: 5 }, (_, i) => task(`o${i}`, { date: '2026-11-30', days: -4 })),
  ];
  const view = todayView(items, '2026-12-04').needsYou;
  const { shown, more } = needsCut(view, 0);
  assert.deepEqual(shown.map((it) => it.why), ['4 days overdue', '4 days overdue', '4 days overdue', '4 days overdue', '4 days overdue']);
  // What is left is one overdue, one waiting and four due this week: the line does not call them all "due this week".
  const said = texts(more).join(' ');
  assert.match(said, /and 6 more: overdue, waiting for you or due this week/);
});

test('WORKREST-12: rows above the tasks (sessions, stopped runs) take room first; five or fewer tasks have no line', () => {
  const five = Array.from({ length: 5 }, (_, i) => task(i, { days: 1 }));
  assert.deepEqual(needsCut(five, 0), { shown: five, more: null });
  const cut = needsCut(five, 2);
  assert.equal(cut.shown.length, 3);
  assert.match(texts(cut.more).join(' '), /and 2 more due this week/);
  const none = needsCut(five, 7);
  assert.equal(none.shown.length, 0, 'tasks never push the sessions out; they wait under the line');
  assert.match(texts(none.more).join(' '), /and 5 more due this week/);
  assert.deepEqual(needsCut([], 3), { shown: [], more: null });
});
