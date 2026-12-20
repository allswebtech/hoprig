#!/usr/bin/env node
// Has the upstream of a catalog skill moved since the commit that was read? For every GitHub entry of
// src/skillhub/catalog.json: the git tree of its skill folder at the pinned commit against the same folder at the head
// of the repository's default branch (a repository that moved without touching the skill is "same"). It names the
// Hoprig skills that use the entry as a companion, so their companion steps are read again when it moved.
//
//   node tools/catalog-upstream.mjs            one line per entry; exit 0
//   node tools/catalog-upstream.mjs --check    the same, exit 1 when an entry moved or could not be read
//   node tools/catalog-upstream.mjs --json     the lines as JSON
//
// Release step (RELEASING.md step 2): for each "moved" entry, read the diff behind its compare link and Hoprig's scan of
// the new commit, then move the pin (and the tests that name it); a commit not read keeps the old pin. Needs git and
// the network; it only reads trees (blob-less shallow fetches into a temporary folder), never a file of the skill.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { companionOf, loadCatalog } from '../src/skillhub/catalog.mjs';
import { git, latestCommit } from '../src/skillhub/source.mjs';

/** The tree of `rel` at two commits of one repository: { pinned, head } tree ids. */
async function trees(repo, rel, pinned, head) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hoprig-upstream-'));
  try {
    const url = `https://github.com/${repo}.git`;
    await git(['init', '-q', dir]);
    await git(['remote', 'add', 'origin', url], { cwd: dir });
    for (const c of new Set([pinned, head])) await git(['fetch', '-q', '--depth', '1', '--filter=blob:none', '--no-tags', '--no-recurse-submodules', 'origin', c], { cwd: dir, url });
    const tree = async (c) => (await git(['rev-parse', rel ? `${c}:${rel}` : `${c}^{tree}`], { cwd: dir })).trim();
    return { pinned: await tree(pinned), head: await tree(head).catch(() => null) };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * One row per GitHub entry: { id, repo, path, pinned, head, state: 'same' | 'moved' | 'gone' | 'error', companionOf,
 * compare, error }. `read` is the reader (tests give their own): { latest(repo), trees(repo, path, pinned, head) }.
 */
export async function upstreamRows({ entries = loadCatalog().entries, read = { latest: (r) => latestCommit(`https://github.com/${r}.git`), trees } } = {}) {
  const rows = [];
  for (const e of entries.filter((x) => x.repo)) {
    const row = { id: e.id, repo: e.repo, path: e.path, pinned: e.commit, head: null, state: 'error', companionOf: companionOf(e.id), compare: null, error: null };
    try {
      row.head = await read.latest(e.repo);
      if (row.head === e.commit) row.state = 'same';
      else {
        const t = await read.trees(e.repo, e.path, e.commit, row.head);
        row.state = t.head === null ? 'gone' : t.head === t.pinned ? 'same' : 'moved';
        if (row.state !== 'same') row.compare = `https://github.com/${e.repo}/compare/${e.commit.slice(0, 12)}...${row.head.slice(0, 12)}`;
      }
    } catch (err) {
      row.error = String(err.message || err).slice(0, 200);
    }
    rows.push(row);
  }
  return rows;
}

/** A row as one line of text. */
export function rowLine(r) {
  const uses = r.companionOf.length ? ` (companion of ${r.companionOf.join(', ')})` : '';
  if (r.state === 'same') return `${r.id.padEnd(28)} same   ${r.pinned.slice(0, 8)}${uses}`;
  if (r.state === 'error') return `${r.id.padEnd(28)} ERROR  ${r.error}`;
  const what = r.state === 'gone' ? 'gone   the skill folder is not at the head' : `moved  ${r.pinned.slice(0, 8)} -> ${r.head.slice(0, 8)}`;
  return `${r.id.padEnd(28)} ${what}${uses}  ${r.compare}`;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const rows = await upstreamRows();
  if (args.includes('--json')) console.log(JSON.stringify(rows, null, 2));
  else for (const r of rows) console.log(rowLine(r));
  const open = rows.filter((r) => r.state !== 'same');
  if (!args.includes('--json')) console.log(open.length ? `${open.length} of ${rows.length} to read before the release` : `all ${rows.length} at their pins`);
  if (args.includes('--check') && open.length) process.exit(1);
}
