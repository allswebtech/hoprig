// Review 2 of the round of 16 Dec 2026: the Workspace page's "Where are your projects?" and "Find them for me" now say
// that folders "you keep private (named in your AI ignore files)" are never looked into (web/adopt.js, lane words A3).
// The look over the home (src/adopt/home.mjs) skips only the fixed private names (PRIVATE_DIRS: no-ai, ignore,
// ai-ignore-dir); it reads no AI ignore file. A person who names a folder in .claudeignore and reads the page believes
// it is never entered. While the page says it, the look must do it (either mend makes this pass: the words, or the look).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { writeTree } from './workspace/helpers.mjs';
import { lookHome } from '../src/adopt/home.mjs';

const ROOT = path.join(import.meta.dirname, '..');
const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'review2-adopt-')));
test.after(() => fs.rmSync(root, { recursive: true, force: true }));
const home = path.join(root, 'home');
writeTree(home, {
  '.claudeignore': 'clients/\n',
  '.cursorignore': 'clients/\n',
  'shop/package.json': '{}\n',
  'clients/acme/package.json': '{}\n', // a folder this person keeps private by naming it in the AI ignore files
});

test('a page that says folders named in the AI ignore files are never looked into: the look over the home keeps out of them', async () => {
  const page = fs.readFileSync(path.join(ROOT, 'web/adopt.js'), 'utf8');
  if (!/named in your AI ignore files/.test(page)) return; // the page no longer says it
  const r = await lookHome({ home, platform: 'linux' });
  const dirs = r.found.map((f) => path.relative(home, f.dir));
  assert.ok(dirs.includes('shop'), `the look ran: ${dirs.join(', ')}`);
  assert.ok(!dirs.some((d) => d === 'clients' || d.startsWith(`clients${path.sep}`)), `the page says it never goes there, the look entered a folder named in .claudeignore: ${dirs.join(', ')}`);
});
