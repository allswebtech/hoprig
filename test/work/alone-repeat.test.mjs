// A task that repeats and runs by itself (src/work/alone.mjs moveOn): when the run the schedule started ends, its
// occurrence closes (done when the run finished, dropped when it stopped or failed) and the next one is made, as an
// accept makes it; the run's file keeps its result. A run he starts himself, a task that does not repeat, and a task
// he changed while it ran keep today's flow.
import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { tempWork } from './helpers.mjs';

const FAKE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'fake-alone.mjs');
const t = tempWork('work-alone-repeat');
const { saveConfig } = await import('../../src/config.mjs');
const { resolvePlace, projectNames } = await import('../../src/work/place.mjs');
const { workStore, readDoc } = await import('../../src/work/store.mjs');
const { aloneRunner } = await import('../../src/work/alone.mjs');
const { listRuns, writerId } = await import('../../src/work/runs.mjs');

const shop = path.join(t.projects, 'shop');
t.repo(shop, { 'README.md': '# shop\n', 'docs/plans/tasks.json': '{\n  "items": []\n}\n' });
const cfg = { work: { place: 'project', project: 'shop', path: 'docs/plans', ownerId: 'alex' } };
saveConfig(cfg);
const place = () => resolvePlace(cfg);
const store = () => workStore(place(), { projects: projectNames() });
const runner = aloneRunner({
  config: () => cfg, command: { command: process.execPath, args: [FAKE] }, resolveEnv: async () => ({ ...process.env }),
  notify: () => {}, record: () => {}, settings: () => ({ atOnce: 1 }), minuteMs: 300, killGraceMs: 200,
  defaultProvider: async () => 'sub',
});
test.after(async () => {
  await runner.close();
  t.cleanup();
});
const items = () => readDoc(place().file).doc.items;
const itemOf = (id) => items().find((x) => x.id === id);
const today = () => store().today();
const plus = (ymd, n) => new Date(Date.parse(`${ymd}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
let n = 0;
/** A task of the shop dated today; `repeat` and a run time on this computer unless left out. */
async function task(brief, { repeat = { kind: 'every', days: 10 }, runAt = true } = {}) {
  const r = await store().add({ title: `Logs ${++n}`, project: 'shop', note: brief, date: today(), ...(repeat ? { repeat } : {}), ...(runAt ? { runAt: { time: '06:00', computer: writerId() } } : {}) });
  return r.item.id;
}

test('the schedule\'s run of a task every 10 days ends done: the occurrence is done, the next one is open on its date + 10, the run is kept', async () => {
  const id = await task('DO:commit');
  const fin = await (await runner.startAlone({ item: id, by: 'schedule' })).done;
  assert.equal(fin.state, 'done', fin.reason);
  assert.equal(fin.statusError, null);
  const was = itemOf(id);
  assert.equal(was.status, 'done', 'not left in review: nobody waits to look at it');
  assert.equal(was.doneAt, today());
  const next = items().find((x) => x.repeat && x.repeat.series === id && x.id !== id);
  assert.ok(next, 'the next occurrence is made');
  assert.equal(next.status, 'open');
  assert.equal(next.date, plus(today(), 10));
  assert.deepEqual(next.work.at, was.work.at, 'it runs by itself again, at the same time on the same computer');
  assert.equal(items().filter((x) => x.status === 'open').length, 1, 'one open occurrence');
  const runs = listRuns(place(), { item: id });
  assert.equal(runs.length, 1, 'the run\'s file is kept');
  assert.match(runs[0].answer, /added the notes/, 'its result stays readable');
});

test('the run is cut at its time limit: the occurrence is dropped and the next is made, never tried again tomorrow', async () => {
  const id = await task('DO:sleep');
  const fin = await (await runner.startAlone({ item: id, by: 'schedule', minutes: 1 })).done;
  assert.equal(fin.state, 'stopped');
  assert.equal(itemOf(id).status, 'dropped');
  const next = items().find((x) => x.repeat && x.repeat.series === id && x.id !== id);
  assert.equal(next.date, plus(today(), 10), 'it waits for the next date');
  assert.equal(listRuns(place(), { item: id })[0].state, 'stopped', 'what happened stays in its run');
});

test('today\'s flow holds: a run he starts himself, and a task that does not repeat, wait for his review', async () => {
  const own = await task('DO:commit');
  await (await runner.startAlone({ item: own, by: 'owner' })).done;
  assert.equal(itemOf(own).status, 'review', 'his own Do it: his review');
  const once = await task('DO:commit', { repeat: null });
  await (await runner.startAlone({ item: once, by: 'schedule' })).done;
  assert.equal(itemOf(once).status, 'review', 'a task that does not repeat: his review');
  assert.equal(items().filter((x) => x.repeat && (x.repeat.series === own || x.repeat.series === once)).length, 0, 'no next occurrence made');
});

test('a task he changed while it ran (opened it again) is not moved on: his change wins', async () => {
  const id = await task('DO:sleep');
  const r = await runner.startAlone({ item: id, by: 'schedule', minutes: 1 });
  await store().status(id, 'open');
  await r.done;
  assert.equal(itemOf(id).status, 'open');
  assert.equal(items().filter((x) => x.repeat && x.repeat.series === id).length, 0, 'nothing made');
});
