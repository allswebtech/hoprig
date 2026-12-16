// N1 (the phone part): a Recent row where a session runs keeps its project name on one line, and its Continue is the
// mark alone, its word kept for a screen reader; New session is the plus button beside it. Before, "New session" took
// the row's room and the name broke over four lines ("shop / - / front / end").
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

const css = fs.readFileSync(new URL('../../web/style.css', import.meta.url), 'utf8');
const phone = /@media \(max-width: 480px\) \{\n {2}\.ns-runrow \.row-title \{([^}]*)\}\n {2}\.ns-rowact > span \{([^}]*)\}/.exec(css);

test('on a phone the name stays on one line, cut at its end', () => {
  assert.ok(phone, 'the phone rules of the row');
  assert.match(phone[1], /white-space: nowrap; overflow: hidden; text-overflow: ellipsis;/);
  assert.doesNotMatch(css, /\.ns-runrow \.row-title \{ white-space: normal; overflow-wrap: anywhere; \}/);
});

test('its Continue is the mark at the row end, the word hidden only from the eye; New session the plus beside it', () => {
  assert.match(phone[2], /position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset\(50%\);/);
  const js = fs.readFileSync(new URL('../../web/newsession-popup.js', import.meta.url), 'utf8');
  assert.match(js, /h\('span\.ns-rowact', h\('span', 'Continue', several \? ` \(\$\{list\.length\}\)` : ''\), icon\(several \? 'sessions' : 'chevronRight', \{ size: 16 \}\)\)/);
  assert.match(js, /'aria-label': `New session in \$\{f\.name\}`/, 'the plus has a name');
  assert.match(js, /title: `A new session in \$\{f\.name\}`/, 'the whole name is in the row title');
});
