// The first start after a restore: the store is older than now, so nothing in it may go before Desk has marked it.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hoprig-desk-restart-')));
const home = path.join(tmp, 'h');
Object.assign(process.env, { HOME: home, USERPROFILE: home, HOPRIG_CONFIG_DIR: path.join(home, 'c'), HOPRIG_STATE_DIR: path.join(home, 's') });
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

const { kit } = await import('./kit.mjs');
const { startDesk } = await import('../../../src/desk/server.mjs');
const { SYSTEM } = await import('../../../src/desk/store.mjs');
const { queueOut } = await import('../../../src/desk/outbox.mjs');
const { outboxAllowed } = await import('../../../src/desk/approve.mjs');
const { chatFor } = await import('../../../src/desk/grow/base.mjs');
const { markRestored } = await import('../../../src/addons/desk.mjs');

const HOUR = 3_600_000;

async function seeded() {
  const k = await kit(tmp, { features: null });
  const number = await k.desk.addAccount({ kind: 'api', label: 'Shop' });
  const sys = k.desk.store.view(SYSTEM);
  const { chat } = chatFor(k.desk.store, { id: number, kind: 'api' }, { phone: '919990000001' }, k.now());
  const queue = (key, sendAt) => queueOut(sys, { key, chat, number, author: 'person', authorId: 'owner', body: 'Hello', at: k.now() - 3 * HOUR, sendAt });
  const row = (id) => sys.get('SELECT state, error FROM outbox WHERE id = ? AND number_id IN (SELECT id FROM seen)', id);
  return { k, sys, queue, row };
}

test('after a restore the next start marks what waited before anything can send it', async () => {
  const s = await seeded();
  const { k } = s;
  const id = s.queue('p:owner:1', k.now() - 1000);
  await k.running.close();
  markRestored();
  const again = await startDesk({ store: k.store, signin: k.signin, key: k.key, port: 0, socket: k.socket, parts: k.desk.parts, web: path.join(k.dir, 'web'), now: k.now, outboxTick: 0 });
  try {
    await again.desk.outbox.kick();
    assert.deepEqual({ ...s.row(id) }, { state: 'failed', error: 'restored' });
    // Only that start: what he queues later goes.
    const later = s.queue('p:owner:2', k.now());
    await again.close();
    const third = await startDesk({ store: k.store, signin: k.signin, key: k.key, port: 0, socket: k.socket, parts: k.desk.parts, web: path.join(k.dir, 'web'), now: k.now, outboxTick: 0, autoStart: false });
    assert.equal(s.row(later).state, 'queued');
    await third.close();
  } finally {
    k.store.close();
    k.signin.close();
  }
});

test('a row that was tried and then found long after its next try is missed, not sent', async () => {
  const s = await seeded();
  try {
    const id = s.queue('p:owner:3', s.k.now() - 2 * HOUR);
    s.sys.run('UPDATE outbox SET tries = 2, created_at = next_at - 6000 WHERE id = ? AND number_id IN (SELECT id FROM seen)', id);
    assert.equal(outboxAllowed(s.k.desk.store, id, s.k.now()), 'missed');
  } finally {
    await s.k.close();
  }
});

test('a send that may have gone out is never sent again: a restart while sending, a save that failed after it', async () => {
  const s = await seeded();
  const { k } = s;
  // The owner's session, made before the restart: the same sign-in store serves after it.
  const owner = await k.owner();
  const shownBy = async (desk) => {
    const { chat_id: chat } = s.sys.get('SELECT chat_id FROM outbox WHERE number_id IN (SELECT id FROM seen) LIMIT 1');
    const res = await fetch(`${desk.url}/api/chats/${chat}`, { headers: { cookie: owner } });
    return (await res.json()).messages.map((m) => m.status);
  };
  const cut = s.queue('p:owner:4', k.now() - 1000);
  s.sys.run("UPDATE outbox SET state = 'sending' WHERE id = ? AND number_id IN (SELECT id FROM seen)", cut);
  await k.running.close();
  const again = await startDesk({ store: k.store, signin: k.signin, key: k.key, port: 0, socket: k.socket, parts: k.desk.parts, web: path.join(k.dir, 'web'), now: k.now, outboxTick: 0, autoStart: false });
  try {
    assert.deepEqual({ ...s.row(cut) }, { state: 'failed', error: 'unsure' });
    let calls = 0;
    const number = s.sys.get('SELECT number_id FROM outbox WHERE id = ? AND number_id IN (SELECT id FROM seen)', cut).number_id;
    // The network took it; reading the answer into the store fails.
    again.desk.transports.set(number, { stop() {}, send: async () => ((calls += 1), { get externalId() { throw new Error('disk full'); } }) });
    const unsaved = s.queue('p:owner:5', k.now() - 1000);
    await again.desk.outbox.kick();
    k.now.t += HOUR / 2;
    await again.desk.outbox.kick();
    assert.equal(calls, 1);
    assert.deepEqual({ ...s.row(unsaved) }, { state: 'failed', error: 'unsure' });
    assert.deepEqual(await shownBy(again), ['unsure', 'unsure']);
  } finally {
    await again.close();
    k.store.close();
    k.signin.close();
  }
});
