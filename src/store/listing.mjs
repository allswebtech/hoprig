// A project's store listing as plain files, with fastlane's names, so a project that already uses fastlane keeps its
// files and one that starts here can move to fastlane or back:
//
//   store/store.json                     the app's ids: { android: { package }, ios: { appId, bundleId, groups } }
//   store/android/<locale>/              fastlane supply's layout (also read from fastlane/metadata/android/)
//     title.txt short_description.txt full_description.txt video.txt
//     changelogs/<versionCode>.txt changelogs/default.txt        the release notes of that language
//     images/icon.png featureGraphic.png tvBanner.png images/phoneScreenshots/*.png sevenInchScreenshots/ ...
//   store/ios/<locale>/                  fastlane deliver's layout (also read from fastlane/metadata/)
//     name.txt subtitle.txt privacy_url.txt description.txt keywords.txt release_notes.txt promotional_text.txt
//     support_url.txt marketing_url.txt
//
// Pure reads: nothing here writes, sends or starts anything. The limits are the stores' own (Play: support answer
// 9866151; Apple: the platform version information page), held before anything is sent.
import fs from 'node:fs';
import path from 'node:path';
import { IMAGE_TYPES, LANGUAGE_RE, PACKAGE_RE } from './play.mjs';

export const STORE_DIR = 'store';
export const PLAY_TEXT = Object.freeze({ title: ['title.txt', 30], shortDescription: ['short_description.txt', 80], fullDescription: ['full_description.txt', 4000], video: ['video.txt', 500] });
export const PLAY_NOTES_MAX = 500;
export const APPLE_INFO = Object.freeze({ name: ['name.txt', 30], subtitle: ['subtitle.txt', 30], privacyPolicyUrl: ['privacy_url.txt', 255] });
export const APPLE_VERSION = Object.freeze({ description: ['description.txt', 4000], keywords: ['keywords.txt', 100], whatsNew: ['release_notes.txt', 4000], promotionalText: ['promotional_text.txt', 170], supportUrl: ['support_url.txt', 255], marketingUrl: ['marketing_url.txt', 255] });
const IMAGE_FILE = /\.(png|jpe?g)$/i;
const SINGLE = new Set(['icon', 'featureGraphic', 'tvBanner']);
const APP_ID_RE = /^\d{6,12}$/;
const GROUP_RE = /^[^\0\r\n,]{1,100}$/;

const isDir = (p) => {
  try {
    return fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
};
const readText = (file) => {
  try {
    return fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n').trim();
  } catch {
    return null;
  }
};

/** The first of the folders that is there, or null. */
const firstDir = (root, list) => list.map((p) => path.join(root, ...p)).find(isDir) || null;
export const androidDir = (root) => firstDir(root, [[STORE_DIR, 'android'], ['fastlane', 'metadata', 'android'], ['android', 'fastlane', 'metadata', 'android']]);
export const iosDir = (root) => firstDir(root, [[STORE_DIR, 'ios'], ['fastlane', 'metadata'], ['ios', 'fastlane', 'metadata']]);
const locales = (dir) => (dir ? fs.readdirSync(dir).filter((n) => LANGUAGE_RE.test(n) && isDir(path.join(dir, n))).sort() : []);

/** The app's ids in store/store.json, checked: { android: { package } | null, ios: { appId, bundleId, groups } | null, problems }. */
export function readIds(root) {
  const file = path.join(root, STORE_DIR, 'store.json');
  const out = { android: null, ios: null, problems: [], file };
  const raw = readText(file);
  if (raw === null) return out;
  let j;
  try {
    j = JSON.parse(raw);
  } catch {
    out.problems.push('store/store.json is not JSON');
    return out;
  }
  const a = j && j.android;
  if (a) {
    if (typeof a.package === 'string' && PACKAGE_RE.test(a.package)) out.android = { package: a.package };
    else out.problems.push('store/store.json: android.package is not an Android package name');
  }
  const i = j && j.ios;
  if (i) {
    const groups = Array.isArray(i.groups) ? i.groups.filter((g) => typeof g === 'string' && GROUP_RE.test(g)) : [];
    if (typeof i.appId === 'string' && APP_ID_RE.test(i.appId)) out.ios = { appId: i.appId, bundleId: typeof i.bundleId === 'string' ? i.bundleId : null, groups };
    else out.problems.push('store/store.json: ios.appId is not the number App Store Connect shows as Apple ID');
  }
  return out;
}

function texts(root, dir, fields, problems, where) {
  const out = {};
  for (const [k, [file, max]] of Object.entries(fields)) {
    const t = listText(root, path.join(dir, file), problems);
    if (t === null || t === '') continue;
    if ([...t].length > max) problems.push(`${where}/${file} is ${[...t].length} characters, more than the ${max} the store takes`);
    out[k] = t;
  }
  return out;
}

/** The first part of `f` below `root` that is a link, or null: a picture or a text read through one could be any file. */
function linkOn(root, f) {
  let p = root;
  for (const part of path.relative(root, f).split(path.sep)) {
    p = path.join(p, part);
    try {
      if (fs.lstatSync(p).isSymbolicLink()) return p;
    } catch {
      return null;
    }
  }
  return null;
}

/** A listing text or notes file as readText reads it, or null when it (or a folder above it) is a link, named in `problems`. */
function listText(root, file, problems) {
  if (!fs.existsSync(file)) return null;
  const l = linkOn(root, file);
  if (!l) return readText(file);
  const said = `${path.relative(root, l).split(path.sep).join('/')} is a link: Hoprig sends no text through a link`;
  if (!problems.includes(said)) problems.push(said);
  return null;
}

/**
 * The Play listing: { dir, locales: { [locale]: { text: { title, ... }, notes (for `code`, else default), images: { icon:
 * [file], phoneScreenshots: [files] } } }, problems }.
 */
export function playListing(root, code = null) {
  const dir = androidDir(root);
  const problems = [];
  const all = {};
  for (const loc of locales(dir)) {
    const d = path.join(dir, loc);
    const where = `${path.relative(root, d).split(path.sep).join('/')}`;
    const text = texts(root, d, PLAY_TEXT, problems, where);
    const notes = (code !== null && listText(root, path.join(d, 'changelogs', `${code}.txt`), problems)) || listText(root, path.join(d, 'changelogs', 'default.txt'), problems) || null;
    if (notes && [...notes].length > PLAY_NOTES_MAX) problems.push(`${where}/changelogs: the notes are ${[...notes].length} characters, more than the ${PLAY_NOTES_MAX} Play takes`);
    const images = {};
    // A picture goes to Play as it is: one reached through a link (the file, or a folder above it) is refused by name.
    const linked = (f) => {
      const l = linkOn(root, f);
      if (!l) return false;
      const said = `${path.relative(root, l).split(path.sep).join('/')} is a link: Hoprig sends no picture through a link`;
      if (!problems.includes(said)) problems.push(said);
      return true;
    };
    for (const t of IMAGE_TYPES) {
      if (SINGLE.has(t)) {
        const f = ['png', 'jpg', 'jpeg'].map((x) => path.join(d, 'images', `${t}.${x}`)).find((f) => fs.existsSync(f));
        if (f && !linked(f)) images[t] = [f];
      } else if (isDir(path.join(d, 'images', t)) && !linked(path.join(d, 'images', t))) {
        const files = fs.readdirSync(path.join(d, 'images', t)).filter((n) => IMAGE_FILE.test(n)).sort().map((n) => path.join(d, 'images', t, n)).filter((f) => !linked(f));
        if (files.length > 8) problems.push(`${where}/images/${t} has ${files.length} pictures, more than the 8 Play takes`);
        if (files.length) images[t] = files.slice(0, 8);
      }
    }
    all[loc] = { text, notes, images };
  }
  return { dir, locales: all, problems };
}

/** The App Store listing: { dir, locales: { [locale]: { info: { name, ... }, version: { description, whatsNew, ... } } }, problems }. */
export function appleListing(root) {
  const dir = iosDir(root);
  const problems = [];
  const all = {};
  for (const loc of locales(dir)) {
    const d = path.join(dir, loc);
    const where = path.relative(root, d).split(path.sep).join('/');
    all[loc] = { info: texts(root, d, APPLE_INFO, problems, where), version: texts(root, d, APPLE_VERSION, problems, where) };
  }
  return { dir, locales: all, problems };
}

/**
 * The folder asc's `metadata push` and `release stage --metadata-dir` read (its own JSON layout: app-info/<locale>.json,
 * versions/<version>/<locale>.json), made in `out` from the listing. `first`: the app's first version, which has no What's
 * new. → `out`.
 */
export function ascMetadata(listing, version, out, { first = false } = {}) {
  fs.mkdirSync(path.join(out, 'app-info'), { recursive: true });
  fs.mkdirSync(path.join(out, 'versions', version), { recursive: true });
  for (const [loc, l] of Object.entries(listing.locales)) {
    if (Object.keys(l.info).length) fs.writeFileSync(path.join(out, 'app-info', `${loc}.json`), `${JSON.stringify(l.info, null, 2)}\n`);
    const v = { ...l.version };
    if (first) delete v.whatsNew;
    if (Object.keys(v).length) fs.writeFileSync(path.join(out, 'versions', version, `${loc}.json`), `${JSON.stringify(v, null, 2)}\n`);
  }
  return out;
}

/** The version of a Flutter project (pubspec.yaml "version: 1.2.3+45"): { name, code } or null. */
export function flutterVersion(root) {
  const t = readText(path.join(root, 'pubspec.yaml'));
  const m = t && /^version:\s*["']?(\d+\.\d+\.\d+)(?:\+(\d+))?["']?\s*$/m.exec(t);
  return m ? { name: m[1], code: m[2] ? Number(m[2]) : null } : null;
}

/** Where a Flutter build leaves its store files, when they are there: { aab, ipa }. */
export function builtFiles(root) {
  const aab = path.join(root, 'build', 'app', 'outputs', 'bundle', 'release', 'app-release.aab');
  const ipaDir = path.join(root, 'build', 'ios', 'ipa');
  const ipa = isDir(ipaDir) ? fs.readdirSync(ipaDir).filter((n) => n.endsWith('.ipa')).sort().map((n) => path.join(ipaDir, n))[0] || null : null;
  return { aab: fs.existsSync(aab) ? aab : null, ipa };
}
