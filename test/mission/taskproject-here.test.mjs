// The owner's "Run the tests here" on a task of another project than its mission's runs that task's OWN project's test
// command in that project's worktree of the task, as the gate after its session did (engine.mjs finish, recheckGate).
// A mission in shop with a task in blog: the press must not look for the worktree in shop, nor run shop's command.
import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { FAKE, missionHome } from './helpers.mjs';

const t = missionHome('mission-taskproject-here');
test.after(() => t.cleanup());
const { saveConfig } = await import('../../src/config.mjs');
const { resolvePlace, projectNames } = await import('../../src/work/place.mjs');
const { workStore } = await import('../../src/work/store.mjs');
const { aloneRunner } = await import('../../src/work/alone.mjs');
const { writeProposal } = await import('../../src/work/proposals.mjs');
const { newRunId } = await import('../../src/work/runs.mjs');
const { missionEngine } = await import('../../src/mission/engine.mjs');
const { readMission } = await import('../../src/mission/file.mjs');

const shop = path.join(t.projects, 'shop');
const blog = path.join(t.projects, 'blog');
t.repo(shop, { 'README.md': '# shop\n', 'docs/plans/tasks.json': '{\n  "items": []\n}\n' });
t.repo(blog, { 'README.md': '# blog\n' });
t.arm();
// Two commands told apart by their exit code: the blog's passes, the shop's does not.
const BLOG_TEST = [process.execPath, '-e', 'process.exit(0)'];
const SHOP_TEST = [process.execPath, '-e', 'process.exit(3)'];
const cfg = {
  work: { place: 'project', project: 'shop', path: 'docs/plans', ownerId: 'alex' },
  missions: { on: true, projects: { shop: { on: true, test: SHOP_TEST }, blog: { on: true, test: BLOG_TEST } }, capUsd: 5, providers: ['key'], atOnce: 1 },
};
saveConfig(cfg);
const place = () => resolvePlace(cfg);
const store = () => workStore(place(), { projects: projectNames() });
process.env.FAKE_TOOL_LOG = path.join(t.root, 'tool.log');
process.env.FAKE_VERDICTS = path.join(t.root, 'verdicts');
const runner = aloneRunner({ config: () => cfg, command: { command: process.execPath, args: [FAKE] }, resolveEnv: async () => ({ ...process.env }), settings: () => ({ atOnce: 1 }), minuteMs: 600, killGraceMs: 200 });
const planner = {
  async start(c) {
    const rec = { v: 1, id: newRunId(new Date()), place: 'x', goal: c.goal, project: c.project, state: 'working', reason: null };
    writeProposal(rec);
    return { proposal: rec };
  },
};
let BOX = null; // no box: the gate leaves the tests to him, so his press is offered
const engine = missionEngine({
  config: () => cfg, runner, planner, providers: () => [{ name: 'key', kind: 'api' }], slots: () => 1, machine: () => null, box: () => BOX,
  reopen: (id) => store().status(id, 'open'), tickMs: 3_600_000, gateWaitMs: 1500,
});
test.after(async () => {
  await engine.close();
  await runner.close();
});

async function until(id, ok, ms = 60_000) {
  const end = Date.now() + ms;
  for (;;) {
    await engine.tick();
    const m = readMission(place(), id);
    if (m && ok(m)) return m;
    if (Date.now() > end) return m;
    await new Promise((r) => setTimeout(r, 150));
  }
}

test('"Run the tests here" on a cross-project task runs its own project\'s command in its own worktree', { timeout: 120_000 }, async () => {
  const g = await engine.give({ goal: 'A shop mission with a blog task', project: 'shop' });
  assert.equal(g.plain, false, g.why);
  const tid = (await store().add({ title: 'Write the blog helper', project: 'blog', by: 'developer', note: 'Files: helper.js' })).item.id;
  await engine.accepts.after(g.proposal.id, { plan: 'one-plan', tasks: [tid] });
  const m = await until(g.mission.id, (x) => x.tasks[0] && ['review', 'his', 'failed', 'stopped'].includes(x.tasks[0].state));
  const task = m.tasks[0];
  assert.equal(task.state, 'review', task.why);
  assert.ok(task.gate && task.gate.testsNotRun, 'with no box the tests wait for him');

  // Outside the box, as him: the blog's command, in the blog's worktree of the task.
  const here = await engine.runTestsHere(g.mission.id, tid, { outside: true });
  assert.equal(here.ok, true, JSON.stringify(here));
  assert.equal(here.code, 0, 'the blog\'s command ran, not the shop\'s (which exits 3)');

  // In the box: the box gets the blog's command, with the blog's worktree as its folder.
  const calls = [];
  BOX = { check: async () => ({ ok: true }), run: async (argv, opts) => (calls.push({ argv, opts }), { ok: true, code: 0, out: 'ok 1\n', timedOut: false }) };
  try {
    const boxed = await engine.runTestsHere(g.mission.id, tid);
    assert.equal(boxed.boxed, true);
    assert.equal(calls.length, 1, 'the box ran it');
    assert.deepEqual(calls[0].argv, BLOG_TEST, 'the task\'s own project\'s command');
    // git writes a Windows path with forward slashes: each place is compared as the system names it.
    const same = (p) => (process.platform === 'win32' ? path.resolve(p).toLowerCase() : p);
    const blogTop = same(t.git(blog, 'rev-parse', '--show-toplevel').trim());
    const trees = t.git(blog, 'worktree', 'list', '--porcelain').split('\n').filter((l) => l.startsWith('worktree ')).map((l) => same(l.slice('worktree '.length).trim()));
    assert.ok(trees.includes(same(calls[0].opts.cwd)) && same(calls[0].opts.cwd) !== blogTop, `a worktree of the blog (${calls[0].opts.cwd})`);
  } finally {
    BOX = null;
  }
  assert.equal(t.trapped(), '', 'no push, no sudo, no npm');
});
