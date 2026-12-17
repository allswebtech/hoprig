// Bring a chat's own branch into the project, on this computer, without GitHub ("Bring into project" in the session
// rail, beside Create PR). A chat started "On a branch of its own" works in <project>/.claude/worktrees/<name> on the
// branch worktree-<name> (worktree.mjs); its commits stay apart from the project until the owner takes them. This
// merges that branch into the branch the project folder is on, in the project folder, and only when that is safe:
// the chat committed everything, the project folder has no changed files and no file git does not track that the branch
// brings its own of (an ignored .env), and git merges without a clash. Anything
// else changes nothing and says what blocks in one plain sentence (and, where the chat can mend it, the message to
// send it). Nothing is ever pushed or fetched: no remote is touched. Undo (takeBack) puts the project back on the
// commit before, only while that merge is still the project's last commit.
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

// git never waits for a person here: no password question, no editor for the merge message.
const GIT_ENV = { GIT_TERMINAL_PROMPT: '0', GIT_EDITOR: 'true', GIT_MERGE_AUTOEDIT: 'no' };
const NAMES_SHOWN = 5;
const SHA = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/;

/** git in a folder → { ok, stdout, stderr }; never throws. */
export function gitIn(cwd, args) {
  return new Promise((resolve) => {
    execFile('git', ['-C', cwd, '-c', 'core.quotePath=false', ...args], { timeout: 60_000, windowsHide: true, maxBuffer: 4 << 20, env: { ...process.env, ...GIT_ENV } },
      (err, stdout, stderr) => resolve({ ok: !err, stdout: String(stdout || ''), stderr: String(stderr || '') }));
  });
}

// What the chat is asked to do when the block is its own to mend (one press in the rail sends it).
export const ASK_COMMIT = 'Commit all my changes on this branch with a short message. Do not push.';
export const askClash = (into) => `Merge ${into} into this branch, fix the conflicts, run the tests and commit. Do not push.`;

const lines = (s) => String(s || '').split('\n').map((l) => l.trimEnd()).filter(Boolean);
const named = (list) => list.slice(0, NAMES_SHOWN).join(', ') + (list.length > NAMES_SHOWN ? ` and ${list.length - NAMES_SHOWN} more` : '');
const firstLine = (r) => (lines(r.stderr)[0] || lines(r.stdout)[0] || '').replace(/^(fatal|error):\s*/, '').replace(/[\s:.]+$/, '').slice(0, 200);
const isThere = (p) => {
  try {
    fs.lstatSync(p); // a link itself, not where it leads
    return true;
  } catch {
    return false;
  }
};
const busy = new Set(); // project folders a bring or an undo works in now: one at a time

/** The chat's folder → { top (its worktree), main (the project folder), branch, into } or { why }. */
async function whereOf(dir, git) {
  const t = await git(dir, ['rev-parse', '--show-toplevel']);
  if (!t.ok) return { why: 'This chat\'s folder is not a git repository, so there is no branch to bring in.' };
  const top = t.stdout.trim();
  const list = await git(top, ['worktree', 'list', '--porcelain']);
  const first = String(list.stdout).split(/\n\s*\n/)[0] || '';
  const main = (/^worktree (.+)$/m.exec(first) || [])[1];
  if (!list.ok || !main || /^bare$/m.test(first)) return { why: 'git could not name the project folder of this branch.' };
  if (main === top) return { why: 'This chat works in the project folder itself, not on a branch of its own: its changes are in the project already.' };
  const [b, i] = await Promise.all([git(top, ['symbolic-ref', '-q', '--short', 'HEAD']), git(main, ['symbolic-ref', '-q', '--short', 'HEAD'])]);
  const branch = b.ok ? b.stdout.trim() : '';
  const into = i.ok ? i.stdout.trim() : '';
  if (!branch) return { why: 'This chat\'s folder is not on a branch now, so there is nothing to bring in.' };
  if (!into) return { why: 'The project folder is not on a branch now, so there is nothing to bring the work into.' };
  if (branch === into) return { why: 'This chat is on the same branch as the project folder: its work is there already.' };
  return { top, main, branch, into };
}

/**
 * What a bring would do now, asked before the owner confirms: { ok: true, project, branch, into, commits } or
 * { ok: false, error, ask? } with what blocks. o.git: how git is run (tests).
 */
export async function bringState(dir, o = {}) {
  const git = o.git || gitIn;
  const w = await whereOf(dir, git);
  if (w.why) return { ok: false, error: w.why };
  const [mine, count, theirs, merging] = await Promise.all([
    git(w.top, ['status', '--porcelain']), // the chat's branch: anything not committed, new files too
    git(w.main, ['rev-list', '--count', `${w.into}..${w.branch}`]),
    git(w.main, ['status', '--porcelain', '--untracked-files=no']), // the project folder: changed files git tracks
    git(w.main, ['rev-parse', '-q', '--verify', 'MERGE_HEAD']),
  ]);
  const base = { project: w.main, branch: w.branch, into: w.into };
  if (!mine.ok || !count.ok || !theirs.ok) return { ok: false, ...base, error: `git could not read the branch: ${firstLine(mine.ok ? (count.ok ? theirs : count) : mine) || 'no answer'}.` };
  if (lines(mine.stdout).length) {
    return { ok: false, ...base, error: 'This chat has changes it has not committed yet. Ask it to commit them, then bring its work in.', ask: ASK_COMMIT };
  }
  const commits = Number(count.stdout.trim()) || 0;
  if (!commits) return { ok: false, ...base, commits: 0, error: `Nothing to bring: ${w.into} has every commit of this branch already.` };
  if (merging.ok && merging.stdout.trim()) return { ok: false, ...base, commits, error: 'The project folder is in the middle of a merge. Finish or stop it there first.' };
  const changed = lines(theirs.stdout).map((l) => l.slice(3).replace(/^.* -> /, ''));
  if (changed.length) {
    return { ok: false, ...base, commits, error: `The project folder has changes not committed: ${named(changed)}. Commit them there or put them aside first, so nothing of yours is mixed in.` };
  }
  // A file the branch brings that the project folder has but git does not track (ignored, like .env): the merge would
  // put the branch's copy over it (git does not guard an ignored file), and Undo would then remove it. Its content was never in git.
  const added = await git(w.main, ['diff', '--name-only', '-z', '--no-renames', '--diff-filter=A', w.into, w.branch]);
  if (!added.ok) return { ok: false, ...base, commits, error: `git could not read the branch: ${firstLine(added) || 'no answer'}.` };
  const there = added.stdout.split('\0').filter((f) => f && isThere(path.join(w.main, f)));
  if (there.length > 1) return { ok: false, ...base, commits, error: `The project folder has ${there[0]} and ${there.length - 1} more, which git does not track, and this branch brings its own copies: move them aside first.` };
  if (there.length) return { ok: false, ...base, commits, error: `The project folder has ${there[0]}, which git does not track, and this branch brings its own ${there[0]}: move it aside first.` };
  return { ok: true, ...base, commits };
}

/**
 * Merge the chat's branch into the project folder's branch (a merge commit, as git merge --no-ff), only when
 * bringState says it is safe. A clash or any refusal of git: the merge is taken back (git merge --abort) and the
 * project is exactly as before. → { ok: true, project, branch, into, commits, before, after } (before: the project's
 * commit before, which Undo goes back to) | { ok: false, error, ask? }.
 */
export async function bring(dir, o = {}) {
  const git = o.git || gitIn;
  const s = await bringState(dir, { git });
  if (!s.ok) return s;
  if (busy.has(s.project)) return { ok: false, error: 'Bringing work into this project runs already: wait a moment.' };
  busy.add(s.project);
  try {
    const before = (await git(s.project, ['rev-parse', 'HEAD'])).stdout.trim();
    const m = await git(s.project, ['merge', '--no-ff', '--no-edit', s.branch]);
    if (m.ok) {
      const after = (await git(s.project, ['rev-parse', 'HEAD'])).stdout.trim();
      return { ok: true, project: s.project, branch: s.branch, into: s.into, commits: s.commits, before, after };
    }
    const clash = lines((await git(s.project, ['diff', '--name-only', '--diff-filter=U'])).stdout);
    const started = (await git(s.project, ['rev-parse', '-q', '--verify', 'MERGE_HEAD'])).stdout.trim();
    if (started || clash.length) await git(s.project, ['merge', '--abort']);
    const now = (await git(s.project, ['rev-parse', 'HEAD'])).stdout.trim();
    const kept = now === before ? 'Nothing was changed.' : 'Look at the project folder: git did not go back by itself.';
    if (clash.length) {
      return { ok: false, project: s.project, branch: s.branch, into: s.into, error: `This branch and ${s.into} both changed ${named(clash)}. ${kept} Ask the chat to bring ${s.into} into its branch and settle it, then try again.`, ask: askClash(s.into) };
    }
    return { ok: false, project: s.project, branch: s.branch, into: s.into, error: `git did not bring it in: ${firstLine(m) || 'no reason given'}. ${kept}` };
  } finally {
    busy.delete(s.project);
  }
}

/**
 * Undo a bring: the project folder back on o.before, only while its last commit is still that bring's merge (o.after,
 * whose first parent is o.before) and it has no changed files (git reset --keep, which never drops a change).
 * → { ok: true, into } | { ok: false, error }.
 */
export async function takeBack(dir, o = {}) {
  const git = o.git || gitIn;
  if (!SHA.test(String(o.before || '')) || !SHA.test(String(o.after || ''))) return { ok: false, error: 'Say which bring to take back.' };
  const w = await whereOf(dir, git);
  if (w.why) return { ok: false, error: w.why };
  if (busy.has(w.main)) return { ok: false, error: 'Bringing work into this project runs already: wait a moment.' };
  busy.add(w.main);
  try {
    const [head, parent, theirs] = await Promise.all([git(w.main, ['rev-parse', 'HEAD']), git(w.main, ['rev-parse', `${o.after}^1`]), git(w.main, ['status', '--porcelain', '--untracked-files=no'])]);
    if (head.stdout.trim() !== o.after || parent.stdout.trim() !== o.before) {
      return { ok: false, error: `${w.into} has changed since, so it was not taken back. Nothing was changed.` };
    }
    if (lines(theirs.stdout).length) return { ok: false, error: 'The project folder has changes not committed now, so it was not taken back. Nothing was changed.' };
    const r = await git(w.main, ['reset', '--keep', o.before]);
    if (!r.ok) return { ok: false, error: `git did not take it back: ${firstLine(r) || 'no reason given'}.` };
    return { ok: true, into: w.into };
  } finally {
    busy.delete(w.main);
  }
}
