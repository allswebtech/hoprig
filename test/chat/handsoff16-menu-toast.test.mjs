// HANDSOFF-16: the Hands-off entry of a session's menu (the chat's, web/chat/page.js; a terminal's, web/session.js) shows
// no toast when the press went through: the bar drawn anew says on or stopped, and a toast covered the chat and the
// first-time sheet's title. A press that failed still says why in a toast.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
// The code of the menu's Hands-off press in each page, from its start to the next entry.
const press = {
  'web/chat/page.js': (s) => s.slice(s.indexOf('async handsOff() {'), s.indexOf('async close() {')),
  'web/session.js': (s) => s.slice(s.indexOf("what === 'handsoff'"), s.indexOf("what === 'attach'")),
};

test('HANDSOFF-16: a menu press on Hands-off shows no toast when it went through, and one when it failed', () => {
  for (const [f, cut] of Object.entries(press)) {
    const code = cut(read(f));
    assert.ok(code.length > 50, `${f}: the press is found`);
    assert.doesNotMatch(code, /Hands-off is on for this session|Hands-off stopped for this session/, `${f}: no toast over the chat`);
    assert.match(code, /catch \(e\) \{\s*toast\(e, \{ kind: 'error' \}\)/, `${f}: a failed press still says why`);
  }
});
