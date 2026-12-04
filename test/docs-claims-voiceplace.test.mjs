// Where the README says the voice typing language is set (LBL-50): Voice typing moved from Settings → Appearance to
// Settings → New sessions (web/sessiondefaults.js), so the README names that page.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const flat = (s) => s.replace(/\s+/g, ' ');

test('LBL-50: README names Settings → New sessions for the voice typing language, where the panel is', () => {
  const doc = flat(read('README.md'));
  assert.ok(doc.includes('the language is a setting of the device under **Settings → New sessions**: English, Hindi, or the browser\'s own)'));
  assert.ok(!doc.includes('under **Settings → Appearance**: English'), 'the old place');
  assert.match(read('web/sessiondefaults.js'), /bypass, quickPanel\(.*\), voicePanel\(\),/, 'the panel is on New sessions');
});
