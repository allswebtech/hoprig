#!/usr/bin/env node
// Every picture of the site and the README from the built-in demo, in one command (run it on a test computer, never
// where a real dashboard runs: each tool starts a demo of its own on its own port):
//
//   node site/scripts/pictures.mjs [--port N] [--hero]
//
// 1. scripts/story-shots.mjs: the landing page's pictures (site/story), desktop 1280 and phone 393, light; with --hero
//    also the first screen's own picture (pinned, on the owner's word).
// 2. tools/screenshots.mjs: the README's pictures (docs/screenshots), retaken under the same names, so every link stays.
// 3. scripts/link-picture.mjs: the picture a link to the site shows (site/social/link.png), from the new Home.
// Then build the site and read each picture yourself; scripts/narrow-check.mjs and bar-check.mjs run on the built site.
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const argv = process.argv.slice(2);
const port = Number(argv.includes('--port') ? argv[argv.indexOf('--port') + 1] : 8422);
const hero = argv.includes('--hero') ? ['--hero'] : [];
const runs = [['site/scripts/story-shots.mjs', ['--port', String(port), ...hero]], ['tools/screenshots.mjs', ['--port', String(port + 1)]], ['site/scripts/link-picture.mjs', []]];
for (const [script, args] of runs) {
  console.log(`pictures: ${script}`);
  const r = spawnSync(process.execPath, [path.join(ROOT, script), ...args], { cwd: ROOT, stdio: 'inherit' });
  if (r.status !== 0) { console.error(`pictures: ${script} ended with ${r.status ?? r.signal}`); process.exit(1); }
}
console.log('pictures: done; build the site and read each picture');
