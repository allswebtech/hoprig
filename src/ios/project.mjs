// What kind of iPhone app a folder holds, read from its own files (nothing is started): a Flutter app with an ios/
// folder, or a plain Xcode project with its container (.xcworkspace before .xcodeproj) and its shared schemes. The
// Apple team id is read from the project file when it names one (DEVELOPMENT_TEAM), for the signed build.
//
//   iosProject(dir) → { kind: 'flutter' | 'xcode' | null, why?, name?, container?, schemes: [], team, web, look }
import fs from 'node:fs';
import path from 'node:path';

const FILE_MAX = 4 * 1024 * 1024; // a project.pbxproj of a large app
export const NAME_RE = /^[A-Za-z0-9][A-Za-z0-9 ._+-]{0,99}$/;
export const TEAM_RE = /^[A-Z0-9]{10}$/;

const read = (f, max = FILE_MAX) => {
  try {
    const st = fs.statSync(f);
    return st.isFile() && st.size <= max ? fs.readFileSync(f, 'utf8') : null;
  } catch {
    return null;
  }
};
const list = (d) => {
  try {
    return fs.readdirSync(d);
  } catch {
    return [];
  }
};
const isDir = (d) => {
  try {
    return fs.statSync(d).isDirectory();
  } catch {
    return false;
  }
};

/** The one team id the project file names, or null (none, or more than one). */
export function teamOf(pbxproj) {
  const ids = new Set([...String(pbxproj || '').matchAll(/DEVELOPMENT_TEAM = "?([A-Z0-9]{10})"?;/g)].map((m) => m[1]));
  return ids.size === 1 ? [...ids][0] : null;
}

/** The shared schemes of an .xcodeproj or .xcworkspace (xcshareddata/xcschemes): only those reach a fresh checkout. */
export function schemesOf(dir, container) {
  const names = list(path.join(dir, container, 'xcshareddata', 'xcschemes')).filter((n) => n.endsWith('.xcscheme')).map((n) => n.slice(0, -'.xcscheme'.length));
  return names.filter((n) => NAME_RE.test(n)).sort();
}

export function iosProject(dir) {
  const pubspec = read(path.join(dir, 'pubspec.yaml'), 512 * 1024);
  if (pubspec !== null && /^flutter:/m.test(pubspec)) {
    if (!isDir(path.join(dir, 'ios'))) return { kind: null, why: 'This Flutter app is not built for iPhone (it has no ios folder).', schemes: [], team: null };
    const team = teamOf(read(path.join(dir, 'ios', 'Runner.xcodeproj', 'project.pbxproj')));
    return { kind: 'flutter', name: path.basename(dir), container: 'ios/Runner.xcworkspace', schemes: ['Runner'], team, web: isDir(path.join(dir, 'web')) };
  }
  const here = list(dir);
  const ws = here.filter((n) => n.endsWith('.xcworkspace') && NAME_RE.test(n)).sort();
  const pj = here.filter((n) => n.endsWith('.xcodeproj') && NAME_RE.test(n)).sort();
  const container = ws[0] || pj[0] || null;
  if (!container) return { kind: null, why: 'Hoprig found no Flutter app and no Xcode project in this folder.', schemes: [], team: null };
  // A workspace's schemes may live in its projects: both are read.
  const schemes = [...new Set([...schemesOf(dir, container), ...pj.flatMap((p) => schemesOf(dir, p))])].sort();
  const team = pj.length ? teamOf(pj.map((p) => read(path.join(dir, p, 'project.pbxproj')) || '').join('\n')) : null;
  return { kind: 'xcode', name: container.replace(/\.(xcworkspace|xcodeproj)$/, ''), container, schemes, team, web: false };
}
