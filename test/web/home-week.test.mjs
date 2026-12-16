// Home's weekly line (web/workweek.js): ONE line for this week beside last week, a small table behind one press, a row
// only when the server sends one, and the two presses of that row go to the one route. Nothing is worked out on the
// page: every number and word is the server's. Phone first: one line, the table folded, at most two lines of text.
import assert from 'node:assert/strict';
import test from 'node:test';
import { byClass, texts } from '../chat/fakedom.mjs';

globalThis.localStorage = { getItem: () => null, setItem() {} };
const sent = [];
let reply = {};
globalThis.fetch = async (url, o) => {
  sent.push({ url: String(url), body: o && o.body ? JSON.parse(o.body) : null });
  return { ok: true, status: 200, headers: { get: () => 'application/json' }, json: async () => reply, text: async () => JSON.stringify(reply) };
};
const { weekView } = await import('../../web/workweek.js');

const week = (x = {}) => ({
  line: 'This week: 41 tasks done, 380k tokens and about 11 min each, 34 right first time. Last week: 30 tasks, 520k tokens and about 15 min each, 30 right first time.',
  table: { rows: [{ kind: 'coder', label: 'Code', nowText: '12 tasks · 380k · 11 min · 9 right', beforeText: '10 tasks · 520k · 15 min · 8 right' }] },
  alarm: null, overrides: [], cache: null, ...x,
});
const all = (el) => texts(el).join(' | ');

test('nothing kept: nothing on Home', () => {
  assert.equal(weekView(null), null);
});

test('one line, and the table folded behind one press', () => {
  const el = weekView(week());
  assert.equal(byClass(el, 'use-week-line').length, 1);
  assert.equal(texts(byClass(el, 'use-week-line')[0]).join(''), week().line);
  const press = byClass(el, 'use-week-more')[0];
  assert.equal(press.attrs['aria-expanded'], 'false');
  const table = byClass(el, 'use-week-table')[0];
  assert.ok('hidden' in table.attrs || table.hidden === true, 'folded');
  assert.match(all(table), /Code \| 12 tasks · 380k · 11 min · 9 right \| 10 tasks · 520k · 15 min · 8 right/);
  press.listeners.click();
  assert.equal(press.attrs['aria-expanded'], 'true');
  assert.equal(byClass(el, 'use-week-alarm').length, 0, 'no row without an alarm');
});

test('the cache note is said once and nothing else is added', () => {
  const el = weekView(week({ cache: 'Cache: not reported by gateway.' }));
  assert.match(all(el), /Cache: not reported by gateway\./);
});

test('the row has two presses: Use <model> and Keep; each goes to the one route and the page is drawn again', async () => {
  const alarm = { kind: 'coder', model: 'fable', text: 'Code tasks were right first time 6 of 10 this week (20 of 20 before). Use Fable for code?' };
  let drawn = null;
  const el = weekView(week({ alarm }), { again: (v) => (drawn = v) });
  const row = byClass(el, 'use-week-alarm')[0];
  assert.match(all(row), /Use Fable for code\?/);
  const [use, keep] = byClass(row, 'btn');
  assert.deepEqual([texts(use).join(''), texts(keep).join('')], ['Use Fable', 'Keep']);
  sent.length = 0;
  reply = { week: week() };
  await use.listeners.click();
  assert.equal(sent[0].url, '/api/work/week');
  assert.deepEqual(sent[0].body, { kind: 'coder', action: 'use' });
  assert.deepEqual(drawn, week());
  await keep.listeners.click();
  assert.deepEqual(sent[1].body, { kind: 'coder', action: 'keep' });
});

test('a model the owner chose is said, with Undo', async () => {
  let drawn = null;
  const el = weekView(week({ overrides: [{ kind: 'coder', label: 'Code', model: 'fable' }] }), { again: (v) => (drawn = v) });
  assert.match(all(el), /Code runs on Fable, as you chose\./);
  const undo = byClass(el, 'use-week-undo')[0];
  sent.length = 0;
  reply = { week: week() };
  await undo.listeners.click();
  assert.deepEqual(sent[0].body, { kind: 'coder', action: 'undo' });
  assert.deepEqual(drawn, week());
});
