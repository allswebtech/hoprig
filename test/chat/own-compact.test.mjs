// Hoprig's own compact before a move is Hoprig's: its "compacted" divider is marked so (the page draws neither it nor
// a bubble of the person's: the move's one line says it). The person's own /compact keeps its divider. No process runs.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { sandbox } from '../server/helpers.mjs';

const box = sandbox('owncompact');
test.after(() => box.cleanup());
const { Chat } = await import('../../src/chat/chat.mjs');
const { hear } = await import('../../src/chat/hear.mjs');
const { withCompact } = await import('../../src/chat/automove.mjs');

const newChat = () => new Chat({ id: crypto.randomUUID(), cwd: fs.realpathSync(fs.mkdtempSync(path.join(box.root, 'p-'))), profile: 'p', command: { command: process.execPath, args: [] } });
const boundary = { kind: 'session-changed', id: 's1', reason: 'compact', trigger: 'manual', agent: null };

test('the compact Hoprig sent is marked as Hoprig\'s; the person\'s own is not', () => {
  const c = newChat();
  c.ownCompact = true;
  hear(c, boundary);
  assert.equal(c.events.at(-1).by, 'hoprig');
  c.ownCompact = false;
  hear(c, boundary);
  assert.equal(c.events.at(-1).by, undefined);
});

test('a move with a compact says one sentence: the move, then the compact', () => {
  assert.equal(withCompact('The next reply goes to Max 2: Max had 6% of its 5-hour limit left.', 'Compacted on Max before the move, so Max 2 starts from the shorter conversation.'),
    'The next reply goes to Max 2: Max had 6% of its 5-hour limit left; compacted on Max before the move, so Max 2 starts from the shorter conversation.');
  assert.equal(withCompact('Moved to Max 2.', ''), 'Moved to Max 2.');
});

test('the page draws neither the bubble nor the divider of a compact marked Hoprig\'s', () => {
  const src = fs.readFileSync(new URL('../../web/chat/timeline.js', import.meta.url), 'utf8');
  assert.match(src, /case 'user': \{\n\s*\/\/[^\n]*\n\s*if \(ev\.by === 'hoprig'\) return null;/);
  assert.match(src, /case 'session-changed':\n\s*at\.group = null;\n\s*if \(ev\.by === 'hoprig'\) return null;/);
});
