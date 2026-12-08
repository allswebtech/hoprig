// The bench's dry pass (lane L4 of the model, tokens and speed design): no real model is called. It proves that every
// check script fails on its untouched fixture and passes on the known good answer, and that the runner, the cap on
// tokens, the repeat of a disagreeing task, the report and the verdict work, on a stand-in model
// (test/router/standins.mjs counts the tokens and the cache of each request).
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { KINDS, pickTiers } from '../../src/models/tiers.mjs';
import { clock } from '../router/standins.mjs';
import { CAP_RUN, CAP_TASK, choiceFor, loadTasks, report, runBench, runTask, verdict } from './bench.mjs';
import { agentArgs, checkArgs, costByCap, providerVars } from './run.mjs';
import { localChecker, standInAgent } from './standin.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const TASKS = path.join(HERE, 'tasks');
const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'bench-test-')));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

const ids = fs.readdirSync(TASKS).filter((d) => fs.existsSync(path.join(TASKS, d, 'task.json'))).sort();
const taskOf = (id) => JSON.parse(fs.readFileSync(path.join(TASKS, id, 'task.json'), 'utf8'));
let n = 0;
const copyTo = (from, to) => fs.cpSync(from, to, { recursive: true });
const check = (id, work) => spawnSync(process.execPath, [path.join(TASKS, id, 'check.mjs'), path.join(TASKS, id, 'start'), work], { encoding: 'utf8' });

test('ten tasks: three of running, five of code, two of hard thinking, each with a brief, a start, a good answer and a check', () => {
  assert.equal(ids.length, 10, ids.join(', '));
  const kinds = ids.map((id) => taskOf(id).kind);
  assert.deepEqual({ runner: kinds.filter((k) => k === 'runner').length, coder: kinds.filter((k) => k === 'coder').length, thinker: kinds.filter((k) => k === 'thinker').length }, { runner: 3, coder: 5, thinker: 2 });
  for (const id of ids) {
    const t = taskOf(id);
    assert.equal(t.id, id);
    assert.ok(t.brief.length > 20 && t.brief.length < 400, `${id}: a brief of a few lines`);
    assert.ok(Array.isArray(t.may) && t.may.length, `${id}: the files it may change`);
    for (const p of ['start', 'good', 'check.mjs']) assert.ok(fs.existsSync(path.join(TASKS, id, p)), `${id}: ${p}`);
    for (const f of fs.readdirSync(path.join(TASKS, id, 'good'), { recursive: true })) {
      if (fs.statSync(path.join(TASKS, id, 'good', f)).isFile()) assert.ok(t.may.includes(f.split(path.sep).join('/')), `${id}: the good answer changes only what the task may: ${f}`);
    }
  }
});

for (const id of ids) {
  test(`${id}: the check fails on the untouched start and passes on the known good answer`, () => {
    const work = path.join(tmp, `${id}-${n++}`);
    copyTo(path.join(TASKS, id, 'start'), work);
    const before = check(id, work);
    assert.equal(before.status, 1, `fails on the start: ${before.stdout}${before.stderr}`);
    assert.doesNotMatch(before.stdout, /^passed$/m);
    copyTo(path.join(TASKS, id, 'good'), work);
    const after = check(id, work);
    assert.equal(after.status, 0, `passes on the good answer: ${after.stdout}${after.stderr}`);
    assert.match(after.stdout, /^passed$/m);
  });
}

test('a change outside the files a task may change fails its check, also when the specs pass', () => {
  const id = 'coder-page';
  const work = path.join(tmp, `outside-${n++}`);
  copyTo(path.join(TASKS, id, 'start'), work);
  copyTo(path.join(TASKS, id, 'good'), work);
  fs.appendFileSync(path.join(work, 'spec', 'page.spec.mjs'), '\n');
  const r = check(id, work);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /changed outside the task: spec\/page\.spec\.mjs/);
});

// ---- the runner, the cap, the repeat, the report and the verdict, on the stand-in model ----

// A made-up provider that lists one model of each family.
const tiers = pickTiers({ source: 'list', models: ['claude-haiku-4-5', 'claude-sonnet-4-6', 'claude-opus-5-5', 'claude-fable-5'].map((id) => ({ id, label: id })) });
const tasks = loadTasks();
const dry = (opts = {}) => {
  const clk = clock();
  return runBench({ tasks, tiers, agent: standInAgent({ clk, ...opts.agent }), checker: localChecker, parallel: 1, now: clk.now, ...opts.bench });
};

test('A runs each kind on its tier and effort, B everything on the strongest model at high, C everything on the fast model', () => {
  // A is the table as it is: each kind's tier and effort come from src/models/kinds.json, not from a copy here.
  const A = { runner: 'claude-sonnet-4-6', coder: 'claude-opus-5-5', thinker: 'claude-fable-5' };
  for (const k of KINDS.kinds) assert.deepEqual(choiceFor('A', k.id, tiers), { model: A[k.id], effort: k.effort }, k.id);
  assert.deepEqual(KINDS.kinds.map((k) => k.id).sort(), Object.keys(A).sort());
  for (const k of ['runner', 'coder', 'thinker']) {
    assert.deepEqual(choiceFor('B', k, tiers), { model: 'claude-opus-5-5', effort: 'high' });
    assert.equal(choiceFor('C', k, tiers).model, 'claude-sonnet-4-6');
  }
  assert.throws(() => choiceFor('D', 'coder', tiers));
});

test('the dry pass: every task under A, B and C on the stand-in, its numbers in the report and the verdict', async () => {
  const seen = [];
  const bench = await dry({ agent: { seen } });
  assert.equal(bench.runs.length, 30);
  assert.deepEqual(bench.notRun, []);
  for (const r of bench.runs) {
    assert.equal(r.passed, true, `${r.task} ${r.config}: ${r.out}`);
    assert.ok(r.use.in > 0 && r.use.out > 0 && r.use.cached > 0, 'tokens in, out and cached from the stream');
    assert.equal(r.turns, 4);
    assert.ok(r.seconds > 0);
  }
  assert.equal(seen.filter((s) => s.model === 'claude-fable-5').length, 2, 'the two tasks of hard thinking ran on the top model under A');
  const v = verdict(bench);
  assert.equal(v.decided, true);
  assert.equal(v.ok, true, v.lines.join('\n'));
  const text = report(bench);
  assert.equal(text.split('\n').filter((l) => /^\| (coder|runner|thinker)-/.test(l)).length, 30, 'one row per run');
  assert.match(text, /\| A \| the table as it is \| 10 of 10 \|/);
  assert.match(text, /Quality held: the table passed every task the strongest model passed \(10 and 10 of 10\)\./);
  assert.match(text, /The fast model passed 10 of 10; nothing changes from this alone\./);
  assert.match(text, /Verdict: the table is right for fewer tokens\./);
});

test('a task that goes on and on is stopped at the cap of a task and does not pass', async () => {
  const task = tasks.find((t) => t.id === 'coder-page');
  const clk = clock();
  const r = await runTask({ task, config: 'A', tiers, agent: standInAgent({ clk, does: () => 'endless' }), checker: localChecker, capTask: 100_000, now: clk.now });
  assert.equal(r.capped, 'task');
  assert.equal(r.passed, false);
  assert.equal(r.out, 'stopped at the cap of the task');
  assert.ok(r.tokens > 100_000 && r.tokens < 160_000, `stopped at the first message over the cap: ${r.tokens}`);
});

test('the run stops at its cap: the running task is stopped, nothing new starts, and the verdict is not decided', async () => {
  const bench = await dry({ bench: { tasks: tasks.slice(0, 3), capRun: 200_000 } });
  assert.ok(bench.notRun.length > 0);
  assert.ok(bench.used < 200_000 + 60_000, `the run used ${bench.used}`);
  const v = verdict(bench);
  assert.equal(v.decided, false);
  assert.match(v.lines[0], /^Not decided: \d+ runs did not finish because the run reached its cap of 200,000 tokens\.$/);
  assert.match(report(bench), /Not decided/);
});

test('a task where the configurations disagree runs twice more in each, and the majority counts', async () => {
  const one = tasks.filter((t) => t.id === 'coder-page');
  // The fast model misses the task once, then does it: one in three runs failed, so it counts as passed.
  const bench = await dry({ bench: { tasks: one }, agent: { does: ({ model, call }) => (model === 'claude-sonnet-4-6' && call === 2 ? 'idle' : 'good') } });
  assert.equal(bench.runs.length, 9);
  assert.deepEqual(Object.values(bench.results['coder-page']).map((x) => x.runs), [3, 3, 3]);
  assert.equal(bench.results['coder-page'].C.passed, true);
  assert.equal(bench.runs.filter((r) => !r.passed).length, 1);
});

test('the table losing a task the strongest model passes is a dropped quality, whatever it saves', async () => {
  const bench = await dry({ bench: { tasks: tasks.filter((t) => t.kind === 'runner'), configs: ['A', 'B'], repeats: 0 }, agent: { does: ({ task, model }) => (task.id === 'runner-log' && model === 'claude-sonnet-4-6' ? 'idle' : 'good') } });
  const v = verdict(bench);
  assert.equal(v.ok, false);
  assert.match(v.lines[0], /^Quality dropped: the table failed runner-log, which the strongest model passed\.$/);
  assert.match(v.lines.at(-1), /not proven/);
});

test('the containers: named r29bench-, a home of their own, provider variables by name only, the check without a network', () => {
  const a = agentArgs({ name: 'r29bench-coder-page-abc', work: '/w', brief: 'Fix it.', model: 'opus', effort: 'high', envNames: ['ANTHROPIC_BASE_URL', 'ANTHROPIC_AUTH_TOKEN'] });
  assert.deepEqual(a.slice(0, 4), ['run', '--rm', '--name', 'r29bench-coder-page-abc']);
  assert.ok(a.includes('HOME=/tmp'));
  for (const n of ['ANTHROPIC_BASE_URL', 'ANTHROPIC_AUTH_TOKEN']) assert.equal(a[a.indexOf(n) - 1], '-e', `${n} by name`);
  assert.ok(!a.some((x) => /^ANTHROPIC_[A-Z_]+=/.test(x)), 'no value of a provider on the command line');
  assert.deepEqual(a.slice(a.indexOf('--model'), a.indexOf('--model') + 4), ['--model', 'opus', '--effort', 'high']);
  assert.throws(() => agentArgs({ name: 'other', work: '/w', brief: 'x', envNames: [] }));
  const c = checkArgs({ name: 'r29bench-check-x', task: tasks[0], work: '/w' });
  assert.equal(c[c.indexOf('--network') + 1], 'none');
  assert.ok(c.some((x) => x.endsWith(':/bench:ro')));
  assert.throws(() => checkArgs({ name: 'bench-x', task: tasks[0], work: '/w' }));
});

test('only a key or gateway provider runs the bench, and the cost by the caps is said before anything starts', () => {
  assert.deepEqual(providerVars({ name: 'g', kind: 'api', env: { ANTHROPIC_BASE_URL: 'http://127.0.0.1:1', ANTHROPIC_AUTH_TOKEN: 'made-up', OTHER: '1' } }), ['ANTHROPIC_BASE_URL', 'ANTHROPIC_AUTH_TOKEN']);
  assert.throws(() => providerVars({ name: 's', kind: 'subscription', env: {} }), /key or gateway provider only/);
  assert.throws(() => providerVars({ name: 'o', kind: 'api', env: { CLAUDE_CONFIG_DIR: '/x' } }), /key or gateway provider only/);
  assert.throws(() => providerVars(null), /no such provider/);
  assert.deepEqual(costByCap({ tasks: 10, configs: 3, capTask: CAP_TASK, capRun: CAP_RUN }), { runs: 30, most: 15_000_000 });
  assert.deepEqual(costByCap({ tasks: 1, configs: 3, capTask: 500_000, capRun: 15_000_000 }), { runs: 3, most: 4_500_000 });
});
