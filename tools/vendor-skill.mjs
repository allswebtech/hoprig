#!/usr/bin/env node
// Takes a built-in skill of another repository (a catalog entry with `from`: the SixPanel skill) into this package at a
// tag, as build-skill.mjs makes Hoprig's own skill:
//
//   node tools/vendor-skill.mjs sixpanel --tag v1.5.9   fetch that tag (plain git, one commit, no hooks, no filters),
//                                                       copy its skill folder and the repository's LICENSE into the
//                                                       entry's bundled folder, write the new pin into the catalog
//   node tools/vendor-skill.mjs sixpanel --check        write nothing, no network: exit 1 and say what differs from the pin
//
// A new tag is a new review: read every changed file (git diff of the bundled folder) before it is committed.
// test/skillhub/builtin.test.mjs fails while the bundled folder is not exactly the pinned tag's.
// `--url <git address>` fetches from another copy of the repository; `--root <dir>` works on another tree (tests).
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gitBlobId, gitTreeId, pinProblems } from '../src/skillhub/builtin.mjs';
import { safeRel } from '../src/skillhub/scan.mjs';

const args = process.argv.slice(2);
const flag = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : null;
};
const id = args.find((a, i) => !a.startsWith('--') && !['--tag', '--url', '--root'].includes(args[i - 1]));
const ROOT = path.resolve(flag('--root') || fileURLToPath(new URL('..', import.meta.url)));
const CATALOG = path.join(ROOT, 'src', 'skillhub', 'catalog.json');
const fail = (why) => {
  console.error(`vendor-skill: ${why}`);
  process.exit(1);
};

const cat = JSON.parse(fs.readFileSync(CATALOG, 'utf8'));
const entry = cat.entries.find((e) => e.id === id);
if (!entry || !entry.from || !entry.bundled) fail(`"${id}" is no catalog entry with a "from" (one of: ${cat.entries.filter((e) => e.from).map((e) => e.id).join(', ')})`);
const dir = path.join(ROOT, entry.bundled);

if (args.includes('--check')) {
  const problems = pinProblems(entry, { dir });
  for (const p of problems) console.error(p);
  if (!problems.length) console.log(`${entry.bundled}: ${entry.from.repo} ${entry.from.tag}, as pinned`);
  process.exit(problems.length ? 1 : 0);
}

const tag = flag('--tag');
if (!/^v?\d+\.\d+\.\d+$/.test(tag || '')) fail('--tag <tag>, for example --tag v1.5.9');
const url = flag('--url') || `https://github.com/${entry.from.repo}.git`;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vendor-skill-'));
// No hooks, no LFS or other filters, no line endings changed: the bytes as the tag has them.
const git = (...a) => execFileSync('git', ['-c', `core.hooksPath=${path.join(tmp, 'no-hooks')}`, '-c', 'core.autocrlf=false', '-c', 'filter.lfs.smudge=', '-c', 'filter.lfs.process=', '-c', 'filter.lfs.required=false', ...a], { cwd: path.join(tmp, 'repo'), encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
try {
  fs.mkdirSync(path.join(tmp, 'repo'));
  git('init', '-q');
  git('fetch', '-q', '--depth', '1', '--no-tags', url, `refs/tags/${tag}`);
  const commit = git('rev-parse', 'FETCH_HEAD^{commit}');
  const rel = entry.from.path;
  if (!safeRel(rel)) throw new Error(`bad path ${rel}`);
  const tree = git('rev-parse', `${commit}:${rel}`);
  const license = git('rev-parse', `${commit}:LICENSE`);
  git('-c', 'advice.detachedHead=false', 'checkout', '-q', commit);
  const src = path.join(tmp, 'repo', rel);
  if (!fs.existsSync(path.join(src, 'SKILL.md'))) throw new Error(`${tag} has no ${rel}/SKILL.md`);
  if (fs.existsSync(path.join(src, 'LICENSE'))) throw new Error(`${rel} has a LICENSE of its own: decide which one ships`);
  // Checked before anything is written: a link or another kind of file stops here.
  if (gitTreeId(src) !== tree) throw new Error('the checkout is not what the tag holds');
  fs.rmSync(dir, { recursive: true, force: true });
  fs.cpSync(src, dir, { recursive: true });
  fs.copyFileSync(path.join(tmp, 'repo', 'LICENSE'), path.join(dir, 'LICENSE'));
  if (gitBlobId(path.join(dir, 'LICENSE')) !== license) throw new Error('the LICENSE is not what the tag holds');
  entry.from = { ...entry.from, tag, commit, tree, license };
  fs.writeFileSync(CATALOG, `${JSON.stringify(cat, null, 2)}\n`);
  console.log(`${entry.bundled}: ${entry.from.repo} ${tag} (${commit.slice(0, 7)}). Read the changes (git diff) before you commit them.`);
} catch (e) {
  console.error(`vendor-skill: ${String(e.stderr || e.message).trim()}`);
  process.exitCode = 1;
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
