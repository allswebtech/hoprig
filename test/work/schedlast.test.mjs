// K4: a schedule's row in Work → Schedules says what its runs did, read from the run files (src/work/runs.mjs), no
// new route: `last` (the newest run that schedule started) and `week` (its runs of the last 7 days, their tokens, and
// a cost only where every run's record holds one). A run of another schedule, of Do it or of a mission is not counted.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { tempWork } from './helpers.mjs';

const t = tempWork('work-schedlast');
test.after(() => t.cleanup());
const { scheduleRows } = await import('../../src/work/clisched.mjs');
const { newRunId, writeRun, writerId } = await import('../../src/work/runs.mjs');

const place = { folder: path.join(t.root, 'workdata'), file: path.join(t.root, 'workdata', 'tasks.json'), label: 'ai_brain/work' };
fs.mkdirSync(place.folder, { recursive: true });
const now = Date.parse('2026-12-04T12:00:00Z');
const day = 86_400_000;
const used = (tokens, costUsd = null) => ({ input: tokens - 1000, output: 1000, cacheRead: 0, cacheWrite: 0, costUsd });
let n = 0;
function run(at, x = {}, pl = place) {
  const started = new Date(at);
  const r = {
    v: 1, id: newRunId(started).replace(/[0-9a-f]{8}$/, String(++n).padStart(8, '0')), item: 'morning-check', title: 'Morning check', writer: writerId(), by: 'schedule',
    startedAt: started.toISOString(), endedAt: new Date(at + 12 * 60_000).toISOString(), project: 'shop', folder: '.', tool: 'claude', provider: 'sub',
    model: 'sonnet', effort: 'low', session: null, conversation: null, message: null, brief: 'Check', state: 'done', reason: null, answer: '',
    commits: [], changed: [], more: 0, was: 'open', statusError: null, branch: `work/morning-check-${n}`, schedule: 'morning1', used: used(84_000), ...x,
  };
  writeRun(pl, r);
  return r;
}
const cfg = {
  automation: {
    schedules: {
      list: [
        { id: 'morning1', enabled: true, label: 'Morning check', when: { kind: 'daily', time: '08:30' }, action: { type: 'alone', project: 'shop', prompt: 'Check', provider: 'sub', model: 'sonnet', effort: 'low', minutes: 30 }, since: 0 },
        { id: 'quiet22', enabled: true, label: 'Quiet one', when: { kind: 'daily', time: '09:00' }, action: { type: 'alone', project: 'shop', prompt: 'Look', provider: 'sub' }, since: 0 },
        { id: 'evening3', enabled: true, label: 'Evening session', when: { kind: 'daily', time: '18:00' }, action: { type: 'start', dir: '/x', profile: 'sub' }, since: 0 },
      ],
    },
  },
};

test('K4: a schedule row has its last run and its 7 days of runs and tokens from the run files', () => {
  run(now - 9 * day); // older than 7 days: not in the week
  run(now - 3 * day, { used: used(100_000) });
  run(now - 2 * day, { state: 'stopped', used: null }); // no use recorded: counted as a run, not as tokens
  run(now - day, { schedule: 'quiet99' }); // another schedule's
  run(now - day, { by: 'owner', schedule: null, branch: null }); // Do it's, not a schedule's
  const newest = run(now - 2 * 3600_000, { used: used(84_000) });
  const rows = Object.fromEntries(scheduleRows(cfg, place, now).rows.map((x) => [x.id, x]));
  const m = rows.morning1;
  assert.deepEqual(m.last, { id: newest.id, state: 'done', at: Date.parse(newest.endedAt), tokens: 84_000, costUsd: null });
  assert.deepEqual(m.week, { runs: 3, tokens: 184_000, unrecorded: 1, costUsd: null });
  assert.equal(rows.quiet22.last, null, 'no run yet');
  assert.deepEqual(rows.quiet22.week, { runs: 0, tokens: 0, unrecorded: 0, costUsd: null });
});

// Two made-up providers: a subscription (the cost Claude Code reports there was not paid) and a key billed by use
// straight to the API (its reported cost is what was paid, as src/work/runuse.mjs counts it). Keys as joined strings.
fs.mkdirSync(process.env.HOPRIG_PROFILES_DIR, { recursive: true });
fs.writeFileSync(path.join(process.env.HOPRIG_PROFILES_DIR, 'sub.env'), `LABEL="Plan A"\nCLAUDE_CODE_OAUTH_TOKEN=${'sk' + '-ant-oat01-madeup'}\n`, { mode: 0o600 });
fs.writeFileSync(path.join(process.env.HOPRIG_PROFILES_DIR, 'paid.env'), `LABEL="Pay per use"\nANTHROPIC_API_KEY=${'sk' + '-ant-api03-madeup'}\n`, { mode: 0o600 });

test('K4: a cost only where every run of the week has one recorded; never a 0 for one not recorded', () => {
  const p2 = { folder: path.join(t.root, 'paid'), file: path.join(t.root, 'paid', 'tasks.json'), label: 'x' };
  fs.mkdirSync(p2.folder, { recursive: true });
  const at = (ms, x) => run(ms, { provider: 'paid', ...x }, p2);
  at(now - day, { used: used(50_000, 0.12) });
  at(now - 3600_000, { used: used(30_000, 0.19) });
  let m = scheduleRows(cfg, p2, now).rows.find((x) => x.id === 'morning1');
  assert.equal(m.week.runs, 2);
  assert.equal(m.week.tokens, 80_000);
  assert.ok(Math.abs(m.week.costUsd - 0.31) < 1e-9, String(m.week.costUsd));
  assert.equal(m.last.costUsd, 0.19);
  at(now - 1800_000, { used: used(10_000, null) });
  m = scheduleRows(cfg, p2, now).rows.find((x) => x.id === 'morning1');
  assert.equal(m.week.costUsd, null, 'one run without a cost: no sum shown');
  assert.equal(m.last.costUsd, null);
});

test('K4: a row says the model and effort its action names, null where it names none (the model of New sessions)', () => {
  const rows = Object.fromEntries(scheduleRows(cfg, place, now).rows.map((x) => [x.id, x]));
  assert.equal(rows.morning1.model, 'sonnet');
  assert.equal(rows.morning1.effort, 'low');
  assert.equal(rows.quiet22.model, null);
  assert.equal(rows.quiet22.effort, null);
  assert.equal(rows.evening3.type, 'start');
  assert.equal(rows.morning1.type, 'alone');
  assert.equal(rows.morning1.minutes, 30);
});

test('K4: a repeating task says whether an AI does it (a run time) or only the list repeats', () => {
  fs.writeFileSync(place.file, JSON.stringify({ v: 1, items: [
    { id: 'water-the-plants', title: 'Water the plants', date: '2026-12-07', status: 'open', repeat: { kind: 'weekly', days: [1, 4] } },
    { id: 'check-the-build', title: 'Check the build', project: 'shop', status: 'open', repeat: { kind: 'daily' }, work: { at: { time: '07:30', computer: 'a1a1a1a1a1a1a1a1' } } },
  ] }));
  const rows = Object.fromEntries(scheduleRows(cfg, place, now).rows.map((x) => [x.id, x]));
  assert.equal(rows['water-the-plants'].ai, false);
  assert.equal(rows['check-the-build'].ai, true);
});

test('K4: a cost Claude Code reports on a subscription was not paid: no money on the row', () => {
  const p3 = { folder: path.join(t.root, 'sub'), file: path.join(t.root, 'sub', 'tasks.json'), label: 'x' };
  fs.mkdirSync(p3.folder, { recursive: true });
  run(now - 3600_000, { provider: 'sub', used: used(40_000, 0.5) }, p3);
  const m = scheduleRows(cfg, p3, now).rows.find((x) => x.id === 'morning1');
  assert.equal(m.last.tokens, 40_000);
  assert.equal(m.last.costUsd, null);
  assert.equal(m.week.costUsd, null);
});
