// W3 of the speed lane: an App chat opened by a terminal's address (#/s/chat:<id>, an old link or a typed one) got
// the terminal view: its socket closed at once, and each close read the chat's whole record again (4 reads on load,
// 6 an idle minute, and "Reconnecting…" over a chat). It opens the chat's own page instead (#/chat/<id>), which reads
// the record once and follows its stream.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

const src = fs.readFileSync(new URL('../../web/session.js', import.meta.url), 'utf8');

test('W3: openSession hands a chat name to the chat page before it draws a terminal', () => {
  const start = src.indexOf('export function openSession(app, name) {');
  assert.ok(start > 0);
  const body = src.slice(start, src.indexOf('\n  const base = ', start));
  const lines = body.split('\n').slice(1).filter((l) => l.trim() && !l.trim().startsWith('//'));
  assert.match(lines[0], /^\s*const chat = \/\^chat:\(\[0-9a-f-\]\{36\}\)\$\/\.exec\(name\);$/, 'the first thing it does');
  assert.match(lines[1], /^\s*if \(chat\) \{$/);
  assert.match(body, /handOver\(`#\/chat\/\$\{chat\[1\]\}`\);\s*\n\s*return \(\) => \{\};/);
  assert.ok(body.indexOf('handOver(`#/chat/') < body.indexOf("classList.add('term-mode')"), 'before the terminal mode is set');
});

test('W3: the same rule as the cards: a chat name is chat:<id>', () => {
  const re = /^chat:([0-9a-f-]{36})$/;
  assert.equal(re.exec('chat:c3f595b0-5138-4fb4-a3e0-ab0ff15871dd')[1], 'c3f595b0-5138-4fb4-a3e0-ab0ff15871dd');
  assert.equal(re.exec('shop-frontend'), null, 'a terminal keeps its view');
  assert.equal(re.exec('chat:x'), null);
});
