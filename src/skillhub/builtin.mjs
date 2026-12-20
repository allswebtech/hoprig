// The built-in skills (catalog entries with `builtIn`): Hoprig's own skill and the SixPanel skill. Both ship inside the
// package. One for you (scope "user", Hoprig's) goes into the person's own skills folder by default, with no question
// and no network: on a fresh set-up, and once at an update of Hoprig on a computer that had it before. Each is given
// once: a record in Hoprig's state (`<state>/skillhub/built-in.json`) remembers it, so a built-in skill the person
// removed is never put back by itself (Undo, the Skills page or `hoprig skills add <id> --user` bring it). A folder of
// the person's own with that name and an installed copy the person edited are never touched.
//
// One for projects (scope "project", SixPanel's since 0.4.39) is shown only in a project its signal holds for (a
// sixpanel.json): suggested there, and added by the project's fit (fit.mjs). Every session lists each skill in the
// person's own folder, so the copy an earlier Hoprig put there is taken out once, only when it is the shipped folder
// byte for byte (no file changed, added or taken away); it can be brought back with Undo and then stays. A skills
// folder that lies in a git work tree keeps it: the set-up says once that the person may remove it (leftWords).
//
// A built-in skill from another repository (`from`: repo, path, tag, commit, the git tree of its skill folder and the
// git blob of the repository's LICENSE) is a copy of that tag, with the LICENSE beside it. pinProblems() checks the copy
// against the pin without a network; tools/vendor-skill.mjs takes a newer tag at release time.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { replaceFile } from '../replacefile.mjs';
import { bundledDir, loadCatalog } from './catalog.mjs';
import { hashFolder, hubDir, readManifest, removeSkill, scopeOf, skillPath } from './store.mjs';

/** The catalog's built-in skills, in catalog order. */
export const builtInEntries = () => loadCatalog().entries.filter((e) => e.builtIn);

const gitObject = (type, buf) => crypto.createHash('sha1').update(`${type} ${buf.length}\0`).update(buf).digest('hex');

/** The git blob id of a file, as `git hash-object` gives it. */
export const gitBlobId = (file) => gitObject('blob', fs.readFileSync(file));

/**
 * The git tree id of a folder, as git gives it for the same files (`git rev-parse <commit>:<folder>`), without git.
 * `skip`: names left out at the top (the LICENSE that comes from the repository's top). A link or another kind of file
 * is not part of a skill: it throws.
 */
export function gitTreeId(dir, skip = []) {
  const items = [];
  for (const d of fs.readdirSync(dir, { withFileTypes: true })) {
    if (skip.includes(d.name)) continue;
    const p = path.join(dir, d.name);
    if (d.isDirectory()) items.push({ key: `${d.name}/`, head: `40000 ${d.name}`, id: gitTreeId(p) });
    else if (d.isFile()) items.push({ key: d.name, head: `${process.platform !== 'win32' && fs.statSync(p).mode & 0o111 ? '100755' : '100644'} ${d.name}`, id: gitBlobId(p) });
    else throw new Error(`${p}: neither a file nor a folder`);
  }
  // Git orders a tree's entries by their bytes, a folder's name read with a "/" after it.
  items.sort((a, b) => Buffer.compare(Buffer.from(a.key), Buffer.from(b.key)));
  return gitObject('tree', Buffer.concat(items.flatMap((i) => [Buffer.from(`${i.head}\0`), Buffer.from(i.id, 'hex')])));
}

/** What differs between a bundled copy and its pin (`from`), as sentences; [] when it is that tag's folder exactly. */
export function pinProblems(entry, { dir = bundledDir(entry) } = {}) {
  const f = entry.from;
  if (!f) return [];
  const at = `${f.repo} ${f.tag}`;
  const out = [];
  try {
    if (gitTreeId(dir, ['LICENSE']) !== f.tree) out.push(`${entry.bundled}: differs from ${at} (${f.path}, tree ${f.tree.slice(0, 7)})`);
  } catch (e) {
    out.push(`${entry.bundled}: ${e.message}`);
  }
  const lic = path.join(dir, 'LICENSE');
  if (!fs.existsSync(lic)) out.push(`${entry.bundled}: the LICENSE of ${at} is missing`);
  else if (gitBlobId(lic) !== f.license) out.push(`${entry.bundled}/LICENSE: differs from the LICENSE of ${at}`);
  return out;
}

const recordFile = () => path.join(hubDir(), 'built-in.json');

function readRecord() {
  try {
    const j = JSON.parse(fs.readFileSync(recordFile(), 'utf8'));
    const part = (k) => (j && typeof j[k] === 'object' && j[k] && !Array.isArray(j[k]) ? j[k] : {});
    return { given: part('given'), moved: part('moved') };
  } catch {
    return { given: {}, moved: {} };
  }
}

/** { id: { at, how } } of the built-in skills given here once ('added', 'there', 'removed'). */
export const givenBuiltIns = () => readRecord().given;

/** `part` 'given' (a built-in skill for you) or 'moved' (a project one's old copy looked at once): { id: { at, how } }. */
function mark(part, id, how) {
  const rec = readRecord();
  rec[part] = { ...rec[part], [id]: { at: new Date().toISOString(), how } };
  fs.mkdirSync(hubDir(), { recursive: true });
  const tmp = `${recordFile()}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify({ version: 1, ...rec }, null, 2)}\n`);
  replaceFile(tmp, recordFile());
}
const markGiven = (id, how) => mark('given', id, how);

/** Where a built-in skill for projects is shown, in words ("a sixpanel.json"). */
export const shownWhere = (e) => (e.signals.includes('file:sixpanel') ? 'a sixpanel.json' : 'what it fits');

const sameFiles = (a, b) => {
  const ka = Object.keys(a).sort();
  return ka.length === Object.keys(b).length && ka.every((k) => a[k] === b[k]);
};

/** The set-up's one line for an old copy left in a skills folder kept in git (giveBuiltIns `left`). */
export const leftWords = (e) => `Skills: ${e.id} is now only in the projects that have ${shownWhere(e)}. Its old copy in your skills folder stays as it is, because that folder is in a git repository: remove it there yourself when you like.`;

/**
 * The copy of a built-in skill for projects in the person's own skills folder, taken out (kept for Undo) when it is the
 * shipped folder byte for byte, unless `inGit` (left as it is); looked at once per skill. → 'moved', 'git', 'kept' or
 * null (not there).
 */
function moveOldCopy(scope, e, have, inGit) {
  if (!have.has(e.skill)) return null;
  const dir = skillPath(scope, e.skill);
  let same = false;
  try {
    same = !fs.lstatSync(dir).isSymbolicLink() && sameFiles(hashFolder(dir), hashFolder(bundledDir(e)));
  } catch {
    same = false;
  }
  if (!same) return 'kept';
  if (inGit) return 'git';
  removeSkill(scope, e.skill);
  return 'moved';
}

/**
 * Put every built-in skill for you that was never given here into the person's skills folder: offline, no question;
 * and take out the untouched old copy of each built-in skill for projects (moveOldCopy), once.
 * `update`: the end of an update of Hoprig; a skills folder that lies in a git work tree (an AI brain kept in step
 * through git) is left alone then, so no computer gets an uncommitted change by itself: the set-up does it there. An
 * old copy in such a folder is never taken out, at the set-up neither: it is named once in `left`.
 * `dryRun`: says what it would add, writes nothing.
 * → { added: [id], removed: [id], moved: [id], left: [id], failed: [{ id, why }], waiting: [id] }
 */
export async function giveBuiltIns({ update = false, dryRun = false } = {}) {
  const hub = await import('./hub.mjs');
  const out = { added: [], removed: [], moved: [], left: [], failed: [], waiting: [] };
  const rec = readRecord();
  const given = rec.given;
  const todo = builtInEntries().filter((e) => e.scope === 'user' && !given[e.id]);
  const projects = builtInEntries().filter((e) => e.scope === 'project' && !rec.moved[e.id]);
  if (!todo.length && !projects.length) return out;
  const scope = scopeOf({});
  const user = hub.installed({});
  const have = new Set(user.skills.map((s) => s.name));
  let inGit = null;
  for (const e of projects) {
    if (!have.has(e.skill)) {
      if (!dryRun) mark('moved', e.id, 'none');
      continue;
    }
    inGit ??= hub.inGitWorkTree(scope.dir);
    if (update && inGit) {
      out.waiting.push(e.id);
      continue;
    }
    if (dryRun) continue;
    try {
      const how = moveOldCopy(scope, e, have, inGit);
      mark('moved', e.id, how);
      if (how === 'moved') out.moved.push(e.id);
      if (how === 'git') out.left.push(e.id);
    } catch (err) {
      out.failed.push({ id: e.id, why: String(err?.message || err).split('\n')[0] });
    }
  }
  if (!todo.length) return out;
  // Removed here: a copy kept for Undo, or a record of Hoprig's without its folder (taken away by hand).
  const recs = readManifest(scope.dir).skills;
  const removed = new Set([...user.removed.map((r) => r.name), ...Object.keys(recs).filter((n) => !have.has(n))]);
  for (const e of todo) {
    if (have.has(e.skill)) {
      if (!dryRun) markGiven(e.id, 'there');
      continue;
    }
    if (removed.has(e.skill)) {
      if (!dryRun) markGiven(e.id, 'removed');
      out.removed.push(e.id);
      continue;
    }
    if (update && (inGit ??= hub.inGitWorkTree(scope.dir))) {
      out.waiting.push(e.id);
      continue;
    }
    if (dryRun) {
      out.added.push(e.id);
      continue;
    }
    try {
      const review = await hub.prepare(e.id, {});
      if (review.counts.block || !review.pinned) {
        hub.cancel(review.id);
        out.failed.push({ id: e.id, why: review.counts.block ? 'the review found a blocking problem' : 'not pinned' });
        continue;
      }
      hub.approve(review.id);
      markGiven(e.id, 'added');
      out.added.push(e.id);
    } catch (err) {
      out.failed.push({ id: e.id, why: String(err?.message || err).split('\n')[0] });
    }
  }
  return out;
}
