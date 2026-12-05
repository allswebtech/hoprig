// K2: the owner's Stop of a run that ends by itself (POST /api/work/alone/stop, src/work/schedfeature.mjs): a schedule's
// run and a task's run, with a stand-in coding tool. It ends as stopped with "You stopped it", its process is gone,
// what it did stays on its branch, its task goes back to open, its schedule stays on, nothing is told and Today does
// not list it under Needs you. Another dashboard's run, a mission's run and Tia's token are refused with what to do.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { tempWork } from './helpers.mjs';

const FAKE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'fake-alone.mjs');
const t = tempWork('work-alonestop');
const { saveConfig } = await import('../../src/config.mjs');
const { resolvePlace, projectNames } = await import('../../src/work/place.mjs');
const { workStore, readDoc } = await import('../../src/work/store.mjs');
const { schedPart } = await import('../../src/work/schedfeature.mjs');
const { workFeature } = await import('../../src/work/feature.mjs');
const { readRun, writeRun, newRunId } = await import('../../src/work/runs.mjs');
const { workUnits, progress } = await import('../../src/work/pulse.mjs');
const { checkRoute, neverClassOf } = await import('../../src/assistant/door.mjs');

const shop = path.join(t.projects, 'shop');
t.repo(shop, { 'README.md': '# shop\n', 'docs/plans/tasks.json': '{\n  "items": []\n}\n' });
const cfg = { work: { place: 'project', project: 'shop', path: 'docs/plans', ownerId: 'alex' }, automation: { schedules: { enabled: true, list: [{ id: 'morn0001', label: 'Morning check', enabled: true, when: { kind: 'daily', time: '08:30' }, action: { type: 'alone', project: 'shop', prompt: 'DO:sleep', provider: 'sub' } }] } } };
saveConfig(cfg);
const place = () => resolvePlace(cfg);
const store = () => workStore(place(), { projects: projectNames() });
const notes = [];
const offs = [];
const pids = path.join(t.root, 'args.jsonl');
process.env.FAKE_ALONE_ARGS = pids;
const part = schedPart({
  sctx: { readJson: async (req) => req.body, notify: (n) => notes.push(n) }, cfg: () => cfg, places: () => ({}), place, store,
  command: { command: process.execPath, args: [FAKE] }, resolveEnv: async () => ({ ...process.env }), minuteMs: 60_000,
});
part.setScheduleOff((id, why) => (offs.push([id, why]), null));
test.after(async () => {
  await part.runner.close();
  delete process.env.FAKE_ALONE_ARGS;
  t.cleanup();
});
const stop = part.routes.find(([m, re]) => m === 'POST' && re.test('/api/work/alone/stop'));
const press = (run) => stop[2]({ headers: {}, body: { run } });
const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
const lastPid = () => JSON.parse(fs.readFileSync(pids, 'utf8').trim().split('\n').pop()).pid;
const started = async (r) => {
  for (let i = 0; i < 100 && !fs.existsSync(pids); i++) await new Promise((res) => setTimeout(res, 50));
  return r;
};

test('K2: Stop on a schedule\'s run: stopped, "You stopped it", its process gone, its branch kept, its schedule on, nothing told', async () => {
  assert.ok(stop, 'the route is there');
  const s = cfg.automation.schedules.list[0];
  const r = await started(await part.hooks.alone(s));
  const id = r.run.id;
  const pid = lastPid();
  assert.equal(alive(pid), true, 'the stand-in tool runs');
  const out = await press(id);
  assert.equal(out.run.state, 'stopped');
  assert.equal(out.run.reason, 'You stopped it');
  assert.match(out.said, /^You stopped it\. What it did stays on its branch work\//);
  const file = readRun(place(), id);
  assert.equal(file.state, 'stopped');
  assert.equal(file.reason, 'You stopped it');
  await new Promise((res) => setTimeout(res, 300));
  assert.equal(alive(pid), false, 'the process tree is gone');
  assert.match(t.git(shop, 'branch', '--list', file.branch), new RegExp(file.branch.replace('/', '\\/')), 'its branch stays');
  assert.equal(s.enabled, true, 'the schedule keeps its next run');
  assert.deepEqual(offs, [], 'the schedule was not switched off');
  assert.deepEqual(notes, [], 'nothing told: he pressed it');
  // Today: stopped, never under Needs you.
  const w = await workUnits({ place: place(), cfg });
  const u = w.units.find((x) => x.run === id);
  assert.equal(u.asks, null);
  const p = progress({ ...w, items: [], now: Date.now(), tz: 'UTC' });
  assert.equal(p.waiting.some((x) => x.run === id), false);
  assert.ok(p.failed.some((x) => x.run === id && x.state === 'stopped'));
  await assert.rejects(press(id), (e) => e.status === 409 && /not running any more/.test(e.message), 'a second press');
});

test('K2: Stop on a task\'s run: its task goes back to open', async () => {
  const add = await store().add({ title: 'Long task', project: 'shop', note: 'DO:sleep' });
  const r = await part.runner.startAlone({ item: add.item.id, provider: 'sub' });
  const item = () => readDoc(place().file).doc.items.find((x) => x.id === add.item.id);
  assert.equal(item().status, 'doing');
  const out = await press(r.run.id);
  assert.equal(out.run.state, 'stopped');
  assert.equal(out.run.reason, 'You stopped it');
  assert.equal(item().status, 'open');
});

test('K2: another dashboard\'s run, a mission\'s run, a run that is no run: refused with what to do', async () => {
  const base = { v: 1, title: 'Elsewhere', startedAt: new Date().toISOString(), endedAt: null, project: 'shop', folder: '.', tool: 'claude', provider: 'sub', model: null, effort: null, session: null, conversation: null, message: null, brief: 'x', state: 'running', reason: null, answer: '', commits: [], changed: [], more: 0, was: 'open', statusError: null, used: null };
  const other = newRunId(new Date());
  writeRun(place(), { ...base, id: other, item: 'sched0002', writer: 'ffffffffffffffff', by: 'schedule', branch: 'work/sched0002', schedule: 'sched0002' });
  await assert.rejects(press(other), (e) => e.status === 409 && e.message === 'Started by another dashboard; stop it there');
  const mine = newRunId(new Date());
  writeRun(place(), { ...base, id: mine, item: 'task0001', writer: 'ffffffffffffffff', by: 'mission', branch: 'work/task0001', schedule: null });
  await assert.rejects(press(mine), (e) => e.status === 409 && /Stop this mission/.test(e.message));
  await assert.rejects(press('20260101-000000-00000000'), (e) => e.status === 404);
  await assert.rejects(stop[2]({ headers: {}, body: { run: 'x' } }), (e) => e.status === 400);
  await assert.rejects(stop[2]({ headers: {}, body: { run: other, more: 1 } }), (e) => e.status === 400);
});

test('K2: Tia\'s token is refused at the route, and her door refuses it here and on another computer', async () => {
  const f = workFeature({ config: () => cfg, readJson: async (req) => req.body });
  const route = f.routes.find(([m, re]) => m === 'POST' && re.test('/api/work/alone/stop'));
  await assert.rejects(route[2]({ headers: { authorization: 'Bearer tia_x' }, body: { run: '20260101-000000-00000000' } }, null), /owner's only/);
  for (const url of ['/api/work/alone/stop', '/m/box2/api/work/alone/stop']) {
    assert.throws(() => checkRoute('POST', url, { run: '20260101-000000-00000000' }, { config: () => ({}), settingsOf: () => null }), (e) => e.status === 403, url);
  }
  // Refused also on a card she made: the route has the class of its neighbour release, the owner's own hand only.
  assert.equal(neverClassOf('/api/work/alone/stop', 'POST'), 'delete-work');
});
