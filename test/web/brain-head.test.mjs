// AI brain's head (REDESIGN X6, R-22): its job in the site's words, and a section count right after its heading. The
// owner's fixed line stays word for word where it stands (the site's lead); this page has its own short line.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

const read = (f) => fs.readFileSync(new URL(`../../${f}`, import.meta.url), 'utf8');
const FIXED = 'Your rules, skills and memory come along to every machine, and every session is on one page, also on your phone.';

test('X6: the AI brain says its job in one short line; the fixed line is untouched where it stands', () => {
  const brain = read('web/brain.js');
  assert.match(brain, /intro: 'Your rules, skills and memory, in git, so they come back on any computer\.',/);
  assert.doesNotMatch(brain, /What your coding tools know on this computer/);
  assert.ok(read('site/content/index.md').includes(`lead: ${FIXED}`), 'the site keeps the fixed line');
  assert.ok(!brain.includes(FIXED), 'the page does not take the fixed line as its own');
});

test('X6: a heading that wraps keeps its count beside its last word', () => {
  const css = read('web/page-projects.css');
  assert.match(css, /\.brain-list > \.group-head \{ display: block; \}/);
  assert.match(css, /\.brain-list > \.group-head \.group-count \{ display: inline-block; margin-left: var\(--sp-4\);/);
});
