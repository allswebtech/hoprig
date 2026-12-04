// The state a page gets of a chat (src/chat/live.mjs stateOf) says when the running turn began on the chat's computer,
// so the working line ("Writing · 9 s", web/chat/statusline.js) keeps counting from there after a reload.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { sandbox } from '../server/helpers.mjs';

const box = sandbox('chatturnat');
const { Chat } = await import('../../src/chat/chat.mjs');
const { stateOf } = await import('../../src/chat/live.mjs');

test('LBL-22: the state carries turnAt while a turn runs, null at rest', () => {
  const cwd = fs.realpathSync(fs.mkdtempSync(path.join(box.root, 'proj-')));
  const c = new Chat({ id: crypto.randomUUID(), cwd, profile: 'p' });
  assert.equal(stateOf(c).turnAt, null, 'at rest');
  c.turn = { messageId: 'm1', auto: false, at: 1_000_000 };
  assert.equal(stateOf(c).turnAt, 1_000_000);
});
