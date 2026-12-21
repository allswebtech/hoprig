// The iPhone look (Preview's device "iPhone look"): the Flutter app's web version, started with a small entry file of
// Hoprig's that sets Flutter's target platform to iOS before the app's own main() runs. Flutter has no flag for the
// target platform, so the file is passed with `-t`. What it changes is Flutter's own choice by platform: Cupertino
// widgets where the app uses adaptive ones, the iPhone's bouncing scroll, page transitions and text style. It is a
// look, not a real iPhone: native plugins, the iPhone's own fonts and anything of the device are not covered.
//
// The file is written into the project's own `.dart_tool/hoprig/` (Flutter's tool folder, which Flutter's own
// .gitignore leaves out of git) only on his press of the row whose line says so (devices.mjs LOOK_LINE).
//
//   lookEntry(dir)        → { rel, file, text } or { error }: what would be written, nothing written
//   writeLook(dir)        → { rel, file } or { error }: written (the same text again is not rewritten)
//   lookArgs(dir)         → ['-t', rel] when the file is there, else []
//   ignoredByGit(text)    → does a .gitignore text leave .dart_tool out
import fs from 'node:fs';
import path from 'node:path';
import { replaceFile } from '../replacefile.mjs';

export const LOOK_REL = '.dart_tool/hoprig/iphone_look.dart';
const FILE_MAX = 512 * 1024;
const PACKAGE_RE = /^[a-z_][a-z0-9_]*$/;

const read = (f) => {
  try {
    const st = fs.statSync(f);
    return st.isFile() && st.size <= FILE_MAX ? fs.readFileSync(f, 'utf8') : null;
  } catch {
    return null;
  }
};

/** Does a .gitignore text leave `.dart_tool` out (a line `.dart_tool`, `.dart_tool/`, `/.dart_tool/`)? */
export const ignoredByGit = (text) => String(text || '').split(/\r?\n/).some((l) => /^\/?\.dart_tool\/?\s*$/.test(l.trim()));

/** The package name of a pubspec text, or null. */
export function packageName(pubspec) {
  const m = /^name:\s*['"]?([A-Za-z0-9_]+)['"]?\s*$/m.exec(String(pubspec || ''));
  return m && PACKAGE_RE.test(m[1]) ? m[1] : null;
}

/** The entry file's text for package `name`; `args`: the app's main takes the command line's words. */
export function entryText(name, { args = false } = {}) {
  return [
    '// Written by Hoprig for the iPhone look in Preview: the web version of the app with Flutter\'s iOS widgets,',
    '// scrolling and text style. It is not a real iPhone. Hoprig writes it again when the iPhone look opens.',
    "import 'package:flutter/foundation.dart';",
    `import 'package:${name}/main.dart' as app;`,
    '',
    'void main() {',
    '  debugDefaultTargetPlatformOverride = TargetPlatform.iOS;',
    `  app.main(${args ? 'const <String>[]' : ''});`,
    '}',
    '',
  ].join('\n');
}

/** What the iPhone look would write into `dir`, or why it cannot. Nothing is written. */
export function lookEntry(dir) {
  const name = packageName(read(path.join(dir, 'pubspec.yaml')));
  if (!name) return { error: 'The app\'s pubspec.yaml has no package name Hoprig can read.' };
  const main = read(path.join(dir, 'lib', 'main.dart'));
  if (main === null) return { error: 'The app has no lib/main.dart to start.' };
  const args = /\bmain\s*\(\s*List\s*<\s*String\s*>/.test(main);
  return { rel: LOOK_REL, file: path.join(dir, ...LOOK_REL.split('/')), text: entryText(name, { args }) };
}

/** Write the entry file (his press). The folder `.dart_tool` is Flutter's own; a link there is not followed. */
export function writeLook(dir) {
  const e = lookEntry(dir);
  if (e.error) return e;
  const tool = path.join(dir, '.dart_tool');
  try {
    if (fs.lstatSync(tool).isSymbolicLink()) return { error: 'The app\'s .dart_tool is a link; Hoprig writes nothing through it.' };
  } catch {
    /* no .dart_tool yet: Flutter makes it on its first run, Hoprig makes it now */
  }
  const sub = path.dirname(e.file);
  try {
    if (fs.lstatSync(sub).isSymbolicLink()) return { error: 'The app\'s .dart_tool/hoprig is a link; Hoprig writes nothing through it.' };
  } catch {
    /* made below */
  }
  if (read(e.file) === e.text) return { rel: e.rel, file: e.file };
  fs.mkdirSync(sub, { recursive: true });
  const tmp = `${e.file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, e.text);
  replaceFile(tmp, e.file);
  return { rel: e.rel, file: e.file };
}

/** The words `flutter run` gets for the iPhone look: the entry file when it is there, else none. */
export const lookArgs = (dir) => (read(path.join(dir, ...LOOK_REL.split('/'))) !== null ? ['-t', LOOK_REL] : []);
