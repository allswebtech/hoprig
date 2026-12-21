// A run kept as published another way says so in its Report (web/workdo.js runCard): found on the remote main, or
// marked by his Published already; a release reworked on the way names the lines of the run it does not hold.
import assert from 'node:assert/strict';
import test from 'node:test';

globalThis.location ||= { hash: '', search: '', pathname: '/' };
const { byClass, texts } = await import('../chat/fakedom.mjs');
const { runCard } = await import('../../web/workdo.js');

const run = (x = {}) => ({
  id: '20261221-020000-aaaaaaaa', item: 'logs-1', by: 'schedule', title: 'Logs', startedAt: '2026-12-21T02:00:00.000Z', endedAt: '2026-12-21T02:10:00.000Z',
  project: 'shop', folder: '.', tool: 'claude', provider: 'plana', providerLabel: 'Plan A', model: null, session: null, state: 'done',
  reason: null, answer: '', commits: [{ repo: '.', short: 'abc1234', subject: 'Fix the sum' }], changed: [], more: 0, branch: 'work/logs-1', here: true, ...x,
});
const said = (el, c) => byClass(el, c).map((n) => texts(n).join('')).join(' | ');

test('a run found in a reworked release says which release, its share, and each line the release does not hold', () => {
  const card = runCard(run({ published: { how: 'git', parts: [{ repo: '.', how: 'version', version: '1.0.9', share: 0.968, missing: ['src/sum.mjs: return a + b;'] }] } }));
  const t = said(card, 'wk-run-published');
  assert.match(t, /Published another way: found on the remote main\./);
  assert.match(t, /In release 1\.0\.9 with 96 % of the lines it added\. Not there:/);
  assert.match(t, /src\/sum\.mjs: return a \+ b;/);
});

test('a run found whole, or marked by his Published already, says so in one line; a run not kept says nothing', () => {
  assert.equal(said(runCard(run({ published: { how: 'git', parts: [{ repo: '.', how: 'content' }] } })), 'wk-run-published'), 'Published another way: found on the remote main.');
  assert.equal(said(runCard(run({ published: { how: 'owner' } })), 'wk-run-published'), 'Marked Published already: its work went out another way.');
  assert.equal(byClass(runCard(run()), 'wk-run-published').length, 0);
});

test('a run in several repositories names the repository of each part with lines not there', () => {
  const card = runCard(run({ published: { how: 'git', parts: [{ repo: '.', how: 'content' }, { repo: 'code/web', how: 'version', version: '2.1.0', share: 0.95, missing: ['app.js: x()'] }] } }));
  assert.match(said(card, 'wk-run-published'), /code\/web: in release 2\.1\.0 with 95 % of the lines it added\. Not there:/);
});
