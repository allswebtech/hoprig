// A chat's turn that a busy gateway ended is carried on by Hoprig itself (src/chat/automove.mjs busyOn): after the wait
// the answer names, with one plain line and the continue message, a bounded number of times; a real usage limit, a
// message of the person's and his Stop are left as they are. The busy words are the gateway's own. No process.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { sandbox } from '../server/helpers.mjs';

const box = sandbox('busycarry');
test.after(() => box.cleanup());

const { Chat } = await import('../../src/chat/chat.mjs');
const { hear } = await import('../../src/chat/hear.mjs');
const { BUSY_TRIES, busyOn, busyWaitMs, busyWaiting } = await import('../../src/chat/automove.mjs');

const busy = (s) => `API Error: Request rejected (429) · The gateway is busy: all 9 slots of combo 'claude-opus-5-5' are in use and 51 requests are waiting; waited 45 s; try again in ${s} seconds`;
const PAUSED = "API Error: Server is temporarily limiting requests (not your usage limit) · The gateway is busy: 4 of the 6 slots of combo 'claude-opus-5-5' it can use are in use and 2 are paused after a rate limit for 1 s more and 31 requests are waiting";
const LIMIT = "You've hit your 5-hour limit · resets 5pm (UTC)";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const chat = () => new Chat({ id: crypto.randomUUID(), cwd: fs.realpathSync(fs.mkdtempSync(path.join(box.root, 'p-'))), profile: 'gw', command: { command: process.execPath, args: [] } });
const end = (c, error, o) => {
  const ev = error ? { kind: 'turn-end', ok: false, subtype: 'success', error, costUsd: null, usage: null, durationMs: 5 } : { kind: 'turn-end', ok: true, subtype: 'success', error: null, costUsd: null, usage: { output: 3 }, durationMs: 5 };
  hear(c, ev);
  return busyOn(c, ev, o);
};
const lines = (c) => c.events.filter((e) => e.kind === 'notice' && /gateway is busy/.test(e.text)).map((e) => e.text);

test('the wait is the one the answer names; none named is half a minute', () => {
  assert.equal(busyWaitMs(busy(74)), 74_000);
  assert.equal(busyWaitMs(PAUSED), 30_000);
});

test('a turn a busy gateway ended goes on by itself after its wait, with one line for the row, a bounded number of times', async () => {
  const c = chat();
  const sent = [];
  const o = { send: (x, text) => sent.push(text) };
  for (let i = 1; i <= BUSY_TRIES; i++) {
    assert.equal(end(c, busy(1), o), true, `try ${i}`);
    assert.equal(lines(c).length, 1, 'one line for the whole row');
    await sleep(1300);
    assert.equal(sent.length, i, 'the continue message went after the wait');
  }
  assert.equal(lines(c)[0], 'The gateway is busy (many requests at once). Carrying on by itself in 1 s.');
  assert.deepEqual([...new Set(sent)], ['Continue from where you stopped.']);
  // The bound: no further carry-on and no further line until a turn goes well.
  assert.equal(end(c, busy(1), o), false);
  assert.equal(lines(c).length, 1);
  end(c, null, o);
  assert.equal(end(c, busy(1), o), true, 'a turn that went well starts the count again');
  await sleep(1300);
  assert.equal(sent.length, BUSY_TRIES + 1);
  assert.equal(lines(c).length, 2, 'a new row has its own line');
  c.close();
});

test('a real usage limit is not carried on this way; a message of the person or his Stop in the wait sends nothing', async () => {
  const c = chat();
  const sent = [];
  const o = { send: (x, text) => sent.push(text) };
  assert.equal(end(c, LIMIT, o), false);
  assert.equal(lines(c).length, 0, 'nothing is said for a limit here');
  assert.equal(end(c, busy(1), o), true);
  c.turn = { messageId: 'm1', auto: false, at: Date.now() }; // the person wrote: his turn runs
  await sleep(1300);
  assert.equal(sent.length, 0);
  c.turn = null;
  assert.equal(end(c, busy(1), o), true);
  c.handStop = true; // he pressed Stop in the wait
  await sleep(1300);
  assert.equal(sent.length, 0);
  c.close();
});

test('the busy wait is seen while it runs; a Stop of the person ends it and nothing is left waiting', () => {
  const c = chat();
  assert.equal(busyWaiting(c), false);
  assert.equal(end(c, busy(60), { send() {} }), true);
  assert.equal(busyWaiting(c), true);
  c.handStop = true;
  assert.equal(busyWaiting(c), false, 'his Stop ends it');
  c.handStop = false;
  c.closed = true;
  assert.equal(busyWaiting(c), false);
  clearTimeout(c.busyTimer);
});
