// `hoprig check`: the one list a coding session runs in a project before it says "done", and that a Work task must pass.
// One line per check: passed, failed with the place, or not checked with why (never counted as passed).
//
//   tests         the project's test command, only in the box the product uses for task tests (src/box); with no box
//                 on this computer: not checked, never a run outside it
//   leftovers     to-do marks and debug lines in the lines the change added
//   secrets       a key, token or password shape in the lines the change added (named by place, never printed)
//   copies        a block of eight or more lines of the change that stands elsewhere in the project
//   dependencies  the dependencies the change adds or changes, named for review
//   look          a project's preview that already runs (--look <address>): the Check's page errors, failed requests and
//                 sideways scrolling; it never starts a preview
//
// Every command it runs is an array of words. A file of the project never makes it run something: the test command is the
// one the person typed after "--" or the owner's own setting for the project, and it runs in the box.
// Exit code: 0 all passed, 1 a check failed, 3 nothing failed but a check could not run, 2 a wrong option.
import path from 'node:path';
import { gitRead } from '../gitread.mjs';
import { boxReady, commandWords, printedTail, boxWhy, GATE_MS } from '../mission/gate.mjs';
import { runInBox } from '../mission/boxed.mjs';
import { capture } from '../setup/system.mjs';
import { changeRows, summary } from './change.mjs';

export { summary };
import { verdict } from './verdict.mjs';

export const USAGE = `usage: hoprig check [--base <commit>] [--look <address>] [-- <test command...>]
  Run in a project before you say done. One line per check, passed, failed or not checked:
    tests         the test command (the one after "--", or the one set for the project), in the box
    leftovers     to-do marks and debug lines in the lines you changed
    secrets       a key, token or password in the lines you changed (named by place, never printed)
    copies        a block of 8 or more lines you added that stands elsewhere in the project
    dependencies  the dependencies you added or changed
    look          with --look: a preview that already runs on this computer, looked at for page errors
  The change is your work against --base (default: where your branch left the main one) and the new files.
  A line you mean to keep, such as a program's own output, carries the words hoprig-check-ok.
  Exit code: 0 all passed, 1 a check failed, 3 a check could not run, 2 a wrong option.
`;

export const LINES_MAX = 40;
const SHOWN = 3; // places named on one line
const TAIL = 10;
const REF = /^[A-Za-z0-9_][A-Za-z0-9._/~^@-]{0,99}$/;

/** One row as one line. */
export function lineOf(r) {
  if (r.state === 'passed') return `${r.id}: passed${r.note ? `, ${r.note}` : ''}`;
  if (r.state === 'notchecked') return `${r.id}: not checked: ${r.why}`;
  const p = r.places || [];
  return `${r.id}: failed: ${p.slice(0, SHOWN).join('; ')}${p.length > SHOWN ? ` and ${p.length - SHOWN} more` : ''}`;
}

/** The rows as the lines a session reads: one per row, a failed test's last lines under it, then one summary line. At most LINES_MAX. */
export function format(rows) {
  const out = [];
  for (const r of rows) {
    out.push(lineOf(r));
    for (const t of (r.tail || []).slice(-TAIL)) out.push(`  ${t}`);
  }
  out.push(summary(rows));
  return out.length > LINES_MAX ? [...out.slice(0, LINES_MAX - 2), `and ${out.length - LINES_MAX + 1} more lines`, out[out.length - 1]] : out;
}

/** The exit code of a list of rows. */
export const exitOf = (rows) => (rows.some((r) => r.state === 'failed') ? 1 : rows.some((r) => r.state === 'notchecked') ? 3 : 0);

/**
 * The tests row. o: { dir, test (argv or null), box ({ check, run }), timeoutMs }. With no test command, or no box that
 * answers yes, the row is not checked: nothing runs.
 */
export async function testsRow({ dir, test, box, timeoutMs = GATE_MS, runIn = runInBox }) {
  if (!Array.isArray(test) || !test.length) return { id: 'tests', state: 'notchecked', why: 'no test command is set for this project (give it after "--")' };
  const ready = await boxReady(box);
  if (!ready.ok) return { id: 'tests', state: 'notchecked', why: ready.why };
  let b;
  try {
    b = await runIn(box, { top: dir, tree: dir, test, timeoutMs });
  } catch (e) {
    return { id: 'tests', state: 'notchecked', why: `the box could not run them: ${String((e && e.message) || e).slice(0, 120)}` };
  }
  if (b.busy) return { id: 'tests', state: 'notchecked', why: 'its tests run in the box now' };
  const r = b.r;
  if (!r || (r.code == null && !r.timedOut)) return { id: 'tests', state: 'notchecked', why: boxWhy((r && r.why) || 'the box could not run them', { test, tree: dir, top: dir }) };
  const cmd = commandWords(test);
  if (r.timedOut) return { id: 'tests', state: 'failed', places: [`${cmd} did not end in time`] };
  if (r.ok && r.code === 0) return { id: 'tests', state: 'passed' };
  return { id: 'tests', state: 'failed', places: [`${cmd} exited with code ${r.code}`], tail: printedTail(r.out, { tree: dir, top: dir }).split('\n').filter(Boolean).slice(-TAIL) };
}

const LOOPBACK = new Set(['127.0.0.1', 'localhost', '[::1]']);

/**
 * The look row, for a preview that already runs at `address` on this computer. It calls the Check's look (look.mjs) and
 * starts nothing: when nothing answers, the row says so.
 */
export async function lookRow({ address, look, dir }) {
  const id = 'look';
  if (!address) return { id, state: 'notchecked', why: 'no preview is running (open one with Preview, then give its address with --look)' };
  let u;
  try {
    u = new URL(address);
  } catch {
    return { id, state: 'notchecked', why: 'the address is not an address' };
  }
  if (u.protocol !== 'http:' || !LOOPBACK.has(u.hostname)) return { id, state: 'notchecked', why: 'only a preview on this computer is looked at' };
  let r;
  try {
    r = await look(u.href, { dir, dark: false });
  } catch (e) {
    return { id, state: 'notchecked', why: `the look could not run: ${String((e && e.message) || e).slice(0, 100)}` };
  }
  if (!r || !r.reached) return { id, state: 'notchecked', why: 'nothing answers at that address' };
  const v = verdict(r);
  if (r.problems && r.problems.length) return { id, state: 'failed', places: v.lines };
  if (r.browser === false) return { id, state: 'notchecked', why: 'the page answers, but pictures and page errors need Chrome or Chromium on this computer' };
  if (r.partial) return { id, state: 'notchecked', why: 'stopped at its time limit before every size was looked at' };
  return { id, state: 'passed' };
}

/** Parses the words after `hoprig check`. → { base, look, test } or { why } */
export function parseArgs(args) {
  const out = { base: null, look: null, test: null };
  let i = 0;
  for (; i < args.length && args[i] !== '--'; i++) {
    const a = args[i];
    const m = /^--(base|look)(?:=(.*))?$/.exec(a);
    if (!m) return { why: `unknown option: ${a}` };
    const v = m[2] !== undefined ? m[2] : args[++i];
    if (v === undefined || v === '' || v.startsWith('-')) return { why: `--${m[1]} needs a value` };
    out[m[1]] = v;
  }
  if (i < args.length) {
    out.test = args.slice(i + 1);
    if (!out.test.length) return { why: 'the test command comes after "--"' };
  }
  if (out.base !== null && !REF.test(out.base)) return { why: '--base is a commit, branch or tag name' };
  return out;
}

/** Where the change started: the commit of the main branch this one left; the head itself when there is none. */
async function baseOf(dir, run) {
  for (const ref of ['origin/HEAD', 'origin/main', 'origin/master', 'main', 'master']) {
    const m = await gitRead(dir, ['merge-base', 'HEAD', ref], { run });
    const sha = m.ok ? m.stdout.trim() : '';
    if (/^[0-9a-f]{40,64}$/.test(sha)) return sha;
  }
  return 'HEAD';
}

/**
 * The rows for a folder. o: { dir, base, test, box, look, address, run, only (the ids wanted; all when not given) }.
 */
export async function runCheck(o) {
  const run = o.run || capture;
  const want = (id) => !o.only || o.only.includes(id);
  const rows = [];
  const [tests, change] = await Promise.all([
    want('tests') ? testsRow({ dir: o.dir, test: o.test, box: o.box }) : null,
    changeRows({ dir: o.dir, base: o.base, run }),
  ]);
  if (tests) rows.push(tests);
  rows.push(...change.filter((r) => want(r.id)));
  if (want('look')) rows.push(await lookRow({ address: o.address, look: o.look, dir: o.lookDir }));
  return rows;
}

/** `hoprig check`. Returns the exit code. */
export async function main(args = [], { out = process.stdout, err = process.stderr, cwd = process.cwd(), box = null, look = null, run = capture, settings = null } = {}) {
  const p = parseArgs(args);
  if (p.why) {
    err.write(`hoprig check: ${p.why}\n${USAGE}`);
    return 2;
  }
  const top = await gitRead(cwd, ['rev-parse', '--show-toplevel'], { run });
  if (!top.ok || !top.stdout.trim()) {
    err.write('hoprig check: this folder is not in a git project\n');
    return 2;
  }
  const dir = top.stdout.trim();
  const base = p.base || (await baseOf(dir, run));
  let test = p.test;
  if (!test) {
    try {
      const s = settings ? settings() : (await import('../mission/settings.mjs')).missionSettings((await import('../config.mjs')).loadConfig());
      test = (s.projects[path.basename(dir)] || {}).test || null;
    } catch {
      test = null;
    }
  }
  const theBox = box || (await import('../mission/seam.mjs')).box();
  const lookFn = look || (await import('./look.mjs')).look;
  let tmp = null;
  if (p.look) {
    const fs = await import('node:fs');
    const os = await import('node:os');
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hoprig-check-'));
  }
  try {
    const rows = await runCheck({ dir, base, test, box: theBox, look: lookFn, address: p.look, lookDir: tmp, run });
    out.write(`${format(rows).join('\n')}\n`);
    return exitOf(rows);
  } finally {
    if (tmp) (await import('node:fs')).rmSync(tmp, { recursive: true, force: true });
  }
}
