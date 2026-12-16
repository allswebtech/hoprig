// A badge is a flex box (web/style.css .badge): the space a text starts with after an icon is dropped there, so the
// queued badge on a session card (web/automation.js) read "3 queued" glued to its clock icon. The badge keeps a gap
// between its icon and its words.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

const css = fs.readFileSync(new URL('../../web/style.css', import.meta.url), 'utf8');

test('the badge keeps a gap between its icon and its words', () => {
  const rule = /^\.badge \{([^}]*)\}/m.exec(css);
  assert.ok(rule, 'the .badge rule');
  assert.match(rule[1], /display: inline-flex/);
  assert.match(rule[1], /(^|;)\s*gap: (?:[1-9]\d*px|var\(--sp-\d+\))/);
});

test('the queued badge is an icon, then its words', () => {
  const js = fs.readFileSync(new URL('../../web/automation.js', import.meta.url), 'utf8');
  assert.match(js, /h\('span\.badge\.soft', \{[^}]*\},\s*icon\('clock'/);
});
