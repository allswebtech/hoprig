// The findings of /code-review (Claude Code's ReportFindings tool) drawn as a list in the chat (web/chat/findings.js),
// not as raw JSON. The input shape is the tool's own input_schema, as Claude Code 2.1.347 sends it to the provider:
// { level?: low|medium|high|xhigh|max, findings: [{ file, summary, failure_scenario (required), line?, short_summary?
// (at most 60 characters), category?, severity?: important|pre_existing|nit, verdict?: CONFIRMED|PLAUSIBLE,
// outcome?: fixed|skipped|no_change_needed }] } (at most 32 findings, most severe first).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { byClass, texts } from './fakedom.mjs';

globalThis.requestAnimationFrame ||= () => 0;
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const { findingsView } = await import('../../web/chat/findings.js');
const { toolCard } = await import('../../web/chat/tools.js');

const TWO = {
  level: 'high',
  findings: [
    { file: 'src/cart.js', line: 42, severity: 'important', short_summary: 'Total skips the last item', summary: 'The cart total leaves out the last item. Fix: loop to the end.', failure_scenario: 'A cart of two items of 5 each totals 5, not 10', category: 'correctness', verdict: 'CONFIRMED' },
    { file: '/p/web/a.css', line: 7, severity: 'nit', summary: 'A colour is set twice. The second one wins. Fix: drop the first.', failure_scenario: 'None: the first value is never used' },
  ],
};
const press = (b) => b.listeners.click({});
const text = (n) => texts(n).join('');

test('two findings give two rows: number, severity in words, file:line as a path button, the short summary', () => {
  const v = findingsView(TWO, { cwd: '/p', fill: () => {} });
  const rows = byClass(v, 'chat-find');
  assert.equal(rows.length, 2);
  assert.match(text(rows[0]), /^1Important/);
  assert.match(text(rows[0]), /Total skips the last item/);
  assert.match(text(rows[1]), /^2Nit/);
  const b = rows.map((r) => byClass(r, 'chat-pathbtn')[0]);
  assert.equal(b[0].dataset.pathfile, 'src/cart.js:42');
  assert.equal(text(b[0]), 'src/cart.js:42');
  assert.equal(text(b[1]), 'web/a.css:7', 'an absolute path inside the folder is said relative to it');
  // No short summary: the summary's first sentence stands for it.
  assert.match(text(byClass(rows[1], 'chat-find-text')[0]), /^A colour is set twice\.$/);
  assert.ok(!text(v).includes('{'), 'no JSON');
});

test('the summary and the failure scenario are folded under the row, with what kind of finding and how sure', () => {
  const v = findingsView(TWO, { cwd: '/p', fill: () => {} });
  const more = byClass(v, 'chat-find-more');
  assert.equal(more.length, 2);
  assert.equal(more[0].tag, 'details');
  assert.ok(!more[0].open, 'folded');
  const t = text(more[0]);
  assert.match(t, /The cart total leaves out the last item\. Fix: loop to the end\./);
  assert.match(t, /How it fails/);
  assert.match(t, /A cart of two items of 5 each totals 5, not 10/);
  assert.match(t, /correctness · confirmed/);
});

test('Fix this one puts that finding in the message box; Fix all puts every finding', () => {
  const got = [];
  const v = findingsView(TWO, { cwd: '/p', fill: (t) => got.push(t) });
  const fix = byClass(v, 'chat-find-fix');
  assert.equal(fix.length, 2);
  press(fix[1]);
  assert.deepEqual(got, ['Fix finding 2: A colour is set twice. (web/a.css:7)']);
  const all = byClass(v, 'chat-find-fixall');
  assert.equal(all.length, 1);
  assert.match(text(all[0]), /Fix all 2/);
  press(all[0]);
  assert.equal(got[1], 'Fix finding 1: Total skips the last item (src/cart.js:42)\nFix finding 2: A colour is set twice. (web/a.css:7)');
});

test('without a fill of its own the text goes into the chat\'s message box, after what is already written', () => {
  const box = { value: 'first', disabled: false, readOnly: false, focused: false, events: [], focus() { this.focused = true; }, dispatchEvent(e) { this.events.push(e.type); } };
  const was = document.querySelector;
  document.querySelector = (sel) => (sel === 'textarea.chat-input' ? box : null);
  try {
    const v = findingsView({ findings: [TWO.findings[0]] }, { cwd: '/p' });
    press(byClass(v, 'chat-find-fix')[0]);
  } finally {
    document.querySelector = was;
  }
  assert.equal(box.value, 'first\nFix finding 1: Total skips the last item (src/cart.js:42)');
  assert.ok(box.focused);
  assert.deepEqual(box.events, ['input'], 'the box saves its draft and grows as when typed');
});

test('one finding has no Fix all; a re-report after fixes says what happened and offers no fix for a fixed one', () => {
  const one = findingsView({ findings: [TWO.findings[0]] }, { cwd: '/p', fill: () => {} });
  assert.equal(byClass(one, 'chat-find-fixall').length, 0);
  assert.equal(byClass(one, 'chat-find-fix').length, 1);
  const re = findingsView({ findings: [{ ...TWO.findings[0], outcome: 'fixed' }, { ...TWO.findings[1], outcome: 'skipped' }, { ...TWO.findings[1], outcome: 'no_change_needed' }] }, { cwd: '/p', fill: () => {} });
  const rows = byClass(re, 'chat-find');
  assert.deepEqual(rows.map((r) => text(byClass(r, 'chat-find-out')[0])), ['fixed', 'skipped', 'no change needed']);
  assert.deepEqual(rows.map((r) => byClass(r, 'chat-find-fix').length), [0, 1, 0]);
  assert.equal(byClass(re, 'chat-find-fixall').length, 0, 'only one left to fix');
});

test('no findings, input still being written, and odd values: a plain line, never a crash', () => {
  assert.match(text(findingsView({ level: 'low', findings: [] }, {})), /No findings\./);
  for (const odd of [null, undefined, {}, { findings: 'x' }, { findings: [null, 3, 'a'] }]) {
    const v = findingsView(odd, {});
    assert.equal(byClass(v, 'chat-find').length, 0);
  }
  const v = findingsView({ findings: [{ file: '../outside.js', line: -1, severity: 'loud', summary: 'S.', failure_scenario: 'F' }] }, { cwd: '/p' });
  const row = byClass(v, 'chat-find')[0];
  assert.equal(byClass(row, 'chat-pathbtn').length, 0, 'a path outside the folder is text');
  assert.match(text(row), /^1\.\.\/outside\.js/, 'no line, no unknown severity');
});

test('a ReportFindings call in the chat shows the list, not its input as JSON', () => {
  const card = toolCard({ id: 'f1', name: 'ReportFindings', toolKind: 'other', input: TWO }, { cwd: '/p' });
  assert.equal(byClass(card, 'chat-findings').length, 1);
  assert.equal(byClass(card, 'chat-code').length, 0);
});

test('its look is linked with the chat cards, and its press targets stay a finger high on a phone', () => {
  const html = read('web/index.html');
  assert.ok(html.indexOf('chat/findings.css') > html.indexOf('chat/chat-cards.css'), 'linked after chat-cards.css');
  const css = read('web/chat/findings.css');
  assert.match(css, /\.chat-find-sev\.chat-find-important \{[^}]*var\(--danger\)/);
  assert.match(css, /@media \(pointer: coarse\) \{[^}]*\.chat-find-fix/);
});
