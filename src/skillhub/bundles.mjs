// The bundles of Hoprig's own skill that earlier Hoprigs shipped (bundles.json, made by tools/skill-bundles.mjs from
// the history of templates/skills/hoprig; a release adds its own). A copy equal to one of them is a copy Hoprig put
// there and nobody edited, whatever the record of the skills folder says: that record can be an older computer's
// (a skills folder shared between computers carries the copy another Hoprig refreshed, not its record).
import crypto from 'node:crypto';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseFrontMatter } from './frontmatter.mjs';

const FILE = fileURLToPath(new URL('./bundles.json', import.meta.url));

/** One digest of a bundle's files ({ rel: sha256 }): the same files give the same digest, in any order. */
export function bundleDigest(files) {
  const h = crypto.createHash('sha256');
  for (const rel of Object.keys(files || {}).sort()) h.update(`${rel}\n${files[rel]}\n`);
  return h.digest('hex');
}

/** The version a bundle says it is: its SKILL.md's metadata.version, else `fallback`. */
export function bundleVersion(skillMd, fallback) {
  const v = parseFrontMatter(String(skillMd || '')).data.metadata?.version;
  return typeof v === 'string' && /^\d+\.\d+\.\d+$/.test(v) ? v : fallback;
}

let list = null;
/** { digest: version } of the bundles of a catalog entry (only Hoprig's own skill has any). */
export function knownBundles(catalogId) {
  if (!list) {
    try {
      list = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    } catch {
      list = {};
    }
  }
  const l = catalogId === 'hoprig' ? list.hoprig : null;
  return l && typeof l === 'object' ? l : {};
}

/** The version of the shipped bundle a copy's files ({ rel: sha256 }) equal, or null. */
export const knownVersion = (catalogId, files) => knownBundles(catalogId)[bundleDigest(files)] || null;

/** Tests: a list of their own in place of bundles.json ({ hoprig: { digest: version } }); null reads the file again. */
export const useBundlesForTest = (l) => {
  list = l;
};
