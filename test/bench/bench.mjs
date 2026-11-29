// The bench: ten small tasks with a check each (tasks/), run under three choices of model, so that a change of the
// model table is proven by code and numbers, never by a model's word. Lane L4 of the model, tokens and speed design.
//
// The configurations: A, the table as it is (src/models/kinds.json: each kind on its tier and effort); B, every task on
// the strongest model; C, every task on the fast model (the tier of the running kind, Sonnet: "the fast model" of the
// rules; the table's Haiku tier runs no kind). The verdict: A passes every task B passes, with no more tokens (in plus
// out, cache reads apart) and no longer median seconds. C is shown, and nothing changes from C alone.
//
// Nothing here starts a model or a program: the coding tool (`agent`) and the check (`checker`) are handed in. The
// test hands in a stand-in model (standin.mjs); the real run (run.mjs) hands in Claude Code in a container.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { KINDS, effortFor } from '../../src/models/tiers.mjs';

export const TASKS = path.join(path.dirname(fileURLToPath(import.meta.url)), 'tasks');
export const CONFIGS = Object.freeze({ A: 'the table as it is', B: 'everything on the strongest model', C: 'everything on the fast model' });
/** Tokens (in plus out) one task may use before it is stopped, and the whole run (the design's 15M). */
export const CAP_TASK = 500_000;
export const CAP_RUN = 15_000_000;
export const PARALLEL = 4;

/** The tasks: [{ id, kind, brief, may, specs, dir }], in the order of their ids. */
export function loadTasks(dir = TASKS) {
  return fs.readdirSync(dir).filter((d) => fs.existsSync(path.join(dir, d, 'task.json'))).sort().map((d) => ({ ...JSON.parse(fs.readFileSync(path.join(dir, d, 'task.json'), 'utf8')), dir: path.join(dir, d) }));
}

/** The model and effort config `config` gives a task of kind `kind` on a provider with `tiers` (tiers.mjs pickTiers). */
export function choiceFor(config, kind, tiers) {
  const k = KINDS.kinds.find((x) => x.id === kind);
  if (!k) throw new Error(`no such kind: ${kind}`);
  const runner = KINDS.kinds.find((x) => x.id === 'runner');
  const as = config === 'A' ? k : config === 'B' ? { ...k, tier: 'strongest', effort: 'high' } : config === 'C' ? { ...k, tier: runner.tier } : null;
  if (!as) throw new Error(`no such configuration: ${config}`);
  return { model: tiers[as.tier] || null, effort: effortFor(as, tiers) };
}

/**
 * Counts what one run used from the coding tool's stream (Claude Code's stream-json lines): an assistant message is
 * counted once by its id (one message comes on several lines with the same usage), as src/models/parts.mjs reads a
 * transcript; the closing `result` line gives the turns. → { add(event), use: { in, out, cached }, turns, tokens() }.
 */
export function meter() {
  const seen = new Set();
  const m = { use: { in: 0, out: 0, cached: 0 }, turns: 0, models: new Set(), tokens: () => m.use.in + m.use.out };
  const num = (u, k) => (Number.isFinite(u && u[k]) ? u[k] : 0);
  m.add = (ev) => {
    if (!ev || typeof ev !== 'object') return;
    if (ev.type === 'assistant' && ev.message) {
      const id = ev.message.id;
      if (id && seen.has(id)) return;
      if (id) seen.add(id);
      const u = ev.message.usage;
      m.use.in += num(u, 'input_tokens') + num(u, 'cache_creation_input_tokens');
      m.use.out += num(u, 'output_tokens');
      m.use.cached += num(u, 'cache_read_input_tokens');
      if (typeof ev.message.model === 'string') m.models.add(ev.message.model);
    }
    if (ev.type === 'result' && Number.isFinite(ev.num_turns)) m.turns = ev.num_turns;
  };
  return m;
}

/**
 * Runs one task once: a fresh copy of its start, the agent on it until it ends or passes the cap, then the check.
 * `agent({ task, work, brief, model, effort, onEvent, signal })` resolves when the tool has ended; `checker({ task, work })`
 * resolves to { passed, out }. `spend(tokens)` hears every token as it is used and `over()` stops the task when the whole
 * run is at its cap. → { task, kind, config, model, effort, passed, capped, out, use, tokens, seconds, turns, models }.
 */
export async function runTask({ task, config, tiers, agent, checker, capTask = CAP_TASK, keep = false, now = Date.now, spend = () => {}, over = () => false }) {
  const { model, effort } = choiceFor(config, task.kind, tiers);
  const work = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), `bench-${task.id}-${config}-`)));
  fs.cpSync(path.join(task.dir, 'start'), work, { recursive: true });
  const m = meter();
  const stop = new AbortController();
  let capped = false; // false, 'task' (this task passed its cap) or 'run' (the whole run reached its cap)
  const onEvent = (ev) => {
    const before = m.tokens();
    m.add(ev);
    spend(m.tokens() - before);
    if (!capped && (m.tokens() > capTask || over())) {
      capped = m.tokens() > capTask ? 'task' : 'run';
      stop.abort();
    }
  };
  const t0 = now();
  let failure = null;
  try {
    await agent({ task, work, brief: task.brief, model, effort, onEvent, signal: stop.signal });
  } catch (e) {
    if (!capped) failure = String(e && e.message ? e.message : e).slice(0, 200);
  }
  const seconds = Math.round((now() - t0) / 100) / 10;
  // A run stopped at its cap did not finish its work: it does not pass, whatever its files say.
  const check = capped || failure ? { passed: false, out: capped === 'task' ? 'stopped at the cap of the task' : capped === 'run' ? 'stopped at the cap of the run' : failure } : await checker({ task, work });
  if (!keep) fs.rmSync(work, { recursive: true, force: true });
  return { task: task.id, kind: task.kind, config, model, effort, passed: !!check.passed, capped, out: check.out || '', use: { ...m.use }, tokens: m.tokens(), seconds, turns: m.turns, models: [...m.models] };
}

/** Runs `jobs` (functions giving promises) `parallel` at a time; a job is skipped (null) once `full()` says so. */
async function pool(jobs, parallel, full) {
  const out = new Array(jobs.length).fill(null);
  let next = 0;
  const worker = async () => {
    while (next < jobs.length) {
      const i = next++;
      if (full()) continue;
      out[i] = await jobs[i]();
    }
  };
  await Promise.all(Array.from({ length: Math.min(parallel, jobs.length) }, worker));
  return out;
}

/**
 * The whole bench: every task once per configuration, `parallel` at a time; a task whose configurations disagree runs
 * `repeats` more times in each, and the majority counts (the design's rule). Once the run has used `capRun` tokens the
 * running tasks are stopped, nothing new starts, and those runs are listed as not run. → { runs: [run], results: { [task]: { [config]: { passed, runs } } }, used, stoppedAtCap, notRun }.
 */
export async function runBench({ tasks = loadTasks(), configs = Object.keys(CONFIGS), tiers, agent, checker, capTask = CAP_TASK, capRun = CAP_RUN, parallel = PARALLEL, repeats = 2, onRun = () => {}, now = Date.now }) {
  const runs = [];
  let used = 0;
  const full = () => used >= capRun;
  // `used` grows with every message of every task running, so the run stops at its cap, not a few tasks after it.
  const job = (task, config) => async () => {
    const r = await runTask({ task, config, tiers, agent, checker, capTask, now, spend: (d) => { used += d; }, over: full });
    if (r.capped === 'run') return null;
    runs.push(r);
    onRun(r);
    return r;
  };
  const first = tasks.flatMap((t) => configs.map((c) => ({ t, c })));
  const done = await pool(first.map(({ t, c }) => job(t, c)), parallel, full);
  const notRun = first.filter((_, i) => !done[i]).map(({ t, c }) => `${t.id} ${c}`);
  const disagree = notRun.length ? [] : tasks.filter((t) => new Set(runs.filter((r) => r.task === t.id).map((r) => r.passed)).size > 1);
  const again = disagree.flatMap((t) => configs.flatMap((c) => Array.from({ length: repeats }, () => ({ t, c }))));
  const more = await pool(again.map(({ t, c }) => job(t, c)), parallel, full);
  notRun.push(...again.filter((_, i) => !more[i]).map(({ t, c }) => `${t.id} ${c} (repeat)`));
  const results = {};
  for (const t of tasks) {
    results[t.id] = {};
    for (const c of configs) {
      const of = runs.filter((r) => r.task === t.id && r.config === c);
      results[t.id][c] = { passed: of.length > 0 && of.filter((r) => r.passed).length * 2 > of.length, runs: of.length };
    }
  }
  return { runs, results, used, stoppedAtCap: full() && notRun.length > 0, notRun, configs, tasks: tasks.map((t) => t.id), capTask, capRun };
}

const median = (xs) => {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};

/** The totals of one configuration: { passed, tasks, tokens, in, out, cached, medianSeconds, runs }. */
export function totalsOf(bench, config) {
  const of = bench.runs.filter((r) => r.config === config);
  const sum = (f) => of.reduce((a, r) => a + f(r), 0);
  return { passed: bench.tasks.filter((t) => bench.results[t][config] && bench.results[t][config].passed).length, tasks: bench.tasks.length, tokens: sum((r) => r.tokens), in: sum((r) => r.use.in), out: sum((r) => r.use.out), cached: sum((r) => r.use.cached), medianSeconds: median(of.map((r) => r.seconds)), runs: of.length };
}

/** The design's rule, A (the table) against B (the strongest): { decided, ok, lines }. */
export function verdict(bench) {
  if (bench.notRun.length) return { decided: false, ok: false, lines: [`Not decided: ${bench.notRun.length} runs did not finish because the run reached its cap of ${bench.capRun.toLocaleString('en-US')} tokens.`] };
  const a = totalsOf(bench, 'A');
  const b = totalsOf(bench, 'B');
  const lost = bench.tasks.filter((t) => bench.results[t].B.passed && !bench.results[t].A.passed);
  const lines = [
    lost.length ? `Quality dropped: the table failed ${lost.join(', ')}, which the strongest model passed.` : `Quality held: the table passed every task the strongest model passed (${a.passed} and ${b.passed} of ${a.tasks}).`,
    a.tokens <= b.tokens ? `Tokens: the table used ${a.tokens.toLocaleString('en-US')}, the strongest model ${b.tokens.toLocaleString('en-US')}.` : `Tokens: the table used more, ${a.tokens.toLocaleString('en-US')} against ${b.tokens.toLocaleString('en-US')}.`,
    a.medianSeconds <= b.medianSeconds ? `Time: a task took ${a.medianSeconds} s on the table and ${b.medianSeconds} s on the strongest model (median).` : `Time: a task took longer on the table, ${a.medianSeconds} s against ${b.medianSeconds} s (median).`,
  ];
  const ok = !lost.length && a.tokens <= b.tokens && a.medianSeconds <= b.medianSeconds;
  if (bench.results[bench.tasks[0]] && bench.results[bench.tasks[0]].C) lines.push(`The fast model passed ${totalsOf(bench, 'C').passed} of ${a.tasks}; nothing changes from this alone.`);
  lines.push(ok ? 'Verdict: the table is right for fewer tokens.' : 'Verdict: the table is not proven; keep the change out.');
  return { decided: true, ok, lines };
}

const n = (x) => x.toLocaleString('en-US');
/** The report: one row per run, the totals per configuration, the verdict. Plain Markdown. */
export function report(bench) {
  const head = ['| task | kind | config | model | effort | passed | in | out | cached | seconds | turns |', '|---|---|---|---|---|---|---|---|---|---|---|'];
  const rows = [...bench.runs].sort((x, y) => x.task.localeCompare(y.task) || x.config.localeCompare(y.config)).map((r) => `| ${r.task} | ${r.kind} | ${r.config} | ${r.model || '-'} | ${r.effort || '-'} | ${r.passed ? 'yes' : r.capped ? 'no (its cap)' : 'no'} | ${n(r.use.in)} | ${n(r.use.out)} | ${r.use.cached ? n(r.use.cached) : 'not reported'} | ${r.seconds} | ${r.turns} |`);
  const totals = ['| config | what | passed | tokens (in + out) | cached | median seconds | runs |', '|---|---|---|---|---|---|---|', ...bench.configs.map((c) => {
    const t = totalsOf(bench, c);
    return `| ${c} | ${CONFIGS[c]} | ${t.passed} of ${t.tasks} | ${n(t.tokens)} | ${t.cached ? n(t.cached) : 'not reported'} | ${t.medianSeconds} | ${t.runs} |`;
  })];
  return ['# Bench', '', ...head, ...rows, '', ...totals, '', `Used ${n(bench.used)} tokens of the cap of ${n(bench.capRun)}; ${n(bench.capTask)} per task.`, '', ...verdict(bench).lines, ''].join('\n');
}
