// WORKREST-4 badge: a schedule's run stopped at a step that needed an OK says so on its badge ("Stopped: a step needed
// your OK"), and the line under it says which step and where to allow it, without the same words twice (web/workdo.js).
import assert from 'node:assert/strict';
import test from 'node:test';

globalThis.location ||= { hash: '', search: '', pathname: '/' };
const { byClass, texts } = await import('../chat/fakedom.mjs');
const { runCard } = await import('../../web/workdo.js');

const ALLOW = '. To allow such a step, change "What it may do without asking" on the schedule (Work → Schedules)';
const run = (x = {}) => ({
  id: '20261204-094500-aaaaaaaa', schedule: 'mx1', by: 'schedule', title: 'Readme look', startedAt: '2026-12-04T09:45:00.000Z', endedAt: '2026-12-04T09:46:00.000Z',
  project: 'shop', folder: '.', tool: 'claude', provider: 'plana', providerLabel: 'Plan A', model: null, session: null, state: 'stopped',
  reason: null, answer: '', commits: [], changed: [], more: 0, ...x,
});
const said = (el, c) => byClass(el, c).map((n) => texts(n).join('')).join(' | ');

test('WORKREST-4 badge: a run stopped at a step that needed an OK says so on its badge, and where to allow it under it', () => {
  const card = runCard(run({ reason: `A step needed an OK and was refused (Bash): nobody was there to allow it${ALLOW}` }));
  assert.equal(said(card, 'wk-run-badge'), 'Stopped: a step needed your OK');
  const line = said(card, 'wk-run-reason');
  assert.equal(line, 'Bash was refused: nobody was there to allow it. To allow such a step, change "What it may do without asking" on the schedule (Work → Schedules)');
  assert.doesNotMatch(line, /needed (an|your) OK/, 'the badge\'s words are not said again');
});

test('WORKREST-4 badge: the refused sentence later in a reason is said the same way; other stops keep "Stopped"', () => {
  const late = runCard(run({ reason: `Stopped at the time limit. The coding tool may still run (it could not be ended: gone). A step needed an OK and was refused (Bash, Edit): nobody was there to allow it${ALLOW}` }));
  assert.equal(said(late, 'wk-run-badge'), 'Stopped: a step needed your OK');
  assert.match(said(late, 'wk-run-reason'), /^Stopped at the time limit\. .*\. Bash, Edit were refused: nobody was there to allow it\. To allow such a step/);
  const limit = runCard(run({ reason: 'Stopped at the time limit' }));
  assert.equal(said(limit, 'wk-run-badge'), 'Stopped');
  assert.equal(said(limit, 'wk-run-reason'), 'Stopped at the time limit');
  const done = runCard(run({ state: 'done', reason: null }));
  assert.equal(said(done, 'wk-run-badge'), 'Done');
});
