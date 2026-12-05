// What can be previewed from a chat (docs/PREVIEW.md "What can be previewed"): the session's own folder and the
// repositories of its project under code/. Pure: it reads a few small files and runs nothing.
//
//   candidates(cwd, { has }) → { project, show, list: [{ id, dir, rel, name, kind, label, mobile }] }
//
// project: the project folder (a real path): the session's folder when it has code/, else the folder two above a
// session in <it>/code/<x>, else the session's folder. The folders read: the session's own, what project.json names
// under code/ (repos: [{ dir }]) and the direct subfolders of code/ (40 at most; one that leads out of the project
// through a link never: src/workspace/inside.mjs). A folder is listed only when it can be previewed: his kept recipe or
// command, a "preview" block, a detected start, or a mobile app this version opens through a link (a Flutter app; an
// Expo app with a web version). An Expo or React Native app is never taken for a web app by its start script.
// id: runner.mjs idOf of its real path (the `at` of the routes, never a path); rel: its folder from the project; label:
// what the page shows. show: something is listed, or Preview has something for these folders (a record in any state,
// a kept APK, or what `has(dir)` says: an app on the emulator, told by the caller).
import fs from 'node:fs';
import path from 'node:path';
import { idOf } from './runner.mjs';
import { detect } from './detect.mjs';
import { readPreview, PORT_WORD } from './manifest.mjs';
import { readProject } from './deviceprobe.mjs';
import { store } from './store.mjs';
import { apkDir } from './apk.mjs';
import { leaves } from '../workspace/inside.mjs';

export const REPOS_MAX = 40;
const FILE_MAX = 256 * 1024;
export const LABELS = Object.freeze({
  next: 'Next.js', vite: 'Vite', nuxt: 'Nuxt', astro: 'Astro', angular: 'Angular', gatsby: 'Gatsby', 'react-scripts': 'Create React App',
  laravel: 'Laravel', django: 'Django', script: 'Web app', custom: 'Your command', flutter: 'Flutter app', expo: 'Expo app', android: 'Android app',
});

const realOr = (p) => {
  try {
    return fs.realpathSync(p);
  } catch {
    return null;
  }
};
const isDir = (p) => {
  try {
    return fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
};
const readJson = (f) => {
  try {
    if (fs.statSync(f).size > FILE_MAX) return null;
    const j = JSON.parse(fs.readFileSync(f, 'utf8'));
    return j && typeof j === 'object' && !Array.isArray(j) ? j : null;
  } catch {
    return null;
  }
};

/** An Expo app whose web version can start (react-dom and react-native-web: recipe.mjs starts it with --web). */
export function expoWeb(dir) {
  const j = readJson(path.join(dir, 'package.json'));
  const deps = j ? { ...(j.devDependencies || {}), ...(j.dependencies || {}) } : {};
  return Object.hasOwn(deps, 'expo') && Object.hasOwn(deps, 'react-dom') && Object.hasOwn(deps, 'react-native-web');
}

/** What folder `dir` is as a preview: { kind, label, mobile } or null when it cannot be previewed. */
export function kindOf(dir) {
  const app = readProject(dir);
  const mobile = !!app;
  if (store.recipe(dir) || store.command(dir) || readPreview(dir).block) return { kind: 'custom', label: LABELS.custom, mobile };
  if (app) {
    if (app.kind === 'flutter') return { kind: 'flutter', label: LABELS.flutter, mobile };
    if (app.kind === 'expo' && expoWeb(dir)) return { kind: 'expo', label: LABELS.expo, mobile };
    return null; // a native app: the Device list, never a web start by its scripts
  }
  const d = detect(dir, PORT_WORD);
  return d && LABELS[d.kind] ? { kind: d.kind, label: LABELS[d.kind], mobile: false } : null;
}

/** The project of a session in `dir` (a real path). */
function projectOf(dir) {
  if (isDir(path.join(dir, 'code'))) return dir;
  const up = path.dirname(dir);
  if (path.basename(up) === 'code') return path.dirname(up);
  return dir;
}

/** The repositories of `project` under code/: project.json's first, then the subfolders by name; real paths. */
function reposOf(project) {
  const code = path.join(project, 'code');
  if (!isDir(code)) return [];
  const named = [];
  const pj = readJson(path.join(project, 'project.json'));
  if (pj && Array.isArray(pj.repos)) {
    for (const r of pj.repos) {
      if (!r || typeof r.dir !== 'string') continue;
      const rel = path.normalize(r.dir);
      if (path.isAbsolute(rel) || !rel.startsWith(`code${path.sep}`) || rel.split(path.sep).includes('..')) continue;
      named.push(path.join(project, rel));
    }
  }
  let subs = [];
  try {
    subs = fs.readdirSync(code).filter((n) => !n.startsWith('.')).sort().map((n) => path.join(code, n));
  } catch { /* unreadable: none */ }
  const out = [];
  for (const p of [...named, ...subs]) {
    if (out.length >= REPOS_MAX) break;
    if (!isDir(p) || leaves(project, p, {}, { below: true })) continue;
    const r = realOr(p);
    if (r && !out.includes(r)) out.push(r);
  }
  return out;
}

const keptApk = (dir) => fs.existsSync(path.join(apkDir(), idOf(dir), 'apk.json'));

export function candidates(cwd, { has = () => false } = {}) {
  const dir = realOr(cwd) || path.resolve(cwd);
  const project = projectOf(dir);
  const folders = [dir, ...reposOf(project).filter((r) => r !== dir)];
  const list = [];
  for (const f of folders) {
    const k = kindOf(f);
    if (!k) continue;
    list.push({ id: idOf(f), dir: f, rel: path.relative(project, f) || '.', name: path.basename(f), ...k });
  }
  let show = list.length > 0;
  if (!show) {
    const recorded = new Set(store.records().map((r) => r.dir));
    show = folders.some((f) => recorded.has(f) || keptApk(f) || has(f));
  }
  return { project, show, list };
}
