// The two rows of `hoprig check` that run the project's own tools: "lint and types" (eslint, tsc, dart analyze, phpstan,
// ruff, mypy and the like) and "dead code" (knip, vulture; dart analyze's unused warnings). The commands are FOUND from
// the project's own files (package.json scripts and dependencies, tsconfig.json, pubspec.yaml, analysis_options.yaml,
// phpstan.neon, phpcs.xml, pyproject.toml) and run only after the person saw exactly those words and said yes once
// (`hoprig check --confirm`; the yes is kept like every yes for a project's words, src/ship/allow.mjs, so changed words
// ask again). They run in the box, like the tests row; with no box on this computer they are not checked, never run
// outside it. A project with no such tool gets one line that says which to add.
import fs from 'node:fs';
import path from 'node:path';
import { boxReady, boxWhy, commandWords, printedTail, GATE_MS } from '../mission/gate.mjs';
import { runInBox } from '../mission/boxed.mjs';
import { isAllowed } from '../ship/allow.mjs';

const TAIL = 10;
const TYPES_SCRIPTS = ['typecheck', 'type-check', 'types', 'check-types', 'tsc'];
const DEAD_SCRIPTS = ['knip', 'deadcode', 'dead-code', 'unused'];
const exists = (dir, f) => fs.existsSync(path.join(dir, f));
const readJson = (f) => {
  try {
    const j = JSON.parse(fs.readFileSync(f, 'utf8'));
    return j && typeof j === 'object' && !Array.isArray(j) ? j : null;
  } catch {
    return null;
  }
};
const readText = (f) => {
  try {
    return fs.readFileSync(f, 'utf8');
  } catch {
    return '';
  }
};
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/** The npm-like runner of a JavaScript project, from its lock file: [script runner, package runner]. */
function runnersOf(dir) {
  if (exists(dir, 'pnpm-lock.yaml')) return [(s) => ['pnpm', 'run', s], (...a) => ['pnpm', 'exec', ...a]];
  if (exists(dir, 'yarn.lock')) return [(s) => ['yarn', 'run', s], (...a) => ['yarn', 'exec', ...a]];
  if (exists(dir, 'bun.lockb') || exists(dir, 'bun.lock')) return [(s) => ['bun', 'run', s], (...a) => ['bunx', ...a]];
  return [(s) => ['npm', 'run', s], (...a) => ['npx', '--no', ...a]];
}

/**
 * What the project's files say. → { kinds, lint: [{ run, from, script? }], dead: [{ run, from, script? }], deadBy (the lint command that
 * also reports dead code, or null), add: { lint, dead } (the one line for a missing tool, or null) }
 */
export function findTools(dir) {
  const kinds = [];
  const lint = [];
  const dead = [];
  let deadBy = null;
  const add = { lint: null, dead: null };
  const pkg = readJson(path.join(dir, 'package.json'));
  if (pkg) {
    kinds.push('javascript');
    const scripts = isObj(pkg.scripts) ? pkg.scripts : {};
    const deps = { ...(isObj(pkg.dependencies) ? pkg.dependencies : {}), ...(isObj(pkg.devDependencies) ? pkg.devDependencies : {}) };
    const [script, bin] = runnersOf(dir);
    const has = (s) => typeof scripts[s] === 'string' && scripts[s].trim();
    // A script's own words are what runs, with its pre and post scripts (npm and yarn run them too): they are shown and
    // are part of what he says yes to.
    const hook = (k) => (typeof scripts[k] === 'string' ? { [k.startsWith('pre') ? 'pre' : 'post']: scripts[k] } : {});
    const named = (s) => ({ run: script(s), from: `package.json script "${s}"`, script: scripts[s], ...hook(`pre${s}`), ...hook(`post${s}`) });
    if (has('lint')) lint.push(named('lint'));
    const t = TYPES_SCRIPTS.find(has);
    if (t) lint.push(named(t));
    else if (exists(dir, 'tsconfig.json') && deps.typescript) lint.push({ run: bin('tsc', '--noEmit'), from: 'tsconfig.json' });
    const d = DEAD_SCRIPTS.find(has);
    if (d) dead.push(named(d));
    else if (deps.knip) dead.push({ run: bin('knip'), from: 'knip in package.json' });
    if (!lint.length) add.lint = 'add eslint and a "lint" script to package.json';
    if (!dead.length) add.dead = 'add knip and a "knip" script to package.json';
  }
  if (exists(dir, 'pubspec.yaml')) {
    kinds.push('dart');
    const flutter = /^\s*flutter\s*:/m.test(readText(path.join(dir, 'pubspec.yaml')));
    const run = flutter ? ['flutter', 'analyze'] : ['dart', 'analyze'];
    const from = exists(dir, 'analysis_options.yaml') ? 'analysis_options.yaml' : 'pubspec.yaml';
    lint.push({ run, from });
    deadBy = run; // its unused-code warnings are the dead-code check of a Dart project
  }
  if (exists(dir, 'composer.json') || exists(dir, 'phpstan.neon') || exists(dir, 'phpstan.neon.dist')) {
    kinds.push('php');
    if (exists(dir, 'phpcs.xml') || exists(dir, 'phpcs.xml.dist')) lint.push({ run: ['vendor/bin/phpcs'], from: exists(dir, 'phpcs.xml') ? 'phpcs.xml' : 'phpcs.xml.dist' });
    if (exists(dir, 'phpstan.neon') || exists(dir, 'phpstan.neon.dist')) lint.push({ run: ['vendor/bin/phpstan', 'analyse', '--no-progress'], from: exists(dir, 'phpstan.neon') ? 'phpstan.neon' : 'phpstan.neon.dist' });
    if (!lint.some((x) => x.from.startsWith('php'))) add.lint ||= 'add phpstan with a phpstan.neon';
    add.dead ||= 'add a dead-code rule set to phpstan (such as shipmonk/dead-code-detector)';
  }
  const py = readText(path.join(dir, 'pyproject.toml'));
  if (py || exists(dir, 'requirements.txt') || exists(dir, 'setup.py')) {
    kinds.push('python');
    if (/^\[tool\.ruff/m.test(py) || exists(dir, 'ruff.toml')) lint.push({ run: ['ruff', 'check', '.'], from: exists(dir, 'ruff.toml') ? 'ruff.toml' : 'pyproject.toml' });
    if (/^\[tool\.mypy/m.test(py) || exists(dir, 'mypy.ini')) lint.push({ run: ['mypy', '.'], from: exists(dir, 'mypy.ini') ? 'mypy.ini' : 'pyproject.toml' });
    if (/^\[tool\.vulture/m.test(py)) dead.push({ run: ['vulture'], from: 'pyproject.toml' });
    if (!lint.some((x) => /ruff|mypy/.test(x.run[0]))) add.lint ||= 'add ruff and mypy with their settings in pyproject.toml';
    if (!dead.some((x) => x.run[0] === 'vulture')) add.dead ||= 'add vulture with its settings in pyproject.toml';
  }
  if (lint.length) add.lint = null;
  if (dead.length || deadBy) add.dead = null;
  return { kinds, lint, dead, deadBy, add };
}

/** The words he says yes to: every command of both rows as it would run, with a script's own words and its pre and post. */
const entry = (x) =>
  x.script === undefined ? x.run : { run: x.run, script: x.script, ...(x.pre === undefined ? {} : { pre: x.pre }), ...(x.post === undefined ? {} : { post: x.post }) };
export const toolsBlock = (found) => ({ lint: found.lint.map(entry), dead: found.dead.map(entry) });

/** Whether he said yes to exactly these words for the project at `dir` on this computer. */
export function toolsAllowed(dir, block, cfg) {
  try {
    return isAllowed(fs.realpathSync(dir), 'tools', block, cfg);
  } catch {
    return false;
  }
}

/**
 * One row whose commands run in the box, one after the other; the first that fails ends it. o: { id, dir, commands
 * (argv lists), box, timeoutMs, runIn }. No box that answers yes: not checked, nothing runs.
 */
export async function boxedRow({ id, dir, commands, box, timeoutMs = GATE_MS, runIn = runInBox }) {
  const ready = await boxReady(box);
  if (!ready.ok) return { id, state: 'notchecked', why: ready.why };
  for (const argv of commands) {
    let b;
    try {
      b = await runIn(box, { top: dir, tree: dir, test: argv, timeoutMs });
    } catch (e) {
      return { id, state: 'notchecked', why: `the box could not run them: ${String((e && e.message) || e).slice(0, 120)}` };
    }
    if (b.busy) return { id, state: 'notchecked', why: id === 'tests' ? 'its tests run in the box now' : 'another run of this project is in the box now' };
    const r = b.r;
    if (!r || (r.code == null && !r.timedOut)) return { id, state: 'notchecked', why: boxWhy((r && r.why) || 'the box could not run them', { test: argv, tree: dir, top: dir }) };
    const cmd = commandWords(argv);
    if (r.timedOut) return { id, state: 'failed', places: [`${cmd} did not end in time`] };
    if (!(r.ok && r.code === 0)) return { id, state: 'failed', places: [`${cmd} exited with code ${r.code}`], tail: printedTail(r.out, { tree: dir, top: dir }).split('\n').filter(Boolean).slice(-TAIL) };
  }
  return { id, state: 'passed' };
}

const shown = (list) => list.map((x) => commandWords(x.run)).join(', ');
export const CONFIRM_WORDS = 'it runs in the box after your yes: hoprig check --confirm';

/** The two rows. o: { dir, box, allowed (dir, block → bool), timeoutMs, runIn } */
export async function toolRows({ dir, box, allowed = toolsAllowed, timeoutMs, runIn }) {
  const found = findTools(dir);
  const none = (id, add) => {
    const what = id === 'dead code' ? 'dead-code' : 'lint or type';
    return { id, state: 'notchecked', why: add ? `no ${what} tool found: ${add}` : `no ${what} tool known for this kind of project` };
  };
  const lintCmds = found.lint;
  const deadCmds = found.dead;
  if (!lintCmds.length && !deadCmds.length) {
    return [none('lint and types', found.add.lint), none('dead code', found.add.dead)];
  }
  if (!allowed(dir, toolsBlock(found))) {
    const wait = (id, list) => ({ id, state: 'notchecked', why: `found ${shown(list)} (${list.map((x) => x.from).join(', ')}); ${CONFIRM_WORDS}` });
    return [
      lintCmds.length ? wait('lint and types', lintCmds) : none('lint and types', found.add.lint),
      deadCmds.length ? wait('dead code', deadCmds) : found.deadBy ? wait('dead code', lintCmds.filter((x) => x.run === found.deadBy)) : none('dead code', found.add.dead),
    ];
  }
  const lint = lintCmds.length ? await boxedRow({ id: 'lint and types', dir, commands: lintCmds.map((x) => x.run), box, timeoutMs, runIn }) : none('lint and types', found.add.lint);
  let dead;
  if (deadCmds.length) dead = await boxedRow({ id: 'dead code', dir, commands: deadCmds.map((x) => x.run), box, timeoutMs, runIn });
  else if (found.deadBy) {
    // One run says both: its pass is this row's pass; its failure may be another warning, so this row is not checked then.
    const by = commandWords(found.deadBy);
    dead = lint.state === 'passed' ? { id: 'dead code', state: 'passed', note: `by ${by}` } : { id: 'dead code', state: 'notchecked', why: lint.state === 'failed' ? `in ${by}, which failed (see lint and types)` : lint.why };
  }
  else dead = none('dead code', found.add.dead);
  return [lint, dead];
}
