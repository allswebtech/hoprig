// Each use-case page starts with a short answer (three lines at most on a desktop) and one picture of the dashboard
// under it (REDESIGN W-11); its sections stay. The picture is one of the README's (docs/screenshots), taken from the
// built-in demo.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DIR = path.join(ROOT, 'site/content/use-cases');
const PIC = /^(!\[[^\]]{30,}\]\(\/screenshots\/([\w-]+\.webp)\)|<p align="center">(<img src="\/screenshots\/[\w-]+\.webp" alt="[^"]{30,}" width="\d+"> ?)+<\/p>)$/;
const pages = fs.readdirSync(DIR).filter((f) => f.endsWith('.md') && f !== 'index.md');

test('every use-case page starts with a short answer and one picture under it', () => {
  assert.equal(pages.length, 19);
  for (const f of pages) {
    const lines = fs.readFileSync(path.join(DIR, f), 'utf8').split('\n');
    const h = lines.findIndex((l) => l.startsWith('# '));
    const answer = lines[h + 2].replace(/\*\*|`/g, '');
    assert.ok(answer.length >= 80 && answer.length <= 200, `${f}: the answer is ${answer.length} characters (80 to 200, three lines)`);
    assert.match(lines[h + 4], PIC, `${f}: a picture right under the answer`);
    for (const m of lines[h + 4].matchAll(/\/screenshots\/([\w-]+\.webp)/g)) assert.ok(fs.existsSync(path.join(ROOT, 'docs/screenshots', m[1])), `${f}: ${m[1]} is in docs/screenshots`);
    assert.equal(lines.filter((l) => /\/screenshots\//.test(l)).length, 1, `${f}: one picture on the page`);
  }
});
