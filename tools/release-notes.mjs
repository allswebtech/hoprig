#!/usr/bin/env node
// The notes of a release, and the check that a tag may be one (.github/workflows/release.yml runs it first):
//
//   node tools/release-notes.mjs v0.3.2 [--out <file>]
//
// The tag is "v" and the version in package.json, the hoprig-skill package has the same version, and the changelog
// (site/content/changelog.md) has a section "## <version> (<date>)" with something in it, its heading dated (not the
// "(not released yet)" it carries until the release: RELEASING.md step 1), and the list of the Hoprig skill's bundles
// (src/skillhub/bundles.json) has this version's, so the next version knows a copy of it, and the light browser kit's
// pin (src/pcsetup/headless-shell.json) is not more than PIN_MAX_DAYS days old while Chrome for Testing's Stable is
// another version (shellpin.mjs pinAgeError; Stable is read from Google's list). The notes are that section
// without its heading, its site links made full addresses (a GitHub release page is not on the site).
// Notes longer than a release page holds are cut at a section, and the rest is named with where the whole list is.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SITE } from '../site/lib/sources.mjs';
import { PIN_FILE, pinAgeError } from '../src/pcsetup/shellpin.mjs';
import { readStable } from './headless-shell-pin.mjs';
import { currentBundle, readList } from './skill-bundles.mjs';

const ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const REPO = 'https://github.com/allswebtech/hoprig';
// A GitHub release page holds 125000 characters; the notes stay well under it.
export const NOTES_MAX = 100_000;

/**
 * Notes that fit a release page: the leading sections ("### ...") that fit whole, then one paragraph that names the
 * sections left out and where the whole list is (the changelog file at that tag). Notes that fit are returned as given.
 */
export function fitNotes(notes, tag, max = NOTES_MAX) {
  if (notes.length <= max) return notes;
  const parts = notes.split(/\n(?=### )/);
  const kept = [];
  let size = 0;
  for (const part of parts) {
    if (size + part.length + 1 > max) break;
    kept.push(part);
    size += part.length + 1;
  }
  const left = parts.slice(kept.length).map((part) => part.split('\n')[0].replace(/^### /, '').trim()).filter(Boolean);
  const where = `${REPO}/blob/${tag}/site/content/changelog.md`;
  const tail = `### The rest of this version\n\nThis version changed more than a release page holds. The whole list is in [the changelog](${where})${left.length ? `, with these sections that are not on this page: ${left.join('; ')}.` : '.'}`;
  return `${kept.length ? `${kept.join('\n')}\n\n` : ''}${tail}`;
}

/**
 * { notes } for a tag, or throws an Error with the plain reason. Pure: the test gives it every case. The pin's age is
 * checked when Stable's version is given (`pin`, `stable`, `today`); main always gives it.
 */
export function releaseNotes({ tag, version, skillVersion, changelog, bundleListed = true, pin, stable, today = new Date() }) {
  if (!/^v\d+\.\d+\.\d+$/.test(String(tag || ''))) throw new Error(`"${tag}" is not a release tag: a release tag is v<major>.<minor>.<patch>, such as v${version}`);
  if (tag !== `v${version}`) throw new Error(`the tag ${tag} is not the version in package.json (${version}): the tag is v${version}, or the version moves first`);
  if (skillVersion !== version) throw new Error(`packages/hoprig-skill has version ${skillVersion}, Hoprig ${version}: run node tools/build-skill.mjs`);
  if (!bundleListed) throw new Error(`the Hoprig skill's bundle of ${version} is not in src/skillhub/bundles.json, so the next version would call a copy of it edited: run node tools/skill-bundles.mjs (RELEASING.md step 2)`);
  if (stable !== undefined) {
    const old = pinAgeError(pin, stable, today);
    if (old) throw new Error(old);
  }
  const lines = changelog.replace(/\r\n?/g, '\n').split('\n');
  const at = lines.findIndex((l) => l.startsWith(`## ${version} `) || l === `## ${version}`);
  if (at === -1) throw new Error(`the changelog (site/content/changelog.md) has no section "## ${version} (<date>)"`);
  if (/\(not released yet\)/i.test(lines[at])) throw new Error(`the changelog's heading for ${version} still says "(not released yet)": write the release date in its place (RELEASING.md step 1)`);
  let end = lines.findIndex((l, i) => i > at && /^## /.test(l));
  if (end === -1) end = lines.length;
  const notes = lines.slice(at + 1, end).join('\n').trim()
    .replace(/\]\((\/[^)\s]*)\)/g, (_, href) => `](${SITE}${href})`);
  if (!notes) throw new Error(`the changelog's section for ${version} is empty`);
  return { notes: `${fitNotes(notes, tag)}\n` };
}

async function main(argv) {
  const tag = argv.find((a) => !a.startsWith('--'));
  const o = argv.indexOf('--out');
  const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
  let stable;
  try {
    stable = (await readStable()).version;
  } catch (e) {
    throw new Error(`Chrome for Testing's list cannot be read (${e.message}), so the age of the headless shell's pin is not known: run it again`);
  }
  const { notes } = releaseNotes({
    pin: JSON.parse(fs.readFileSync(PIN_FILE, 'utf8')),
    stable,
    tag,
    version: JSON.parse(read('package.json')).version,
    skillVersion: JSON.parse(read('packages/hoprig-skill/package.json')).version,
    changelog: read('site/content/changelog.md'),
    bundleListed: Boolean(readList()[currentBundle().digest]),
  });
  if (o > -1) fs.writeFileSync(argv[o + 1], notes);
  else process.stdout.write(notes);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch((e) => {
    console.error(`release: ${e.message}`);
    process.exitCode = 1;
  });
}
