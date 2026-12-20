// Where the work a run by itself prepared stands against its repository's remote main (publish.mjs), before Today
// offers Publish for it. Each repository of the run (its own folder's, and each code repository in its copy) is one
// of three:
//   published  its changes are on the remote main already: its commits are there, or the same content is (a squash
//              or a release made by hand brings the same lines in other commits). Nothing waits for the owner there.
//   held       its branch starts from commits that are not on the remote main (a local branch with work of its own
//              that was never pushed): publishing the branch would publish those too, so it is not offered, and the
//              reason says so.
//   ready      else: Publish is offered.
// Read with git's own read commands only (src/gitread.mjs), against what this computer last fetched; nothing is
// fetched, written or changed. A repository without a remote main, or a branch that is not there, is `ready` (as
// before: nothing to weigh it against).
//
// Published is proven, in this order, by (`how` in the answer):
//   branch   the branch's tip is on the remote main;
//   content  every change of the run is in the remote main's tip, or in a first-parent commit of the remote main made
//            since the run started (a squash release that a later release edited);
//   release  the run changed the version (package.json, or a VERSION file) to V, a first-parent commit of the remote
//            main since the run started has V, and at least RELEASE_SHARE of the lines the run added are in it (a
//            release reworked on the way); the lines that are not are named (`missing`).
// Files left not committed are never published by any of these.
import { gitRead } from '../gitread.mjs';
import { capture } from '../setup/system.mjs';

const FILES_MAX = 400; // more files than this in a run's change: its content is not weighed (it stays ready or held)
const SINCE_MAX = 20; // first-parent commits of the remote main since the run started that are weighed, newest first
const RELEASE_SHARE = 0.95; // of the run's added lines in the commit that has its version
const MISSING_MAX = 20; // missing lines named in the answer (the share counts them all)
const norm = (l) => l.trim().replace(/[,;]$/, '');
const plural = (n, one) => `${n} ${one}${n === 1 ? '' : 's'}`;

async function rev(top, spec, run) {
  const r = await gitRead(top, ['rev-parse', '--verify', '--quiet', spec], { run });
  return r.ok && /^[0-9a-f]{40,64}$/.test(r.stdout.trim()) ? r.stdout.trim() : null;
}
async function count(top, args, run) {
  const r = await gitRead(top, ['rev-list', '--count', ...args], { run });
  const n = r.ok ? Number(r.stdout.trim()) : NaN;
  return Number.isInteger(n) ? n : null;
}

/** The remote main of the repository at `top`: { ref: 'origin/main', sha } (origin's HEAD, else main, else master), or null. */
export async function remoteMain(top, run = capture) {
  const head = await gitRead(top, ['symbolic-ref', '--quiet', 'refs/remotes/origin/HEAD'], { run });
  const refs = [...(head.ok && head.stdout.trim().startsWith('refs/remotes/') ? [head.stdout.trim()] : []), 'refs/remotes/origin/main', 'refs/remotes/origin/master'];
  for (const ref of refs) {
    const sha = await rev(top, `${ref}^{commit}`, run);
    if (sha) return { ref: ref.slice('refs/remotes/'.length), sha };
  }
  return null;
}

/** The lines of a file at a commit (null: no such file, or not a text git shows as lines). */
async function linesAt(top, commit, file, run) {
  const r = await gitRead(top, ['cat-file', 'blob', `${commit}:${file}`], { run });
  return r.ok ? r.stdout.split('\n').map(norm).filter(Boolean) : null;
}
const counts = (lines) => lines.reduce((m, l) => m.set(l, (m.get(l) || 0) + 1), new Map());

// Prose (a changelog, a guide): a release often rewords a line of it. Such a line of at least PROSE_WORDS words counts
// as there when a line of the remote main's file shares at least PROSE_SAME of its words (of the longer of the two).
const PROSE = /\.(md|mdx|markdown|txt|rst|adoc)$/i;
const PROSE_WORDS = 8;
const PROSE_SAME = 0.9;
// A removed line this short (a brace, `});`) is in every file many times: it says nothing of whether a removal is there.
const REMOVED_MIN = 8;
const wordsOf = (l) => counts(l.toLowerCase().match(/[\p{L}\p{N}_.'`-]+/gu) || []);
const sizeOf = (m) => [...m.values()].reduce((a, b) => a + b, 0);
// A prose line not on the remote main as many times as on the tip: there when one of main's other lines rewords it.
const reworded = (f, l, onMain) => PROSE.test(f) && nearIn(l, onMain.filter((o) => o !== l));
function nearIn(line, lines) {
  const w = wordsOf(line);
  const n = sizeOf(w);
  if (n < PROSE_WORDS) return false;
  return lines.some((other) => {
    const o = wordsOf(other);
    let same = 0;
    for (const [k, c] of w) same += Math.min(c, o.get(k) || 0);
    return same / Math.max(n, sizeOf(o)) >= PROSE_SAME;
  });
}

/**
 * Whether every change from `base` to `tip` is on `main` already, by content: each file the same as the tip's, or
 * gone where the run removed it, or holding each line the run added as many times as the tip has it (a prose line
 * also reworded, nearIn) and no more of the lines it removed than the tip has (lines compared without the spaces at
 * either end and a trailing comma). A binary change counts only when the file is the same. → true | false
 */
export async function contentOn(top, base, tip, main, run = capture) {
  const names = await gitRead(top, ['diff', '--no-renames', '--name-only', '-z', base, tip], { run });
  if (!names.ok) return false;
  const files = names.stdout.split('\0').filter(Boolean);
  if (files.length > FILES_MAX) return false;
  for (const f of files) {
    const [atTip, atMain] = [await rev(top, `${tip}:${f}`, run), await rev(top, `${main}:${f}`, run)];
    if (atTip === atMain) continue; // the same file, or gone on both
    if (!atTip || !atMain) return false;
    // The remote main has the file as the run found it: the run's change is not there, whatever lines it shares.
    if (atMain === (await rev(top, `${base}:${f}`, run))) return false;
    const d = await gitRead(top, ['diff', '--no-renames', '--unified=0', '--no-color', base, tip, '--', f], { run });
    if (!d.ok || /^Binary files /m.test(d.stdout)) return false;
    const [onMain, onTip] = [await linesAt(top, main, f, run), await linesAt(top, tip, f, run)];
    if (!onMain || !onTip) return false;
    const has = counts(onMain);
    const tipHas = counts(onTip);
    let hunk = false; // the lines before the first @@ are the diff's own head (--- a/…, +++ b/…)
    for (const line of d.stdout.split('\n')) {
      if (line.startsWith('@@')) hunk = true;
      if (!hunk || (line[0] !== '+' && line[0] !== '-')) continue;
      const l = norm(line.slice(1));
      if (!l) continue;
      if (line[0] === '+' && (has.get(l) || 0) < (tipHas.get(l) || 0) && !reworded(f, l, onMain)) return false;
      if (line[0] === '-' && l.length >= REMOVED_MIN && (has.get(l) || 0) > (tipHas.get(l) || 0)) return false;
    }
  }
  return true;
}

/** The first-parent commits of the remote main `main` made since `since` (the run's start, ISO), its tip left out. */
async function sinceRun(top, main, since, run) {
  if (!since || !Number.isFinite(Date.parse(since))) return [];
  const r = await gitRead(top, ['rev-list', '--first-parent', `--max-count=${SINCE_MAX + 1}`, `--since=${new Date(Date.parse(since)).toISOString()}`, main], { run });
  return r.ok ? r.stdout.split('\n').map((x) => x.trim()).filter((x) => /^[0-9a-f]{40,64}$/.test(x) && x !== main).slice(0, SINCE_MAX) : [];
}

/** The version a commit names: package.json's `version`, else the VERSION file's first line. → { file, v } | null */
async function versionAt(top, commit, file, run) {
  const r = await gitRead(top, ['cat-file', 'blob', `${commit}:${file}`], { run });
  if (!r.ok) return null;
  if (file === 'VERSION') return r.stdout.split('\n')[0].trim() || null;
  try {
    const v = JSON.parse(r.stdout).version;
    return typeof v === 'string' && v ? v : null;
  } catch {
    return null;
  }
}

/**
 * The run's release on the remote main: the version it set (base → tip), the newest of `commits` that has it, and the
 * share of the run's added lines there. → { commit, version, share, missing } | null
 */
async function releaseOf(top, base, tip, commits, run) {
  for (const file of ['package.json', 'VERSION']) {
    const v = await versionAt(top, tip, file, run);
    if (!v || v === (await versionAt(top, base, file, run))) continue;
    for (const c of commits) {
      if ((await versionAt(top, c, file, run)) !== v) continue;
      const got = await addedOn(top, base, tip, c, run);
      if (!got || !got.added) return null;
      const share = Math.floor(((got.added - got.missing.length) / got.added) * 1000) / 1000;
      return share >= RELEASE_SHARE ? { commit: c.slice(0, 12), version: v, share, missing: got.missing.slice(0, MISSING_MAX) } : null;
    }
    return null;
  }
  return null;
}

/**
 * The lines the run added (base → tip) and those of them that are not in `main` ("file: line"): a line the tip has
 * more times than main counts as missing that many times. → { added, missing } | null
 */
async function addedOn(top, base, tip, main, run) {
  const names = await gitRead(top, ['diff', '--no-renames', '--name-only', '-z', base, tip], { run });
  if (!names.ok) return null;
  const files = names.stdout.split('\0').filter(Boolean);
  if (files.length > FILES_MAX) return null;
  let added = 0;
  const missing = [];
  for (const f of files) {
    const d = await gitRead(top, ['diff', '--no-renames', '--unified=0', '--no-color', base, tip, '--', f], { run });
    if (!d.ok) return null;
    const same = (await rev(top, `${tip}:${f}`, run)) === (await rev(top, `${main}:${f}`, run));
    if (/^Binary files /m.test(d.stdout)) {
      added += 1;
      if (!same) missing.push(`${f}: (a binary file)`);
      continue;
    }
    const onMain = same ? null : (await linesAt(top, main, f, run)) || [];
    const has = onMain ? counts(onMain) : null;
    const tipHas = onMain ? counts((await linesAt(top, tip, f, run)) || []) : null;
    let hunk = false;
    for (const line of d.stdout.split('\n')) {
      if (line.startsWith('@@')) hunk = true;
      if (!hunk || line[0] !== '+') continue;
      const l = norm(line.slice(1));
      if (!l) continue;
      added += 1;
      if (!has || (has.get(l) || 0) >= (tipHas.get(l) || 0) || reworded(f, l, onMain)) continue;
      missing.push(`${f}: ${l}`);
      has.set(l, (has.get(l) || 0) + 1); // one copy short is named once
    }
  }
  return { added, missing };
}

/**
 * One repository's part of a run: p { repo, top (its real top folder), branch, shorts (the run's own commits there,
 * newest first, as the run record lists them), changed (files left not committed), since (the run's start, ISO: the
 * remote main's commits from then are weighed too) }. → { state, remote?, why?, how?, commit?, version?, share?,
 * missing? }
 */
export async function partState(p, { run = capture } = {}) {
  if (!p || !p.top || !p.branch) return { state: 'ready' };
  const main = await remoteMain(p.top, run);
  if (!main) return { state: 'ready' };
  const tip = await rev(p.top, `refs/heads/${p.branch}^{commit}`, run);
  if (!tip) return { state: 'ready', remote: main.ref };
  const ahead = await count(p.top, [tip, `^${main.sha}`], run);
  if (ahead === 0 && !p.changed) return { state: 'published', remote: main.ref, how: 'branch' };
  // Where the run started: the parent of its oldest own commit (the list is newest first); without a commit, its tip.
  const own = [];
  for (const s of Array.isArray(p.shorts) ? p.shorts : []) {
    const full = typeof s === 'string' && /^[0-9a-f]{4,64}$/.test(s) ? await rev(p.top, `${s}^{commit}`, run) : null;
    if (full) own.push(full);
  }
  const base = own.length ? await rev(p.top, `${own.at(-1)}^`, run) : tip;
  if (own.length && !p.changed && base) {
    const at = { state: 'published', remote: main.ref };
    if (await contentOn(p.top, base, tip, main.sha, run)) return { ...at, how: 'content', commit: main.sha.slice(0, 12) };
    const later = await sinceRun(p.top, main.sha, p.since, run);
    for (const c of later) if (await contentOn(p.top, base, tip, c, run)) return { ...at, how: 'content', commit: c.slice(0, 12) };
    const rel = await releaseOf(p.top, base, tip, [main.sha, ...later], run);
    if (rel) return { ...at, how: 'release', ...rel };
  }
  const before = base ? await count(p.top, [base, `^${main.sha}`], run) : 0;
  if (before === null || before > 0) {
    const n = before === null ? 'commits' : plural(before, 'commit');
    return { state: 'held', remote: main.ref, why: `its branch starts from ${n} that ${before === 1 ? 'is' : 'are'} not on ${main.ref}, and publishing it would publish ${before === 1 ? 'that one' : 'them'} too` };
  }
  return { state: 'ready', remote: main.ref };
}

// The last answers, by what they were worked out from (a branch's tip, the remote main, the run's commits): a page
// that reads the progress again asks git only for those.
const memo = new Map();
const MEMO_MAX = 200;
/** partState, kept while the branch, the remote main and the run's commits stay as they are. */
export async function partStateKept(p, { run = capture } = {}) {
  if (!p || !p.top || !p.branch) return partState(p, { run });
  const main = await remoteMain(p.top, run);
  const tip = await rev(p.top, `refs/heads/${p.branch}^{commit}`, run);
  const key = [p.top, p.branch, tip, main && main.sha, p.changed ? 1 : 0, p.since || '', ...(p.shorts || [])].join('\0');
  if (memo.has(key)) return memo.get(key);
  const got = await partState(p, { run });
  if (memo.size >= MEMO_MAX) memo.delete(memo.keys().next().value);
  memo.set(key, got);
  return got;
}

/**
 * The parts of a run, each with its state: parts [{ repo, top, branch, shorts, commits, changed }]. → { parts: [{ repo,
 * branch, commits, changed, state, why? }], published (every part is), offer (at least one is ready), why (when none
 * is ready and not all are published: the first held part's reason, named with its repository) }
 */
export async function runState(parts, { run = capture, label = (r) => r } = {}) {
  const out = [];
  for (const p of parts) {
    const s = await partStateKept(p, { run }).catch(() => ({ state: 'ready' }));
    const proof = s.state === 'published' ? { remote: s.remote, how: s.how, ...(s.commit ? { commit: s.commit } : {}), ...(s.version ? { version: s.version, share: s.share, missing: s.missing } : {}) } : {};
    out.push({ repo: p.repo, branch: p.branch, commits: p.commits, changed: p.changed, state: s.state, ...(s.why ? { why: s.why } : {}), ...proof });
  }
  const published = out.length > 0 && out.every((x) => x.state === 'published');
  const offer = out.some((x) => x.state === 'ready');
  const held = out.find((x) => x.state === 'held');
  return { parts: out, published, offer, ...(!offer && held ? { why: `${label(held.repo)}: ${held.why}` } : {}) };
}
