// What docs/WORK.md and docs/GO-LIVE.md say about a once schedule's stopped run and a shared check, held to the code
// that does it. Each claim reads the docs and the code as text: a sentence changed alone fails, and so does the code.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const flat = (s) => s.replace(/\s+/g, ' ');

test('LOOK-WORKREST-4-ROW docs: a once schedule\'s row says how its run ended, with Open the run', () => {
  const auto = read('web/automation.js');
  assert.match(auto, /'Ran once and stopped: a step needed your OK'/);
  assert.match(auto, /label: 'Open the run'/);
  assert.match(flat(read('docs/WORK.md')), /A once schedule's own row says how its run ended \("Ran once and stopped: a step needed your OK"\), with \*\*Open the run\*\*/);
});

test('LOOK-WORKREST-4-SHEET docs: the run sheet names the coding tool\'s own last words', () => {
  assert.match(read('web/workdo.js'), /'The coding tool\\'s last message'/);
  assert.match(flat(read('docs/WORK.md')), /the coding tool's own last words stand under "The coding tool's last message"/);
});

test('LOOK-GOLIVE-SHARED docs: put-togethers of the same files share one check, and each card says so', () => {
  assert.match(read('src/ship/check.mjs'), /const fileOf = \(tree\) => path\.join\(folder\(\), `\$\{tree\}\.json`\)/);
  assert.match(read('web/ship.js'), /has the same files as \$\{and\(sameFiles\(t\)\)\}: one check counts for \$\{sameFiles\(t\)\.length === 1 \? 'both' : 'all of them'\}/);
  assert.match(flat(read('docs/GO-LIVE.md')), /put-togethers of the same files share one check, and each of their cards says so \("slow1 has the same files as slow2: one check counts for both"\)/);
});
