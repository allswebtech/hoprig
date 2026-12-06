// The chats go with the move: the computer that hands over keeps no chats.json (they are in its sealed backup, so Restore
// here brings them back), and the hub holds each chat once. Both directions. The swap counter moves, so a running chat
// feature reads the file again and drops what went.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { backWorld, expectStatus, fullMove, moveWorld } from './world.mjs';

const worlds = [];
test.after(() => worlds.forEach((w) => w.cleanup()));
const { generation } = await import('../../src/move/swapped.mjs');
const chatsOf = (c) => {
  try {
    return JSON.parse(fs.readFileSync(path.join(c.home, '.state', 'chats.json'), 'utf8')).map((r) => r.id).sort();
  } catch {
    return [];
  }
};

test('after a forward move alpha lists no chat and gamma holds each once', async () => {
  const W = await moveWorld('hmove-chats-fwd');
  worlds.push(W);
  const before = chatsOf(W.A);
  assert.equal(before.length, 3);
  const g = generation();
  await fullMove(W);
  assert.deepEqual(chatsOf(W.A), [], 'alpha keeps no chat');
  assert.deepEqual(chatsOf(W.N), before, 'gamma holds each once');
  assert.ok(generation() > g, 'the swap counter moved');
});

test('Restore here on alpha brings its chats back', async () => {
  const W = await moveWorld('hmove-chats-restore');
  worlds.push(W);
  const before = chatsOf(W.A);
  await fullMove(W);
  expectStatus(await W.page(W.A, 'POST', '/api/move/undo', { restore: true, typed: 'gamma' }), 200, 'restore');
  assert.deepEqual(chatsOf(W.A), before);
});

test('after a move back gamma lists none and alpha holds each once', async () => {
  const W = await backWorld('hmove-chats-back');
  worlds.push(W);
  const onN = chatsOf(W.N);
  assert.equal(onN.length, 3);
  expectStatus(await W.page(W.A, 'POST', '/api/move/undo', {}), 200, 'undo');
  expectStatus(await W.page(W.N, 'POST', '/api/move/back', { typed: 'alpha' }), 200, 'press');
  await W.tickOf(W.A);
  assert.deepEqual(chatsOf(W.N), [], 'gamma keeps no chat');
  assert.deepEqual(chatsOf(W.A), onN, 'alpha holds each once');
});
