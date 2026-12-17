// The built-in skills (catalog entries with `builtIn`): Hoprig's own skill and the SixPanel skill. Both ship inside the
// package and go into the person's own skills folder by default, with no question and no network: on a fresh set-up,
// and once at an update of Hoprig on a computer that had it before. Each is given once: a record in Hoprig's state
// (`<state>/skillhub/built-in.json`) remembers it, so a built-in skill the person removed is never put back by itself
// (Undo, the Skills page or `hoprig skills add <id> --user` bring it). A folder of the person's own with that name and
// an installed copy the person edited are never touched.
//
// A built-in skill from another repository (`from`: repo, path, tag, commit, the git tree of its skill folder and the
// git blob of the repository's LICENSE) is a copy of that tag, with the LICENSE beside it. pinProblems() checks the copy
// against the pin without a network; tools/vendor-skill.mjs takes a newer tag at release time.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { replaceFile } from '../replacefile.mjs';
import { bundledDir, loadCatalog } from './catalog.mjs';
import { hubDir, readManifest, scopeOf } from './store.mjs';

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

/** { id: { at, how } } of the built-in skills given here once ('added', 'there', 'removed'). */
export function givenBuiltIns() {
  try {
    const j = JSON.parse(fs.readFileSync(recordFile(), 'utf8'));
    return j && typeof j.given === 'object' && j.given ? j.given : {};
  } catch {
    return {};
  }
}

function markGiven(id, how) {
  const given = { ...givenBuiltIns(), [id]: { at: new Date().toISOString(), how } };
  fs.mkdirSync(hubDir(), { recursive: true });
  const tmp = `${recordFile()}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify({ version: 1, given }, null, 2)}\n`);
  replaceFile(tmp, recordFile());
}

/**
 * Put every built-in skill that was never given here into the person's skills folder: offline, no question.
 * `update`: the end of an update of Hoprig; a skills folder that lies in a git work tree (an AI brain kept in step
 * through git) is left alone then, so no computer gets an uncommitted folder by itself: the set-up adds them there.
 * `dryRun`: says what it would add, writes nothing. → { added: [id], removed: [id], failed: [{ id, why }], waiting: [id] }
 */
export async function giveBuiltIns({ update = false, dryRun = false } = {}) {
  const hub = await import('./hub.mjs');
  const out = { added: [], removed: [], failed: [], waiting: [] };
  const given = givenBuiltIns();
  const todo = builtInEntries().filter((e) => !given[e.id]);
  if (!todo.length) return out;
  const scope = scopeOf({});
  const user = hub.installed({});
  const have = new Set(user.skills.map((s) => s.name));
  // Removed here: a copy kept for Undo, or a record of Hoprig's without its folder (taken away by hand).
  const recs = readManifest(scope.dir).skills;
  const removed = new Set([...user.removed.map((r) => r.name), ...Object.keys(recs).filter((n) => !have.has(n))]);
  let inGit = null;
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
