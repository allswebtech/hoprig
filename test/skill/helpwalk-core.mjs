// "help" is the word a person types to be safe. So after EVERY command bin/hoprig.mjs dispatches, and after every
// subcommand its own help names, `help`, `--help` and `-h` print help and do nothing else: no file written or
// changed, no program started, no connection made. Without this, "service uninstall help" turned the background
// dashboard off (systemctl), "machines join help" ran ssh to a computer named "help", "auto on --help" turned Auto mode
// on, "add <name> --help" started adding a profile, and help requests asked GitHub who is signed in (gh api user).
//
// The commands come from the dispatch itself (its case labels), the subcommands from the help each command prints, so
// a command added later is walked without a word here; one without help fails. Each case runs in a home of its own,
// seeded with settings, a profile and a state file, with every child_process call and every connection refused and
// written down by a preload, and with the runner's traps first on PATH. The home's listing (sizes, times, contents)
// before and after is the proof that nothing was written.
//
// The walk is about 900 children. As one file it took two to four minutes alone and passed the limit of a file (six
// minutes) under load, so it is walked in parts: each test/skill/helpwalk-<part>.test.mjs walks the commands whose
// first letter is in its range (PARTS below), and test/skill/helpwalk-parts.test.mjs holds that every command of the
// dispatch is in exactly one part, that each part has its file, and that the whole walk is still as big as before.
// This file is what the parts share; it has no tests of its own.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { NO_OWN_HELP } from '../../src/helptext.mjs';
import { PASSED_ON, VALUE_PLACES } from '../../src/helpwords.mjs';
import { ROOT, probeEnv } from '../../tools/build-skill.mjs';
import { sealed } from '../seal.mjs';

const BIN = path.join(ROOT, 'bin/hoprig.mjs');
const WORDS = ['help', '--help', '-h'];
// A made-up value before the help word: also the name of the seeded profile, so "rm alpha help" names a real one.
const VALUE = 'alpha';

/** Every command of the dispatch: the case labels of bin/hoprig.mjs's main(). */
export function dispatched() {
  const src = fs.readFileSync(BIN, 'utf8');
  return [...new Set([...src.slice(src.indexOf('async function main(')).matchAll(/^\s*case '([^']+)':/gm)].map((m) => m[1]))];
}

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The subcommands a command's own help names: the words after "hoprig <cmd>" at the start of a line (a|b|c too). */
export function subsOf(cmd, text) {
  const re = new RegExp(`^\\s*(?:usage:\\s*)?hoprig ${esc(cmd)} ((?:[a-z][a-z-]*\\s*\\|\\s*)*[a-z][a-z-]*)(?=\\s|$)`);
  const subs = new Set();
  for (const line of text.split('\n')) {
    const m = re.exec(line);
    if (m) for (const s of m[1].split('|')) subs.add(s.trim());
  }
  return [...subs];
}

// Refuses and writes down every program a child would start and every connection it would make. Loaded by
// --require ahead of the runner's own wrap, so a call never reaches the wrap's traps either.
const PRELOAD = `'use strict';
const cp = require('node:child_process');
const fs = require('node:fs');
const net = require('node:net');
const log = process.env.HELPWALK_LOG;
const note = (s) => { try { fs.appendFileSync(log, s.replace(/\\n/g, ' ') + '\\n'); } catch {} };
const stop = (what) => { note(what); const e = new Error('a help request started something: ' + what); e.code = 'EHELPWALK'; throw e; };
for (const k of ['spawn', 'spawnSync', 'exec', 'execSync', 'execFile', 'execFileSync', 'fork']) {
  cp[k] = function (file, args) { stop(k + ' ' + String(file) + (Array.isArray(args) ? ' ' + args.join(' ') : '')); };
}
require('node:module').syncBuiltinESMExports();
net.Socket.prototype.connect = function (o) { stop('connect ' + JSON.stringify(o).slice(0, 120)); };
net.Server.prototype.listen = function (o) { stop('listen ' + JSON.stringify(o ?? null).slice(0, 60)); };
globalThis.fetch = async (u) => stop('fetch ' + String(u));
`;

const sha = (b) => crypto.createHash('sha256').update(b).digest('hex').slice(0, 16);

/** Every entry under `dir`: a file by size, time and content, a folder, a link by its target. */
function listing(dir) {
  const out = {};
  for (const rel of fs.readdirSync(dir, { recursive: true }).sort()) {
    const p = path.join(dir, rel);
    const st = fs.lstatSync(p);
    out[rel] = st.isSymbolicLink() ? `link ${fs.readlinkSync(p)}` : st.isDirectory() ? 'dir' : `${st.size} ${st.mtimeMs} ${st.mode} ${sha(fs.readFileSync(p))}`;
  }
  return out;
}

function diff(a, b) {
  const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])].sort();
  return keys.filter((k) => a[k] !== b[k]).map((k) => (a[k] === undefined ? `made ${k}` : b[k] === undefined ? `removed ${k}` : `changed ${k}`));
}

/** A home with settings, one profile and a state file, as a person's would have. */
function seedHome(root) {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(root, 'home-')));
  fs.mkdirSync(path.join(home, 'config'));
  fs.writeFileSync(path.join(home, 'config', 'config.json'), `${JSON.stringify({ autoSwitch: { enabled: false, order: [VALUE] } }, null, 2)}\n`);
  fs.mkdirSync(path.join(home, 'profiles'));
  fs.writeFileSync(path.join(home, 'profiles', `${VALUE}.env`), 'LABEL=Alpha\nANTHROPIC_BASE_URL=http://127.0.0.1:1\nANTHROPIC_AUTH_TOKEN=example-not-a-key\n');
  fs.mkdirSync(path.join(home, 'state'));
  fs.writeFileSync(path.join(home, 'state', 'kept.txt'), 'kept\n');
  fs.mkdirSync(path.join(home, 'Workspace'));
  fs.mkdirSync(path.join(home, 'tmp'));
  return home;
}

/**
 * `hoprig ...args` in a seeded home of its own: { code, out, err, ran, changed, timedOut }. `signal`: the test's own.
 * The wait is for the child's end, never for a time: on a loaded computer a help request waited more than 20 s for a
 * processor and was counted as one that did not end. One that does not end at all is ended when the test's limit
 * aborts the signal, and named on stderr.
 */
function run(root, preload, args, signal) {
  const home = seedHome(root);
  const log = path.join(path.dirname(home), `${path.basename(home)}.log`);
  const before = listing(home);
  return new Promise((resolve) => {
    const env = sealed({ ...probeEnv(home), TMPDIR: path.join(home, 'tmp'), PORT: '0', HELPWALK_LOG: log, NODE_OPTIONS: `--require ${JSON.stringify(preload)}` });
    const child = spawn(process.execPath, [BIN, ...args], { env, cwd: home, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (err += d));
    let timedOut = false;
    const stop = () => {
      timedOut = true;
      process.stderr.write(`hoprig ${args.join(' ')}: did not end by the limit of its test\n`);
      child.kill('SIGKILL');
    };
    signal?.addEventListener('abort', stop, { once: true });
    child.on('close', (code) => {
      signal?.removeEventListener('abort', stop);
      const changed = diff(before, listing(home));
      const ran = fs.existsSync(log) ? fs.readFileSync(log, 'utf8').split('\n').filter(Boolean) : [];
      fs.rmSync(home, { recursive: true, force: true });
      fs.rmSync(log, { force: true });
      resolve({ code, out, err, ran, changed, timedOut });
    });
  });
}

async function some(jobs, n = Math.min(6, os.availableParallelism())) {
  const results = new Array(jobs.length);
  let next = 0;
  await Promise.all(Array.from({ length: n }, async () => {
    while (next < jobs.length) {
      const i = next++;
      results[i] = await jobs[i]();
    }
  }));
  return results;
}

/**
 * What went wrong in one case, or '' when it only printed its help. Its help names `hoprig <cmd>`, and with `sub`
 * names that subcommand too (its own line: "hoprig service install|uninstall|status|restart" names uninstall).
 */
function verdict(r, { top, cmd, sub }) {
  const own = sub ? `hoprig ${cmd} ${sub}` : `hoprig ${cmd}`;
  const names = r.out.includes(`hoprig ${cmd}`) && (!sub || subsOf(cmd, r.out).includes(sub));
  const why = [];
  if (r.timedOut) why.push('did not end');
  if (r.code !== 0) why.push(`exit ${r.code}`);
  if (r.ran.length) why.push(`started ${r.ran.slice(0, 2).join(' | ')}`);
  if (r.changed.length) why.push(`${r.changed.slice(0, 3).join(', ')}`);
  if (r.err.trim()) why.push(`said on stderr: ${r.err.trim().split('\n')[0].slice(0, 100)}`);
  if (!r.out.trim()) why.push('printed nothing');
  else if (r.out === top) why.push('printed the top help');
  else if (r.out.includes(NO_OWN_HELP)) why.push('has no help written for it (src/helptext.mjs)');
  else if (!names) why.push(`no "${own}" in its help (${r.out.trim().split('\n')[0].slice(0, 80)})`);
  return why.join('; ');
}

/**
 * The cases of one command after its bare help: a made-up value after the command, and each subcommand its help names
 * with each help word, alone and after a made-up value. `text` is what "hoprig <cmd> --help" printed.
 * → { subs, more: [{ args, cmd, sub }] }
 */
export function casesOf(c, text) {
  const passed = Object.hasOwn(PASSED_ON, c);
  const subs = subsOf(c, text).filter((s) => !passed || PASSED_ON[c].includes(s));
  const more = [];
  // A made-up value after the command: its words are read as the command reads them.
  if (!passed) for (const w of WORDS) more.push({ args: [c, VALUE, w], cmd: c });
  for (const s of subs) {
    const value = VALUE_PLACES.some(([vc, vs]) => vc === c && vs === s);
    for (const w of WORDS) {
      if (w === 'help' && value) continue; // there "help" is a value (a task's title, a word to search for)
      more.push({ args: [c, s, w], cmd: c, sub: s });
      more.push({ args: [c, s, VALUE, w], cmd: c, sub: s });
    }
  }
  return { subs, more };
}

/**
 * The parts of the walk, by the first letter of the command (a leading "_" left out). Each file alone on Linux, three
 * runs each on 4 Dec 2026 (the whole walk as one file took 117 s there): a to g 13 to 14 s, h to r 18 to 22 s, s 22
 * to 23 s, t to z 20 to 23 s.
 */
export const PARTS = { 'a-g': ['a', 'g'], 'h-r': ['h', 'r'], s: ['s', 's'], 't-z': ['t', 'z'] };

/** The part a command is walked in, or null when its first letter is in none. */
export function partOf(cmd) {
  const first = cmd.replace(/^_+/, '')[0] ?? '';
  return Object.keys(PARTS).find((k) => first >= PARTS[k][0] && first <= PARTS[k][1]) ?? null;
}

/** A root folder of the walk with the preload written into it. */
function walkRoot() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'helpwalk-')));
  const preload = path.join(root, 'preload.cjs');
  fs.writeFileSync(preload, PRELOAD);
  return { root, preload };
}

/** "hoprig <cmd> --help" for each command, in homes of their own, as the walk runs it: { cmd: result }. */
export async function bareHelps(cmds, signal) {
  const { root, preload } = walkRoot();
  try {
    const results = await some(cmds.map((c) => () => run(root, preload, [c, '--help'], signal)));
    return Object.fromEntries(cmds.map((c, i) => [c, results[i]]));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

// One test per command. The whole walk is about 900 children and five minutes of CPU time: as one test it needs two
// CPUs of its own to end within one test's time limit (tools/test.mjs, 180 s on Linux), and it ran out when two
// suites shared the computer (pinned to one CPU it ran out at 180 s). One command's cases are at most a few dozen
// children, well within the limit on a loaded computer, and every case is still checked.
/**
 * One part of the walk, for its file to make the tests of (the runner counts a test where test() is called, so the
 * calls stand in the part's own file): its commands, the top help first, one walk per command, the part's count, and
 * the clean-up for test.after.
 */
export function walkPart(part) {
  assert.ok(Object.hasOwn(PARTS, part), `no part named ${part}`);
  const commands = dispatched().filter((c) => partOf(c) === part);
  const { root, preload } = walkRoot();
  let top = null;
  const subsFound = {};
  return {
    commands,
    async top(signal) {
      top = (await run(root, preload, ['help'], signal)).out;
      assert.match(top, /^Hoprig — /, 'the top help');
      const all = dispatched();
      assert.ok(all.length > 40 && all.includes('service') && all.includes('hook'), all.join(' '));
      assert.ok(commands.length > 0, `part ${part} has commands`);
    },
    async command(c, signal) {
      assert.ok(top, 'the top help was read first');
      // The bare forms first: they are also where the subcommands are read from.
      const bare = WORDS.map((w) => [c, w]);
      const bareResults = await some(bare.map((args) => () => run(root, preload, args, signal)));
      const cases = bare.map((args, i) => ({ args, cmd: c, r: bareResults[i] }));
      const { subs, more } = casesOf(c, bareResults[WORDS.indexOf('--help')].out);
      subsFound[c] = subs;
      const moreResults = await some(more.map((m) => () => run(root, preload, m.args, signal)));
      more.forEach((m, i) => cases.push({ ...m, r: moreResults[i] }));

      // A subcommand's help is its own where the command's help has lines for it.
      const bad = cases.map((k) => [k.args.join(' '), verdict(k.r, { top, cmd: k.cmd, sub: k.sub })]).filter(([, v]) => v);
      assert.equal(bad.length, 0, `${bad.length} of ${cases.length} help requests did more than print help:\n${bad.map(([a, v]) => `  hoprig ${a}: ${v}`).join('\n')}`);
    },
    done() {
      assert.deepEqual(Object.keys(subsFound), commands, 'every command of the part was walked');
    },
    end() {
      fs.rmSync(root, { recursive: true, force: true });
    },
  };
}
