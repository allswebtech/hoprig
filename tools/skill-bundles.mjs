#!/usr/bin/env node
// The list of every bundle of Hoprig's own skill that a Hoprig shipped (src/skillhub/bundles.json): one digest of the
// bundle's files (src/skillhub/bundles.mjs bundleDigest) and the version it says it is. A copy of the skill equal to one
// of them is not edited by its owner, so the doctor brings it to this version by itself.
//
//   node tools/skill-bundles.mjs          add this tree's bundle (templates/skills/hoprig) and every bundle in this
//                                         checkout's git history (all its branches and tags) to the list
//   node tools/skill-bundles.mjs --check  exit 1 when this tree's bundle is not in the list
//
// A release adds its own bundle (RELEASING.md step 2); tools/release-notes.mjs refuses a tag whose bundle is missing,
// so the next version knows this one. Entries are only ever added: a list without an older bundle would call a copy
// of it edited.
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { bundleDigest, bundleVersion } from '../src/skillhub/bundles.mjs';
import { compareVersions } from '../src/setup/system.mjs';

const ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
export const SKILL = 'templates/skills/hoprig';
export const LIST = 'src/skillhub/bundles.json';
const ABOUT = 'Every bundle of Hoprig\'s own skill (templates/skills/hoprig) that a Hoprig shipped: digest of its files → the version it says it is. Made by tools/skill-bundles.mjs; a release adds its own.';
const sha = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

/** { rel: sha256 } of the bundle in a folder (regular files; as hashFolder in store.mjs reads a copy). */
function filesOf(dir) {
  const out = {};
  for (const e of fs.readdirSync(dir, { recursive: true, withFileTypes: true })) {
    if (!e.isFile()) continue;
    const full = path.join(e.parentPath ?? e.path, e.name);
    out[path.relative(dir, full).split(path.sep).join('/')] = sha(fs.readFileSync(full));
  }
  return out;
}

/** This tree's bundle: { digest, version }. */
export function currentBundle(root = ROOT) {
  const dir = path.join(root, SKILL);
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version;
  return { digest: bundleDigest(filesOf(dir)), version: bundleVersion(fs.readFileSync(path.join(dir, 'SKILL.md'), 'utf8'), pkg) };
}

export function readList(root = ROOT) {
  try {
    const j = JSON.parse(fs.readFileSync(path.join(root, LIST), 'utf8'));
    return j && typeof j.hoprig === 'object' && j.hoprig ? j.hoprig : {};
  } catch {
    return {};
  }
}

/** The list as written: by version, then digest, one entry per line. */
export function listText(list) {
  const rows = Object.entries(list).sort(([da, va], [db, vb]) => compareVersions(va, vb) || da.localeCompare(db));
  return `{\n  "about": ${JSON.stringify(ABOUT)},\n  "hoprig": {\n${rows.map(([d, v]) => `    ${JSON.stringify(d)}: ${JSON.stringify(v)}`).join(',\n')}\n  }\n}\n`;
}

/** Every bundle in the git history of `root` (all its branches and tags): [{ digest, version }]; [] without git. */
export function historyBundles(root = ROOT) {
  const git = (...a) => execFileSync('git', ['-C', root, ...a], { maxBuffer: 64 << 20, stdio: ['ignore', 'pipe', 'ignore'] });
  try {
    git('rev-parse', '--git-dir');
  } catch {
    return [];
  }
  const out = [];
  // --full-history: without it, a merge that kept one side's skill hides every commit of the other side.
  const commits = git('rev-list', '--all', '--full-history', '--', SKILL).toString().split('\n').filter(Boolean);
  for (const c of commits) {
    const files = {};
    let skillMd = '';
    for (const line of git('ls-tree', '-r', '-z', c, '--', `${SKILL}/`).toString().split('\0').filter(Boolean)) {
      const [meta, p] = line.split('\t');
      const [mode, type, blob] = meta.split(' ');
      if (type !== 'blob' || mode === '120000') continue;
      const buf = git('cat-file', 'blob', blob);
      const rel = p.slice(SKILL.length + 1);
      files[rel] = sha(buf);
      if (rel === 'SKILL.md') skillMd = buf.toString('utf8');
    }
    if (!files['SKILL.md']) continue;
    let pkg = '0.0.0';
    try {
      pkg = JSON.parse(git('show', `${c}:package.json`).toString()).version;
    } catch {
      /* no package.json there: the SKILL.md's own version decides */
    }
    out.push({ digest: bundleDigest(files), version: bundleVersion(skillMd, pkg) });
  }
  return out;
}

/** Add bundles to a list; a digest listed already keeps the lower of its two versions. Returns how many were new. */
export function addTo(list, bundles) {
  let added = 0;
  for (const { digest, version } of bundles) {
    if (!list[digest]) added++;
    if (!list[digest] || compareVersions(version, list[digest]) < 0) list[digest] = version;
  }
  return added;
}

function main(argv) {
  const cur = currentBundle();
  const list = readList();
  if (argv.includes('--check')) {
    if (list[cur.digest]) {
      console.log(`The skill's bundle of ${cur.version} is in ${LIST}.`);
      return 0;
    }
    console.error(`The skill's bundle of ${cur.version} is not in ${LIST}: node tools/skill-bundles.mjs`);
    return 1;
  }
  const added = addTo(list, [...historyBundles(ROOT), cur]);
  fs.writeFileSync(path.join(ROOT, LIST), listText(list));
  console.log(added ? `Added ${added} bundle${added > 1 ? 's' : ''} to ${LIST} (${Object.keys(list).length} now).` : `${LIST} had every bundle already.`);
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (e) {
    console.error(`skill-bundles: ${e.message}`);
    process.exitCode = 1;
  }
}
