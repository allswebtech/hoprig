// The swing guard of a chat (automove.mjs swingHeld) is kept in its record: a dashboard restart within the ten minutes
// does not take the chat straight back to the provider that just failed. No process runs.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { sandbox } from '../server/helpers.mjs';

const box = sandbox('swingrecord');
test.after(() => box.cleanup());
const { Chat } = await import('../../src/chat/chat.mjs');

const make = (o = {}) => new Chat({ id: crypto.randomUUID(), cwd: fs.realpathSync(fs.mkdtempSync(path.join(box.root, 'p-'))), profile: 'auto', command: { command: process.execPath, args: [] }, ...o });

test('the swing hold goes into the record and comes back at restore', () => {
  const c = make();
  assert.equal(c.record().swing, undefined, 'none: nothing written');
  c.swing = { to: 'sub', at: Date.now() };
  const rec = JSON.parse(JSON.stringify(c.record()));
  assert.deepEqual(rec.swing, c.swing);
  const back = make({ ...rec, cwd: c.cwd });
  assert.deepEqual(back.swing, c.swing, 'restored as it was');
  assert.equal(make({ swing: { to: 'sub' } }).swing, null, 'a record without its time is not a hold');
});
