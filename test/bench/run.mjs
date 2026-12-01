// The real run of the bench: Claude Code in a container per task, on a provider of this computer, under the
// configurations A, B and C (bench.mjs). It spends usage: it starts only with --yes, and stops at its caps.
//
//   node test/bench/run.mjs --profile <provider> --yes [--configs A,B,C] [--tasks id,id] [--cap-task 500000]
//        [--cap-run 15000000] [--parallel 4] [--out bench-report.md]
//
// Without --yes it prints what would run and the most it could cost, and starts nothing. Only Docker containers and
// an image whose names start with r29bench- are made, started or stopped; no other container is touched. Each task
// runs in a container of its own with a home of its own (nothing of this computer's home is in it), its work folder
// a fresh copy of the task's start; the check runs in a second container without a network. The provider must be a
// key or gateway provider (its variables are handed to the container by name, never written on a command line); a
// subscription sign-in is refused, it stays with the coding tool on this computer.
import { spawn, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { CAP_RUN, CAP_TASK, CONFIGS, PARALLEL, choiceFor, loadTasks, report, runBench } from './bench.mjs';

export const BENCH = path.dirname(fileURLToPath(import.meta.url));
export const PREFIX = 'r29bench-';
export const IMAGE = `${PREFIX}image`;
const TASK_MINUTES = 20; // a task that has not ended by then is stopped; it does not pass
const ID = () => crypto.randomBytes(3).toString('hex');
const uidGid = () => (typeof process.getuid === 'function' ? `${process.getuid()}:${process.getgid()}` : '1000:1000');

/** The arguments of the container that runs Claude Code on one task. `envNames`: variable names only, never values. */
export function agentArgs({ name, work, brief, model, effort, envNames, image = IMAGE, user = uidGid(), maxTurns = 80 }) {
  if (!name.startsWith(PREFIX)) throw new Error(`a container of the bench is named ${PREFIX}...`);
  return [
    'run', '--rm', '--name', name, '--network', 'host', '--user', user, '--memory', '2g', '--cpus', '2',
    '-e', 'HOME=/tmp', '-e', 'CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1',
    ...envNames.flatMap((n) => ['-e', n]),
    '-v', `${work}:/work`, '-w', '/work', image,
    'claude', '-p', brief, '--output-format', 'stream-json', '--verbose', '--dangerously-skip-permissions', '--max-turns', String(maxTurns),
    ...(model ? ['--model', model] : []), ...(effort ? ['--effort', effort] : []),
  ];
}

/** The arguments of the container that checks one task's work: no network, the bench read only. */
export function checkArgs({ name, task, work, image = IMAGE, user = uidGid() }) {
  if (!name.startsWith(PREFIX)) throw new Error(`a container of the bench is named ${PREFIX}...`);
  const id = path.basename(task.dir);
  return ['run', '--rm', '--name', name, '--network', 'none', '--user', user, '-e', 'HOME=/tmp', '-v', `${BENCH}:/bench:ro`, '-v', `${work}:/work`, image, 'node', `/bench/tasks/${id}/check.mjs`, `/bench/tasks/${id}/start`, '/work'];
}

/** The variable names of a provider handed to the container; refuses a provider that is not a key or a gateway. */
export function providerVars(profile) {
  if (!profile) throw new Error('There is no such provider on this computer.');
  if (profile.kind !== 'api' || profile.hub || (profile.env && profile.env.CLAUDE_CONFIG_DIR)) throw new Error(`The bench runs on a key or gateway provider only; ${profile.name} is not one.`);
  return Object.keys(profile.env).filter((k) => /^(ANTHROPIC_|CLAUDE_CODE_)[A-Z0-9_]+$/.test(k));
}

/** The most the run can use, by its caps: { runs, most }. */
export function costByCap({ tasks, configs, capTask, capRun, repeats = 2 }) {
  const runs = tasks * configs;
  return { runs, most: Math.min(runs * (1 + repeats) * capTask, capRun) };
}

function dockerAgent({ env, envNames }) {
  return ({ task, work, brief, model, effort, onEvent, signal }) => new Promise((resolve, reject) => {
    const name = `${PREFIX}${task.id}-${ID()}`;
    const p = spawn('docker', agentArgs({ name, work, brief, model, effort, envNames }), { env, stdio: ['ignore', 'pipe', 'pipe'] });
    const kill = () => spawnSync('docker', ['kill', name], { stdio: 'ignore' });
    const timer = setTimeout(kill, TASK_MINUTES * 60_000);
    signal.addEventListener('abort', kill, { once: true });
    let err = '';
    p.stderr.on('data', (d) => { err = (err + d).slice(-400); });
    readline.createInterface({ input: p.stdout }).on('line', (line) => {
      try {
        onEvent(JSON.parse(line));
      } catch {
        /* not a line of the stream */
      }
    });
    p.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0 || signal.aborted) resolve();
      else reject(new Error(`the coding tool ended with ${code}: ${err.trim()}`));
    });
  });
}

function dockerChecker({ task, work }) {
  return new Promise((resolve) => {
    const p = spawn('docker', checkArgs({ name: `${PREFIX}check-${task.id}-${ID()}`, task, work }), { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    p.stdout.on('data', (d) => { out += d; });
    p.stderr.on('data', (d) => { out += d; });
    p.on('close', (code) => resolve({ passed: code === 0, out: out.trim().slice(-400) }));
  });
}

function args(argv) {
  const o = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--yes') o.yes = true;
    else if (a.startsWith('--')) o[a.slice(2)] = argv[++i];
  }
  return o;
}

async function main() {
  const o = args(process.argv.slice(2));
  const { readProfile } = await import('../../src/profiles.mjs');
  const { knownModelsFor } = await import('../../src/models/catalog.mjs');
  const { pickTiers } = await import('../../src/models/tiers.mjs');
  const profile = readProfile(String(o.profile || ''));
  const envNames = providerVars(profile);
  const tiers = pickTiers(knownModelsFor(profile), profile);
  if (tiers.missing) throw new Error(`${profile.name} names no Haiku, Sonnet or Opus model, so the bench cannot choose models on it.`);
  const configs = (o.configs || 'A,B,C').split(',').filter((c) => CONFIGS[c]);
  const tasks = loadTasks().filter((t) => !o.tasks || o.tasks.split(',').includes(t.id));
  const capTask = Number(o['cap-task'] || CAP_TASK);
  const capRun = Number(o['cap-run'] || CAP_RUN);
  const cost = costByCap({ tasks: tasks.length, configs: configs.length, capTask, capRun });
  console.log(`${cost.runs} runs (${tasks.length} tasks, configurations ${configs.join(', ')}) on ${profile.name}; each task stops at ${capTask.toLocaleString('en-US')} tokens, the run at ${capRun.toLocaleString('en-US')}: at most ${cost.most.toLocaleString('en-US')} tokens.`);
  for (const t of tasks) console.log(`  ${t.id}: ${configs.map((c) => `${c} ${Object.values(choiceFor(c, t.kind, tiers)).filter(Boolean).join(' ')}`).join(', ')}`);
  if (!o.yes) return console.log('Nothing was started: add --yes to run it.');
  if (spawnSync('docker', ['image', 'inspect', IMAGE], { stdio: 'ignore' }).status !== 0) {
    const b = spawnSync('docker', ['build', '-t', IMAGE, BENCH], { stdio: 'inherit' });
    if (b.status !== 0) throw new Error('The image of the bench could not be built.');
  }
  // The provider's values reach the containers through docker's own environment, by name (`-e NAME`).
  const { profileEnv } = await import('../../src/profiles.mjs');
  const env = { ...process.env, ...Object.fromEntries(Object.entries(profileEnv(profile, {})).filter(([k]) => envNames.includes(k))) };
  const bench = await runBench({ tasks, configs, tiers, agent: dockerAgent({ env, envNames }), checker: dockerChecker, capTask, capRun, parallel: Number(o.parallel || PARALLEL), onRun: (r) => console.log(`${r.task} ${r.config}: ${r.passed ? 'passed' : 'failed'}, ${r.tokens.toLocaleString('en-US')} tokens, ${r.seconds} s`) });
  const text = report(bench);
  fs.writeFileSync(o.out || 'bench-report.md', text);
  console.log(text);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((e) => {
    console.error(e.message);
    process.exit(1);
  });
}
