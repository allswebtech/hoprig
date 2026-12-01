// A chat that goes on under another provider does not carry the first provider's limits: they were of another account.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { sandbox } from '../server/helpers.mjs';

const FAKE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'fake-claude.mjs');
const box = sandbox('profswitch');
test.after(() => box.cleanup());
const { Chat } = await import('../../src/chat/chat.mjs');

test('setProfile clears the limits and the limit of the provider it leaves', () => {
  const cwd = fs.realpathSync(fs.mkdtempSync(path.join(box.root, 'proj-')));
  const c = new Chat({ id: crypto.randomUUID(), cwd, profile: 'first', command: { command: process.execPath, args: [FAKE] }, resolveEnv: async () => ({ ...process.env }) });
  c.limits = { five_hour: { status: 'rejected', percent: 99, resetsAt: Date.now() + 3600_000, at: Date.now() } };
  c.limit = { at: Date.now(), error: 'rate_limit', text: 'The plan limit is reached' };
  c.setProfile('second', 'Second', { quiet: true });
  assert.deepEqual(c.limits, {});
  assert.equal(c.limit, null);
  assert.equal(c.profile, 'second');
});
