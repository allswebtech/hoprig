// C3 of the round of 16 Dec 2026 (walk F64, F83): Before you format said "It only reads: it never uploads, moves or
// deletes anything" beside a Push button that uploads, at once, without a question. Now the page says which button
// changes something, that button asks first and is no longer the main one, Look now is there once (the head; on the
// phone its floating button), and a command wraps in its box instead of running off the side.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

const page = fs.readFileSync(new URL('../../web/leave.js', import.meta.url), 'utf8');

test('C3: the intro says the truth about the one button that uploads', () => {
  assert.match(page, /intro: '[^']*Looking only reads\. The one button that changes anything is Push my other branches, and it asks first\.'/);
  assert.doesNotMatch(page, /it never uploads, moves or deletes anything/);
});

test('C3: Push my other branches asks first and is a secondary button', () => {
  const push = page.slice(page.indexOf('function paintPush('), page.indexOf('function openMove('));
  assert.match(push, /const press = btn\('secondary', \{ icon: 'upload', label: 'Push my other branches'/);
  const ask = push.indexOf('await confirmSheet(');
  assert.ok(ask > -1 && ask < push.indexOf("api('/api/workspace/onlyhere/push'"), 'the question comes before the push');
  assert.match(push, /confirmSheet\(\{ title: 'Push your other branches\?', text: pushWords\(report\), ok: 'Push them' \}\)/);
});

test('C3: Look now is one button, in the head', () => {
  assert.equal((page.match(/label: 'Look now'/g) || []).length, 1);
  assert.match(page, /primary: \{ label: 'Look now', icon: 'search', onclick: look \}/);
  assert.match(page, /emptyState\('search', 'Nothing looked at yet\. Press Look now\.'\)/);
});

test('C3: a command wraps in its box, with Copy beside it', () => {
  const css = fs.readFileSync(new URL('../../web/page-leave.css', import.meta.url), 'utf8');
  const rule = /\.leave-cmd code \{([^}]*)\}/.exec(css)[1];
  assert.match(rule, /white-space: pre-wrap;/);
  assert.match(rule, /overflow-wrap: anywhere;/);
  assert.doesNotMatch(rule, /white-space: pre;|overflow-x/);
  assert.match(page, /const commandLine = \(command\) => h\('div\.leave-cmd', h\('code', command\),\n\s*btn\('small ghost', \{ icon: 'copy', label: 'Copy'/);
});
