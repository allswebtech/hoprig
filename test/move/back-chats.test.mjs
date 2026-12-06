// The move back writes the chats of the other computer into chats.json while this dashboard runs: its chat feature must
// read them again after the swap (swapped.mjs), or it lists only its own chats and writes them back over the file.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { sandbox } from '../server/helpers.mjs';

const box = sandbox('movechats');
test.after(() => box.cleanup());
const { loadConfig } = await import('../../src/config.mjs');
const { chatFeature } = await import('../../src/chat/feature.mjs');
const { bump } = await import('../../src/move/swapped.mjs');

test('a chat the swap of a move brought is listed after the swap', async () => {
  const proj = path.join(box.root, 'proj');
  fs.mkdirSync(proj, { recursive: true });
  const file = path.join(box.root, 'chats.json');
  const rec = (id) => ({ id, cwd: proj, profile: 'work', at: 1 });
  const own = ['11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222'];
  const came = '33333333-3333-4333-8333-333333333333';
  fs.writeFileSync(file, JSON.stringify(own.map(rec)));
  class HttpError extends Error {}
  const f = chatFeature({ HttpError, config: () => loadConfig(), readJson: async () => ({}), backend: { list: async () => [] }, caller: () => 'page' }, { file });
  test.after(() => f.close());
  const list = async () => {
    const r = f.routes.find(([m, re]) => m === 'GET' && re.test('/api/chats'));
    return (await r[2]({ headers: {} }, r[1].exec('/api/chats'), new URLSearchParams(), null)).chats.map((c) => c.chatId).sort();
  };
  assert.deepEqual(await list(), own);
  fs.writeFileSync(file, JSON.stringify([...own, came].map(rec)));
  bump();
  assert.deepEqual(await list(), [...own, came].sort(), 'the chat made on the other computer is here');
});
