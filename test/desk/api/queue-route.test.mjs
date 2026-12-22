// The API transport's queue and its callback, where data could be lost: a transport stopped while payloads wait keeps
// their queue files (they are handed in at the next start); Meta posts every number of one app to one callback, so a
// payload is handed to the running number it names (never to a number of another app); and the retry timer's
// connect never ends the process when the store fails. All values are made up; the store lives in a temporary home.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hdqr-')));
const home = path.join(tmp, 'h');
Object.assign(process.env, { HOME: home, USERPROFILE: home, HOPRIG_CONFIG_DIR: path.join(home, 'c'), HOPRIG_STATE_DIR: path.join(home, 's') });

const { apiTransport } = await import('../../../src/desk/api/transport.mjs');
const K = await import('../../../src/desk/api/keys.mjs');
const S = await import('../../../src/desk/store.mjs');
const F = await import('./fixtures/meta.mjs');
const { fakeGraph } = await import('./fakegraph.mjs');

const g = await fakeGraph();
const store = S.openStore(path.join(tmp, 'desk.sqlite'));
test.after(async () => {
  store.close();
  await g.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});
const H = 60 * 60 * 1000;
const T0 = 1766307600 * 1000;
const sys = store.view(S.SYSTEM);
const messages = (number) => sys.all('SELECT message.external_id AS id FROM message JOIN chat ON chat.id = message.chat_id WHERE chat.number_id = ? AND chat.number_id IN (SELECT id FROM seen) ORDER BY message.at, message.rowid', number).map((m) => m.id);
const files = (dir) => (fs.existsSync(dir) ? fs.readdirSync(dir) : []);
const until = async (ok) => {
  for (let i = 0; i < 100 && !ok(); i += 1) await new Promise((r) => setTimeout(r, 10));
};
const retire = () => sys.run('UPDATE number SET removed_at = ? WHERE removed_at IS NULL AND id IN (SELECT id FROM seen)', Date.now());
/** A new store number with its key file: Meta's number id `metaId`, the app secret `appSecret`. */
function number(label, { metaId = F.PHONE_NUMBER_ID, appSecret = F.APP_SECRET } = {}) {
  const n = store.addNumber({ kind: 'api', label });
  const id = typeof n === 'string' ? n : n.id;
  K.writeApiKeys(id, { token: F.TOKEN, appSecret, verifyToken: F.VERIFY_TOKEN, phoneNumberId: metaId, businessId: F.WABA_ID, tokenEnds: null });
  return id;
}

test('a transport stopped while payloads wait keeps the queue file of each one not stored; the next start stores it', async () => {
  retire();
  const id = number('Stop');
  const qdir = path.join(tmp, 'q-stop');
  const who = F.customer(7);
  let release;
  const gate = new Promise((r) => {
    release = r;
  });
  let waiting = false;
  const t = apiTransport({ number: id, base: g.base, now: () => T0 + H, queueDir: qdir });
  await t.start(async (ev) => {
    if (ev.type === 'message' && !waiting) {
      waiting = true; // the first message's step after the store waits (Tia drafts by herself)
      await gate;
    }
    return store.ingest(ev);
  });
  const first = t.receive(F.inbound('text', { who, id: 'wamid.STOP1' }));
  const second = t.receive(F.inbound('text', { who, id: 'wamid.STOP2' }));
  second.catch(() => {});
  await until(() => waiting);
  assert.equal(files(qdir).length, 2, 'queue files before stop');
  await t.stop();
  release();
  await first;
  await assert.rejects(second, 'a stopped transport refuses what it did not store');
  assert.deepEqual(messages(id), ['wamid.STOP1'], 'messages stored');
  assert.equal(files(qdir).length, 1, 'queue files after stop: the one not stored stays');
  const again = apiTransport({ number: id, base: g.base, now: () => T0 + H, queueDir: qdir });
  await again.start(async (ev) => store.ingest(ev));
  await until(() => files(qdir).length === 0);
  assert.deepEqual(messages(id), ['wamid.STOP1', 'wamid.STOP2'], 'stored at the next start');
  assert.deepEqual(files(qdir), []);
  await again.stop();
});

test('one app, one callback: a payload that names another running number of the same app is handed to that number', async () => {
  retire();
  const first = number('First', { metaId: F.PHONE_NUMBER_ID });
  const second = number('Second', { metaId: F.OTHER_NUMBER_ID });
  const qa = path.join(tmp, 'q-a');
  const qb = path.join(tmp, 'q-b');
  const evA = [];
  const evB = [];
  const ta = apiTransport({ number: first, base: g.base, now: () => T0 + H, queueDir: qa });
  const tb = apiTransport({ number: second, base: g.base, now: () => T0 + H, queueDir: qb });
  await ta.start(async (ev) => void evA.push(ev));
  await tb.start(async (ev) => void evB.push(ev));
  const who = F.customer(8);
  // The owner pasted the second number's callback into the app last: the first number's messages arrive there.
  await tb.hook().receive(F.inbound('text', { who, id: 'wamid.ROUTED1', numberId: F.PHONE_NUMBER_ID }));
  await until(() => evA.some((e) => e.type === 'message'));
  assert.deepEqual(evA.filter((e) => e.type === 'message').map((e) => e.message.externalId), ['wamid.ROUTED1'], 'events kept of the other number');
  assert.equal(evB.filter((e) => e.type === 'message').length, 0, 'none at the number whose callback it came to');
  await tb.hook().receive(F.inbound('text', { who, id: 'wamid.OWN1', numberId: F.OTHER_NUMBER_ID }));
  assert.deepEqual(evB.filter((e) => e.type === 'message').map((e) => e.message.externalId), ['wamid.OWN1'], 'its own still comes');
  await until(() => files(qa).length === 0 && files(qb).length === 0);
  assert.deepEqual([files(qa), files(qb)], [[], []], 'each queue file goes once stored');
  await ta.stop();
  await tb.stop();
});

test('a payload naming a running number of another app (another app secret) is not handed to it', async () => {
  retire();
  const other = number('Other app', { metaId: F.PHONE_NUMBER_ID, appSecret: ['another-app-', 'secret-made-up'].join('') });
  const here = number('Here', { metaId: F.OTHER_NUMBER_ID });
  const evO = [];
  const to = apiTransport({ number: other, base: g.base, now: () => T0 + H });
  const th = apiTransport({ number: here, base: g.base, now: () => T0 + H });
  await to.start(async (ev) => void evO.push(ev));
  await th.start(async () => {});
  await th.hook().receive(F.inbound('text', { who: F.customer(9), id: 'wamid.FOREIGN1', numberId: F.PHONE_NUMBER_ID }));
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(evO.filter((e) => e.type === 'message').length, 0, 'signed by this app only: not taken as the other app');
  await to.stop();
  await th.stop();
});

test('the retry timer connect: a store that fails is caught, nothing ends the process', async () => {
  retire();
  const id = number('Retry');
  const timers = [];
  const unhandled = [];
  const onUnhandled = (e) => unhandled.push(e);
  process.on('unhandledRejection', onUnhandled);
  try {
    let storeOk = true;
    const t = apiTransport({ number: id, base: g.base, fetch: () => Promise.reject(new TypeError('fetch failed')), now: () => T0, setTimer: (fn, ms) => (timers.push({ fn, ms }), timers.length), clearTimer: () => {} });
    await t.start(async () => {
      if (!storeOk) throw new Error('the store failed (disk full)');
    });
    assert.equal(t.status().state, 'retrying');
    storeOk = false;
    timers[0].fn(); // as the timer calls it: nobody awaits it
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(unhandled.length, 0, 'no unhandled rejection');
    assert.equal(t.status().state, 'retrying', 'and it goes on trying');
    assert.equal(timers.length, 2);
    await t.stop();
  } finally {
    process.off('unhandledRejection', onUnhandled);
  }
});
