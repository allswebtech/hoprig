// Hoprig's own files in the AI brain go to its git server by themselves: the Work list (and its run records and
// plans, when Work lives in the brain) and the skills Hoprig installs, removes or puts back in the brain's skills
// folder. A computer that is lost or formatted must cost nothing of them.
//
// Every write of such a file is noted (noteBrainWrite: its path inside the brain, in a small file of Hoprig's state
// folder, so a note made by a command is kept for the dashboard). The automation's tick calls keepBrainDue, which
// waits until no new write came for DEBOUNCE_MS and then, under the brain's lock (shared with a save of Work and the
// upkeep):
//   - commits the noted paths and only them (`git commit --only -- <paths>`: no other change of the owner's, staged or
//     not, goes in), with the brain's own git name and e-mail;
//   - fetches; when the server moved, `git pull --rebase` (never with an automatic stash: a working tree with other
//     changes refuses it, untouched); a rebase that stops on a conflict is aborted, which puts everything back;
//   - pushes the branch to its upstream with a plain push (never forced).
// Only Hoprig's own commits are ever rebased or pushed by it: its saves of these files and the map's own commits. A
// commit of the owner's that the git server lacks stops both (the owner's own push, or the workspace's "push" switch,
// takes it up); Hoprig's commit then waits here and the one line says so.
// A refusal (git busy in the brain, no branch, a conflict, a refused push, no git name) leaves every file as it is,
// keeps what is still to do, and is shown as one line in Health and `hoprig doctor` (problemOf) until a later round
// gets through; a failed round is tried again after RETRY_MS. A brain that is not a git repository, or has no remote,
// is left alone and nothing is said: there is nothing to keep it on.
import fs from 'node:fs';
import path from 'node:path';
import { gitRead } from '../gitread.mjs';
import { stateDir } from '../paths.mjs';
import { replaceFile } from '../replacefile.mjs';
import { capture, showCommand } from '../setup/system.mjs';
import { tryRepoLock } from '../work/lock.mjs';
import { gitIn } from './inside.mjs';
import { COMPUTERS } from './computer.mjs';
import { brainDir, isGitRepo, remoteOf } from './layout.mjs';
import { COMMIT_MESSAGE, MAP_FILE } from './map.mjs';

export const DEBOUNCE_MS = 30_000;
export const RETRY_MS = 10 * 60_000;
export const KEEP_MESSAGE = 'Keep the files Hoprig wrote';
const PATHS_MAX = 200;
const NET = { GIT_TERMINAL_PROMPT: '0' };

const stateFile = () => path.join(stateDir(), 'brain-keep.json');
const real = (p) => {
  try {
    return fs.realpathSync(p);
  } catch {
    return null;
  }
};

function readState() {
  try {
    const s = JSON.parse(fs.readFileSync(stateFile(), 'utf8'));
    if (s && typeof s === 'object') return { paths: Array.isArray(s.paths) ? s.paths.filter((p) => typeof p === 'string') : [], push: s.push === true, since: Number(s.since) || 0, brain: typeof s.brain === 'string' ? s.brain : '', problem: s.problem && typeof s.problem.why === 'string' ? s.problem : null };
  } catch {
    /* none yet, or unreadable: nothing waits */
  }
  return { paths: [], push: false, since: 0, brain: '', problem: null };
}

function writeState(s) {
  const f = stateFile();
  fs.mkdirSync(path.dirname(f), { recursive: true });
  const tmp = `${f}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(s)}\n`);
  replaceFile(tmp, f);
}

/** The path of `p` inside the brain (links followed, also for a file or folder that is gone), or null. */
export function relInBrain(p, brain = brainDir()) {
  const b = real(brain);
  if (!b) return null;
  const parent = real(path.dirname(p));
  if (!parent) return null;
  const full = path.join(parent, path.basename(p));
  const rel = path.relative(b, full);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return null;
  return rel.split(path.sep).join('/');
}

/**
 * A file or folder Hoprig has just written, removed or replaced. Noted only when it is inside the brain; never throws
 * (a write must not fail because its note could not be kept).
 */
export function noteBrainWrite(p, { brain = brainDir(), now = Date.now() } = {}) {
  try {
    const rel = relInBrain(p, brain);
    if (!rel || rel.split('/')[0] === '.git') return false;
    const s = readState();
    const b = real(brain);
    if (s.brain && s.brain !== b) s.paths = [];
    s.brain = b;
    if (!s.paths.includes(rel)) s.paths = [...s.paths, rel].slice(-PATHS_MAX);
    s.since = now;
    writeState(s);
    return true;
  } catch {
    return false;
  }
}

/** The one line for Health and the doctor while the last round could not keep Hoprig's files: { why, at } or null. */
export const problemOf = () => readState().problem;

const lastLine = (r) => String(r.stderr || r.stdout || '').trim().split('\n').filter(Boolean).pop() || 'git failed';

/**
 * The commits here that the git server lacks (@{u}..HEAD), when one of them is not Hoprig's own: → the words for the
 * line, or '' when all are Hoprig's (its saves of these files, the map's own commits of the map and the computers'
 * files). A merge commit, or a history that cannot be read, is not Hoprig's.
 */
export async function notOwnCommits(brain, run = capture) {
  const merges = await gitRead(brain, ['rev-list', '--merges', '@{u}..HEAD'], { run });
  if (!merges.ok) return `the brain's history could not be read (${lastLine(merges)})`;
  if (merges.stdout.trim()) return 'a merge commit';
  // -z: "\x01<subject>" then "\n" and its files, each ended by NUL, and one more NUL; a NUL alone when it has none.
  const r = await gitRead(brain, ['log', '-z', '--no-renames', '--name-only', '--format=format:%x01%s', '@{u}..HEAD'], { run });
  if (!r.ok) return `the brain's history could not be read (${lastLine(r)})`;
  const list = [];
  for (const part of r.stdout.split('\0')) {
    if (part.startsWith('\x01')) {
      const nl = part.indexOf('\n');
      list.push({ subject: nl < 0 ? part.slice(1) : part.slice(1, nl), files: nl < 0 ? [] : [part.slice(nl + 1)] });
    } else if (part && list.length) list[list.length - 1].files.push(part);
  }
  const mapFile = (f) => f === MAP_FILE || f.startsWith(`${COMPUTERS}/`);
  const theirs = list.filter((c) => !(c.subject === KEEP_MESSAGE || (c.subject === COMMIT_MESSAGE && c.files.length && c.files.every(mapFile))));
  return theirs.length ? `${theirs.length === 1 ? 'a commit' : `${theirs.length} commits`} of yours ("${theirs[0].subject.slice(0, 60)}")` : '';
}

/**
 * Run a round when something waits and the writes have settled (the automation's tick). → the round's answer, or
 * { waiting } / { nothing }.
 */
export async function keepBrainDue({ now = Date.now(), run = capture } = {}) {
  const s = readState();
  if (!s.paths.length && !s.push) return { nothing: true };
  if (now - s.since < DEBOUNCE_MS) return { waiting: true };
  if (s.problem && now - (Number(s.problem.at) || 0) < RETRY_MS) return { waiting: true };
  return keepBrain({ brain: s.brain || brainDir(), now, run });
}

/** One round (keepBrainDue decides when). → { done, committed?, pushed?, skipped?, busy?, why? } */
export async function keepBrain({ brain = brainDir(), now = Date.now(), run = capture } = {}) {
  const s = readState();
  // Done: what this round took is forgotten; a path noted by another process meanwhile stays for the next round.
  const drop = (extra) => {
    const cur = readState();
    const left = cur.paths.filter((p) => !s.paths.includes(p));
    writeState({ ...cur, paths: left, push: false, problem: null });
    return extra;
  };
  if (!isGitRepo(brain) || !remoteOf(brain)) return drop({ done: false, skipped: 'the brain is not a git repository with a git server' });
  const release = await tryRepoLock(brain, { who: 'upkeep' });
  if (!release) return { done: false, busy: true };
  const fail = (why, push = s.push) => {
    const cur = readState();
    writeState({ ...cur, push, problem: { why, at: now } });
    return { done: false, why };
  };
  try {
    const at = { root: brain, dir: path.dirname(brain) };
    const g = (args, opts = {}) => gitIn(at, brain, args, run, opts);
    const gd = await gitRead(brain, ['rev-parse', '--absolute-git-dir'], { run });
    if (!gd.ok) return fail(`git could not read the brain: ${lastLine(gd)}`);
    const busy = [['rebase-merge', 'a rebase'], ['rebase-apply', 'a rebase'], ['MERGE_HEAD', 'a merge'], ['CHERRY_PICK_HEAD', 'a cherry-pick'], ['REVERT_HEAD', 'a revert']].find(([f]) => fs.existsSync(path.join(gd.stdout.trim(), f)));
    if (busy) return fail(`${busy[1]} is under way in the brain: finish it (${showCommand(['git', '-C', brain, 'status'])}), then Hoprig saves its files`);
    const h = await gitRead(brain, ['symbolic-ref', '--quiet', 'HEAD'], { run });
    if (!h.ok) return fail(`the brain is on no branch: go back to its branch (${showCommand(['git', '-C', brain, 'switch', '-'])}), then Hoprig saves its files`);
    // 1. In step with the server first: fetched, and fast-forwarded when only behind (git does that over the owner's
    // changes as long as the incoming commits do not touch them; else it refuses and changes nothing). Nothing is
    // committed while the server cannot be reached, so a later round never meets a branch that moved on both sides.
    const f = await g(['fetch', '--quiet'], { env: { ...process.env, ...NET } });
    if (!f.ok) return fail(`the brain's git server could not be reached: ${lastLine(f)}`);
    const count = async () => {
      const up = await gitRead(brain, ['rev-list', '--left-right', '--count', 'HEAD...@{u}'], { run });
      return up.ok ? up.stdout.trim().split(/\s+/).map(Number) : null;
    };
    let ab = await count();
    if (!ab) return fail(`the brain's branch has no upstream: ${showCommand(['git', '-C', brain, 'push', '-u', 'origin', 'HEAD'])}`);
    const theirs = async (step) => {
      const n = await notOwnCommits(brain, run);
      return n ? fail(`the brain holds ${n} that its git server does not have, so Hoprig ${step} nothing by itself and its own files wait here: push yours (${showCommand(['git', '-C', brain, 'push'])}), then Hoprig's go up in its next round`, true) : null;
    };
    const both = (r) => fail(`the brain here and on its git server both changed and could not be put in line by itself (${lastLine(r)}): ${showCommand(['git', '-C', brain, 'pull', '--rebase'])}`);
    if (ab[1] && !ab[0]) {
      const m = await g(['merge', '--quiet', '--ff-only', '@{u}']);
      if (!m.ok) return both(m);
    } else if (ab[1]) {
      // Moved on both sides (a push refused after the fetch): a rebase, which git itself refuses over other changes in
      // the working tree; one that stops on a conflict is taken back, so the brain is as it was. Never over a commit of
      // the owner's: a rebase would rewrite it.
      const stop = await theirs('moves');
      if (stop) return stop;
      const p = await g(['-c', 'rebase.autoStash=false', 'rebase', '--quiet', '@{u}']);
      if (!p.ok) {
        if (fs.existsSync(path.join(gd.stdout.trim(), 'rebase-merge')) || fs.existsSync(path.join(gd.stdout.trim(), 'rebase-apply'))) await g(['rebase', '--abort']);
        return both(p);
      }
    }
    // 2. The noted paths, and only them.
    let committed = false;
    if (s.paths.length) {
      const st = await g(['status', '--porcelain', '-z', '--untracked-files=all', '--', ...s.paths]);
      if (!st.ok) return fail(`git could not look at the brain: ${lastLine(st)}`);
      const changed = s.paths.filter((p) => st.stdout.split('\0').some((l) => l.length > 3 && (l.slice(3) === p || l.slice(3).startsWith(`${p}/`))));
      if (changed.length) {
        const a = await g(['add', '-A', '--', ...changed]);
        if (!a.ok) return fail(`git could not add Hoprig's files: ${lastLine(a)}`);
        const c = await g(['commit', '--quiet', '--only', '-m', KEEP_MESSAGE, '--', ...changed]);
        if (!c.ok) return fail(`git could not commit Hoprig's files: ${lastLine(c)}`);
        committed = true;
      }
      const cur = readState();
      writeState({ ...cur, paths: cur.paths.filter((p) => !s.paths.includes(p)), push: true });
    }
    // 3. Up (a plain push, never forced).
    ab = await count();
    const ahead = ab ? ab[0] : 0;
    if (ahead) {
      const stop = await theirs('uploads');
      if (stop) return stop;
      const p = await g(['push', '--quiet'], { env: { ...process.env, ...NET } });
      if (!p.ok) return fail(`the brain's git server refused the push: ${lastLine(p)}`, true);
    }
    return drop({ done: true, committed, pushed: Boolean(ahead) });
  } finally {
    release();
  }
}
