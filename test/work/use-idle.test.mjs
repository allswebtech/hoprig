// A chat says it is idle when its idle timer runs out (the moment its totals are kept for the weekly line), and keepChat
// keeps one record of it: a chat that no tool of Claude's made, or with no conversation file, keeps nothing.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { tempWork } from './helpers.mjs';

const FAKE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'chat', 'fixtures', 'fake-claude.mjs');
const t = tempWork('work-use-idle');
test.after(() => t.cleanup());

test('the idle timer announces idle once before it stops the process', async () => {
  const { Chat } = await import('../../src/chat/chat.mjs');
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(t.root, 'proj-')));
  const c = new Chat({ id: crypto.randomUUID(), cwd: dir, profile: 'p', idleMs: 120, command: { command: process.execPath, args: [FAKE] }, engineOpts: { version: '2.1.326' }, resolveEnv: async () => ({ ...process.env }) });
  try {
    const turn = new Promise((r) => c.once('turn', r));
    const idle = new Promise((r) => c.once('idle', r));
    await c.send('hello');
    await turn;
    await idle;
  } finally {
    await c.stopAndWait();
  }
});

test('keepChat writes the chat record under the chat id, again with the newest totals, and nothing for another tool', async () => {
  const U = await import('../../src/work/use.mjs');
  const f = path.join(t.root, 'conv.jsonl');
  const line = (id, at, out) => JSON.stringify({ type: 'assistant', timestamp: new Date(at).toISOString(), message: { id, model: 'claude-sonnet-x', usage: { input_tokens: 1, output_tokens: out } } });
  fs.writeFileSync(f, line('a', Date.now() - 60_000, 10));
  const chat = { id: 'abc', engine: { id: 'claude' }, cwd: path.join(t.root, 'shop'), profile: 'main', file: () => f };
  assert.equal(U.keepChat(chat), true);
  fs.appendFileSync(f, `\n${line('b', Date.now(), 90)}`);
  assert.equal(U.keepChat(chat), true);
  const got = U.readUse().filter((r) => r.id === 'chat:abc');
  assert.equal(got.length, 1);
  assert.equal(got[0].tokens, 102);
  assert.equal(got[0].project, 'shop');
  assert.equal(got[0].provider, 'main');
  assert.equal(U.keepChat({ ...chat, engine: { id: 'other' } }), false);
  assert.equal(U.keepChat({ ...chat, file: () => null }), false);
});
