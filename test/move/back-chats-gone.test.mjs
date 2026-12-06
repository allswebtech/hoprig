// After a swap of a move, the running dashboard reads chats.json again: a chat the swap brought is added, a listed chat the
// swap removed goes (clicking it would be a broken click), and a chat that is open here (running) stays.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { sandbox } from '../server/helpers.mjs';

const FAKE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'chat', 'fixtures', 'fake-claude.mjs');
const box = sandbox('movechatsgone');
test.after(() => box.cleanup());
const { saveConfig, loadConfig } = await import('../../src/config.mjs');
const { writeProfile } = await import('../../src/profiles.mjs');
const { chatFeature } = await import('../../src/chat/feature.mjs');
const { bump } = await import('../../src/move/swapped.mjs');
writeProfile('work', { label: 'Work', env: { ANTHROPIC_API_KEY: 'sk-test-' + 'not-real' } });

test('a chat the swap removed goes from the list; an open one stays', { skip: process.platform === 'win32' && 'POSIX stand-in', timeout: 60_000 }, async (t) => {
  const proj = path.join(box.root, 'proj', 'shop');
  fs.mkdirSync(proj, { recursive: true });
  saveConfig({ server: { roots: [path.dirname(proj)] } });
  const file = path.join(box.root, 'chats.json');
  const gone = '44444444-4444-4444-8444-444444444444';
  fs.writeFileSync(file, JSON.stringify([{ id: gone, cwd: proj, profile: 'work', at: 1 }]));
  class HttpError extends Error {
    constructor(status, message) {
      super(message);
      this.status = status;
    }
  }
  const ctx = { HttpError, config: () => loadConfig(), readJson: async (req) => req.body || {}, backend: { list: async () => [] }, caller: () => 'page' };
  const f = chatFeature(ctx, { file, command: { command: process.execPath, args: [FAKE] }, idleMs: 60_000, resolveEnv: async () => ({ ...process.env }) });
  t.after(() => f.close());
  const list = async () => {
    const r = f.routes.find(([m, re]) => m === 'GET' && re.test('/api/chats'));
    return (await r[2]({ headers: {} }, r[1].exec('/api/chats'), new URLSearchParams(), null)).chats.map((c) => c.chatId).sort();
  };
  const open = await f.open({ dir: proj, profile: 'work', text: 'look over the shop' });
  assert.deepEqual(await list(), [gone, open.id].sort());
  // the swap writes the other computer's chats: neither the listed chat nor the open one is in it
  fs.writeFileSync(file, JSON.stringify([]));
  bump();
  assert.deepEqual(await list(), [open.id], 'the removed chat is gone, the open one stays');
});
