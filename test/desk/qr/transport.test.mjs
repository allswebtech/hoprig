// The QR transport (src/desk/qr/transport.mjs) on a fake Baileys socket (fakebaileys.mjs) into a real store: the
// options it opens Baileys with, linking by QR and by code, every row of the close table, messages, groups, history,
// sends with replies only and the pace, the echo of a send, delivery marks, media, one socket per number, stop and
// logout. Made-up numbers and people only; nothing leaves the process.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hoprig-desk-qrt-')));
const home = path.join(tmp, 'home');
Object.assign(process.env, { HOME: home, USERPROFILE: home, HOPRIG_CONFIG_DIR: path.join(home, 'cfg'), HOPRIG_STATE_DIR: path.join(home, 'state') });
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

const { qrTransport, createTransport, STABLE_MS } = await import('../../../src/desk/qr/transport.mjs');
const { outId } = await import('../../../src/desk/qr/send.mjs');
const { makeOutbox, queueOut } = await import('../../../src/desk/outbox.mjs');
const { openStore, SYSTEM } = await import('../../../src/desk/store.mjs');
const { missingParts, SendError } = await import('../../../src/desk/transport.mjs');
const { linkAuthFile, linkLockFile, mediaDir } = await import('../../../src/desk/paths.mjs');
const { fakeBaileys, waText } = await import('./fakebaileys.mjs');

const MIN = 60 * 1000;
const tick = () => new Promise((r) => setImmediate(r));

function fakeTimers() {
  const due = [];
  return {
    due,
    setTimeout(fn, ms) {
      const h = { fn, ms, on: true };
      due.push(h);
      return h;
    },
    clearTimeout(h) {
      if (h) h.on = false;
    },
    setInterval(fn, ms) {
      return { fn, ms, on: true, every: true };
    },
    clearInterval() {},
    /** run the timeouts that are due now (in order) */
    async fire() {
      const now = due.splice(0).filter((h) => h.on);
      for (const h of now) await h.fn();
      await tick();
    },
  };
}

let made = 0;
async function setup({ linked = false, perHour, historyCap, lastIn, phoneTaken = false } = {}) {
  made += 1;
  const B = fakeBaileys();
  const s = openStore(path.join(tmp, `t${made}.sqlite`));
  if (phoneTaken) s.addNumber({ kind: 'api', label: 'Other', phone: '918880000001' });
  const n = s.addNumber({ kind: 'qr', label: 'Shop' });
  const clock = { t: Date.now() };
  const timers = fakeTimers();
  const events = [];
  const errors = [];
  const slept = [];
  const t = qrTransport({
    number: n, baileys: B, now: () => clock.t, sleep: async (ms) => slept.push(ms), timers, rand: () => 0,
    onError: (e) => errors.push(e), perHour, historyCap, lastIn,
  });
  await t.start(async (ev) => {
    events.push(ev);
    return s.ingest(ev);
  });
  const settle = async () => {
    await tick();
    await t.idle();
    await tick();
    await t.idle();
  };
  if (linked) {
    B.last.open();
    await settle();
  }
  const sys = s.view(SYSTEM);
  const state = () => sys.get('SELECT state FROM number WHERE id = ? AND id IN (SELECT id FROM seen)', n).state;
  return { B, s, n, t, clock, timers, events, errors, slept, settle, sys, state };
}
const types = (events) => events.map((e) => (e.type === 'link' ? `link:${e.state}` : e.type === 'ended' ? `ended:${e.reason}` : e.type));

test('keeps the contract, and opens Baileys with socket.mjs\'s options', async () => {
  const { B, t, n, s, errors } = await setup();
  assert.deepEqual(missingParts(t), []);
  assert.equal(t.kind, 'qr');
  const o = B.last.opts;
  assert.equal(o.markOnlineOnConnect, false);
  assert.deepEqual(o.browser, ['Mac OS', 'Desktop', '14.4.1']);
  assert.equal(o.syncFullHistory, true);
  assert.equal(o.persistAllMessageSecrets, false);
  assert.equal(typeof o.cachedGroupMetadata, 'function');
  assert.equal('version' in o, false, 'the WhatsApp version Baileys ships');
  assert.equal(B.latestCalls, 0, 'never fetchLatestWaWebVersion');
  assert.equal(o.shouldIgnoreJid('status@broadcast'), true);
  assert.equal(o.shouldIgnoreJid('100000000001@lid'), false);
  assert.deepEqual(B.authCalls, [{ dbPath: linkAuthFile(n), driver: 'node:sqlite' }]);
  if (process.platform !== 'win32') {
    assert.equal(fs.statSync(linkAuthFile(n)).mode & 0o777, 0o600);
    assert.equal(fs.statSync(path.dirname(linkAuthFile(n))).mode & 0o777, 0o700);
  }
  assert.ok(fs.existsSync(linkLockFile(n)), 'the lock is held');
  await t.stop();
  s.close();
  assert.deepEqual(errors, []);
});

test('link by QR: the QR goes out in a link event only, never into the store; scan, restart, open', async () => {
  const { B, t, n, s, events, settle, state, errors } = await setup();
  B.last.qr('2@made-up-qr-one');
  await settle();
  assert.equal(t.status().state, 'qr');
  assert.equal(state(), 'linking');
  assert.equal(events.find((e) => e.type === 'link' && e.state === 'qr').qr, '2@made-up-qr-one');
  B.last.open();
  B.last.close(515); // WhatsApp asks for a restart right after a new link
  await settle();
  assert.equal(B.sockets.length, 2, 'reconnected at once');
  B.last.open();
  await settle();
  assert.equal(t.status().state, 'open');
  assert.equal(t.status().phone, '918880000001');
  assert.equal(state(), 'open');
  const linked = events.filter((e) => e.type === 'linked').at(-1);
  assert.deepEqual(linked.self, { externalId: '900000000001@lid', phone: '918880000001', name: 'Test Shop' });
  await t.stop();
  s.close();
  for (const f of fs.readdirSync(tmp).filter((x) => x.startsWith(`t`))) {
    const bytes = fs.readFileSync(path.join(tmp, f));
    assert.ok(!bytes.includes('made-up-qr-one'), `the QR is not in ${f}`);
  }
  assert.deepEqual(errors, []);
  assert.equal(n.startsWith('n_'), true);
});

test('link by code: digits with the country code, the code in a link event, later QRs not handed on', async () => {
  const { B, t, s, events, settle, timers } = await setup();
  const p = t.pair('+91 99900-00001');
  B.last.qr(); // the socket is ready
  assert.deepEqual(await p, { code: 'ABCD1234' });
  assert.deepEqual(B.last.pairCalls, ['919990000001']);
  await settle();
  assert.equal(t.status().state, 'code');
  assert.equal(events.filter((e) => e.type === 'link' && e.state === 'code').length, 1);
  const qrs = events.filter((e) => e.state === 'qr').length;
  B.last.qr('2@another');
  await settle();
  assert.equal(events.filter((e) => e.state === 'qr').length, qrs, 'no QR while a code is shown');
  // the socket closes while the code is shown: the new socket asks for a new code by itself
  const first = B.last;
  B.last.close(408);
  await settle();
  await timers.fire();
  assert.notEqual(B.last, first, 'a new socket');
  B.last.qr();
  await settle();
  assert.deepEqual(B.last.pairCalls, ['919990000001']);
  assert.equal(first.pairCalls.length, 1, 'asked once on the first socket');
  assert.equal(t.status().state, 'code');
  await assert.rejects(t.pair('12'), (e) => e instanceof SendError && e.code === 'rejected');
  await t.stop();
  s.close();
});

test('the close table: 408 retries later with a retrying line, 401 ends and forgets the keys, the lock goes', async () => {
  const { B, t, n, s, events, timers, settle, state } = await setup({ linked: true });
  B.last.close(408);
  await settle();
  assert.equal(t.status().state, 'retrying');
  assert.equal(state(), 'retrying');
  assert.equal(B.sockets.length, 1, 'not at once');
  const wait = timers.due.find((h) => h.on && !h.every);
  assert.equal(wait.ms, 1000);
  await timers.fire();
  assert.equal(B.sockets.length, 2);
  B.last.open();
  await settle();
  assert.equal(state(), 'open');
  B.last.close(401);
  await settle();
  assert.deepEqual(types(events).slice(-1), ['ended:logged-out']);
  assert.equal(events.at(-1).relink, true);
  assert.equal(state(), 'relink');
  assert.equal(t.status().state, 'ended');
  assert.equal(fs.existsSync(linkAuthFile(n)), false, 'dead keys forgotten');
  assert.equal(fs.existsSync(linkLockFile(n)), false, 'the lock is given back');
  await assert.rejects(t.send({ thread: '100000000001@lid', kind: 'direct' }, { key: 'o_k1', body: 'x' }), (e) => e.code === 'not-linked');
  s.close();
});

test('the close table: 440 replaced, 403 banned, a code outside the table changed, 500 five times changed', async () => {
  for (const [code, reason, relink] of [[440, 'replaced', true], [403, 'banned', false], [499, 'changed', false]]) {
    const { B, s, events, settle, n } = await setup({ linked: true });
    B.last.close(code);
    await settle();
    assert.equal(events.at(-1).type, 'ended', String(code));
    assert.deepEqual([events.at(-1).reason, events.at(-1).code, events.at(-1).relink], [reason, code, relink]);
    assert.ok(fs.existsSync(linkAuthFile(n)), 'keys kept');
    assert.equal(B.sockets.length, 1, 'never reconnected');
    s.close();
  }
  const { B, s, events, timers, settle } = await setup({ linked: true });
  for (let i = 0; i < 5; i += 1) {
    B.last.close(500);
    await settle();
    await timers.fire();
  }
  assert.equal(events.at(-1).type, 'ended');
  assert.equal(events.at(-1).reason, 'changed');
  assert.equal(B.sockets.length, 5);
  s.close();
});

test('a login refused right after `open` still ends the link; a link that stayed open starts the counts again', async () => {
  const short = await setup({ linked: true });
  for (let i = 0; i < 5; i += 1) {
    short.B.last.open();
    short.B.last.close(500);
    await short.settle();
    await short.timers.fire();
  }
  assert.equal(short.t.status().reason, 'changed', 'the fifth in a row, though each said open first');
  assert.equal(short.B.sockets.length, 5);
  short.s.close();
  const long = await setup({ linked: true });
  for (let i = 0; i < 6; i += 1) {
    long.B.last.open();
    await long.settle();
    long.clock.t += STABLE_MS;
    long.B.last.close(500);
    await long.settle();
    await long.timers.fire();
  }
  assert.equal(long.t.status().state, 'connecting');
  assert.equal(long.B.sockets.length, 7);
  await long.t.stop();
  long.s.close();
});

test('a link not taken in 4 minutes ends; until then a closed QR socket comes back', async () => {
  const { B, t, s, events, timers, clock, settle } = await setup();
  B.last.qr();
  B.last.close(408); // the QRs ran out
  await settle();
  await timers.fire();
  assert.equal(B.sockets.length, 2);
  clock.t += 4 * MIN + 1;
  B.last.close(408);
  await settle();
  assert.equal(events.at(-1).type, 'ended');
  assert.equal(events.at(-1).relink, true);
  assert.equal(t.status().state, 'ended');
  s.close();
});

test('join: a link not taken ends at its 4 minutes by itself, with no close from WhatsApp; a taken one does not', async () => {
  const { B, t, s, events, timers, clock, settle } = await setup();
  B.last.qr();
  await settle();
  await timers.fire(); // before its time: nothing ends, the timer waits on
  assert.equal(t.status().state, 'qr');
  clock.t += 4 * MIN + 1;
  await timers.fire();
  await settle();
  assert.equal(events.at(-1).type, 'ended');
  assert.deepEqual([events.at(-1).reason, events.at(-1).relink], ['logged-out', true]);
  assert.equal(t.status().state, 'ended');
  s.close();
  const linked = await setup({ linked: true });
  linked.clock.t += 10 * MIN;
  await linked.timers.fire();
  await linked.settle();
  assert.equal(linked.t.status().state, 'open', 'a linked number is never ended by the link clock');
  linked.s.close();
});

test('messages in: a DM and a group message stored, the group fetched once for its name, own sends from the phone', async () => {
  const { B, t, s, sys, settle, errors } = await setup({ linked: true });
  const G = '120363000000000001@g.us';
  B.last.upsert([waText(1, 'namaste, rate kya hai?'), waText(2, 'kal milte hain', { group: G }), waText(3, 'aur ek', { group: G })]);
  await settle();
  const chats = sys.all('SELECT kind, thread, title, unread FROM chat WHERE number_id IN (SELECT id FROM seen) ORDER BY kind');
  assert.deepEqual(chats.map((c) => [c.kind, c.thread]), [['direct', '100000000001@lid'], ['group', G]]);
  assert.equal(chats[1].title, 'Fetched Group');
  assert.deepEqual(B.last.metaCalls, [G], 'one fetch for the group');
  const members = sys.get('SELECT count(*) c FROM group_member WHERE chat_id IN (SELECT id FROM chat WHERE number_id IN (SELECT id FROM seen))').c;
  assert.equal(members, 1);
  assert.equal(sys.get("SELECT phone FROM identity WHERE external_id = '100000000001@lid' AND number_id IN (SELECT id FROM seen)").phone, '919990000001');
  // a message the owner wrote on his phone: out, author phone
  B.last.upsert([{ key: { remoteJid: '100000000001@lid', fromMe: true, id: '3EB0PHONE1' }, messageTimestamp: Math.floor(Date.now() / 1000), message: { conversation: 'haan ji' } }], 'append');
  await settle();
  assert.equal(sys.get("SELECT author FROM message WHERE external_id = '3EB0PHONE1' AND chat_id IN (SELECT id FROM chat WHERE number_id IN (SELECT id FROM seen))").author, 'phone');
  // a duplicate (WhatsApp sends one again) is stored once
  const again = waText(1, 'dup', { id: '3ADUP00001' });
  B.last.upsert([again, again]);
  await settle();
  assert.equal(sys.get("SELECT count(*) c FROM message WHERE external_id = '3ADUP00001' AND chat_id IN (SELECT id FROM chat WHERE number_id IN (SELECT id FROM seen))").c, 1);
  await t.stop();
  s.close();
  assert.deepEqual(errors, []);
});

test('groups: all fetched at open, a new name, members added and removed, this number removed is left', async () => {
  const G = '120363000000000002@g.us';
  const { B, t, s, sys, settle, events, errors } = await setup();
  B.last.groupsAll = { [G]: { id: G, subject: 'Family Shop', owner: undefined, participants: [{ id: '100000000001@lid', phoneNumber: '919990000001@s.whatsapp.net' }, { id: '100000000002@lid' }] } };
  B.last.open();
  await settle();
  const chat = () => sys.get('SELECT id, title, left_at FROM chat WHERE thread = ? AND number_id IN (SELECT id FROM seen)', G);
  const count = () => sys.get('SELECT count(*) c FROM group_member WHERE chat_id = ? AND chat_id IN (SELECT id FROM chat WHERE number_id IN (SELECT id FROM seen))', chat().id).c;
  assert.equal(chat().title, 'Family Shop');
  assert.equal(count(), 2);
  assert.ok(await B.last.opts.cachedGroupMetadata(G), 'sends read the members from the cache');
  B.last.emit('groups.update', [{ id: G, subject: 'Family Shop 2' }]);
  B.last.emit('group-participants.update', { id: G, author: '100000000001@lid', participants: [{ id: '100000000003@lid' }], action: 'add' });
  await settle();
  assert.equal(chat().title, 'Family Shop 2');
  assert.equal(count(), 3);
  B.last.emit('group-participants.update', { id: G, author: '100000000001@lid', participants: [{ id: '100000000002@lid' }], action: 'remove' });
  await settle();
  assert.equal(count(), 2);
  B.last.emit('group-participants.update', { id: G, author: '100000000001@lid', participants: [{ id: '900000000001@lid' }], action: 'remove' });
  await settle();
  assert.ok(chat().left_at, 'this number left the group');
  assert.equal(events.at(-1).left, true);
  B.last.emit('groups.upsert', [{ id: '120363000000000003@g.us', subject: 'New Group', participants: [{ id: '100000000004@lid' }] }]);
  await settle();
  assert.equal(sys.get("SELECT title FROM chat WHERE thread = '120363000000000003@g.us' AND number_id IN (SELECT id FROM seen)").title, 'New Group');
  await t.stop();
  s.close();
  assert.deepEqual(errors, []);
});

test('history: 20,000 earlier messages in batches of 1,000, stored as history, done once; memory measured', async () => {
  const { B, t, s, sys, settle, events, errors } = await setup({ linked: true });
  const base = Math.floor(Date.now() / 1000) - 3 * 24 * 3600;
  const G = '120363000000000005@g.us';
  const chunk = (from, n) => Array.from({ length: n }, (_, k) => {
    const i = from + k;
    const who = (i % 50) + 1;
    return i % 10 === 0 ? waText(who, `group earlier ${i}`, { group: G, at: base + i, id: `3AH${String(i).padStart(9, '0')}` }) : waText(who, `earlier message ${i}`, { at: base + i, id: `3AH${String(i).padStart(9, '0')}` });
  });
  global.gc?.();
  const before = process.memoryUsage().rss;
  let peak = before;
  for (let c = 0; c < 4; c += 1) {
    B.last.emit('messaging-history.set', {
      chats: c === 0 ? [{ id: G, name: 'Old Group' }] : [],
      contacts: c === 0 ? [{ id: '100000000007@lid', phoneNumber: '919990000007@s.whatsapp.net', notify: 'Seven' }] : [],
      messages: chunk(c * 5000, 5000),
      syncType: 2,
      progress: c === 3 ? 100 : (c + 1) * 25,
    });
    await settle();
    peak = Math.max(peak, process.memoryUsage().rss);
  }
  global.gc?.();
  const after = process.memoryUsage().rss;
  const mb = (x) => Math.round(x / 1024 / 1024);
  test.diagnostic?.(`history import of 20000: rss before ${mb(before)} MB, peak ${mb(peak)} MB, after ${mb(after)} MB`);
  console.log(`DESK-QR-MEMORY history 20000: rss before ${mb(before)} MB, peak ${mb(peak)} MB, after ${mb(after)} MB`);
  const hist = events.filter((e) => e.type === 'history');
  assert.equal(hist.length, 20);
  assert.ok(hist.every((e) => e.items.length === 1000));
  assert.deepEqual(hist.map((e) => e.batch.done), [...Array(19).fill(false), true]);
  assert.equal(hist.at(-1).batch.total, 20000);
  assert.equal(sys.get('SELECT count(*) c FROM message WHERE history = 1 AND chat_id IN (SELECT id FROM chat WHERE number_id IN (SELECT id FROM seen))').c, 20000);
  assert.equal(sys.get('SELECT coalesce(sum(unread), 0) u FROM chat WHERE number_id IN (SELECT id FROM seen)').u, 0, 'history makes nothing unread');
  assert.equal(sys.get('SELECT count(*) c FROM chat WHERE last_in IS NOT NULL AND number_id IN (SELECT id FROM seen)').c, 0, 'and opens no window');
  assert.equal(sys.get('SELECT title FROM chat WHERE thread = ? AND number_id IN (SELECT id FROM seen)', G).title, 'Old Group');
  assert.equal(sys.get("SELECT name FROM identity WHERE external_id = '100000000007@lid' AND number_id IN (SELECT id FROM seen)").name, 'Test Person 7', 'pushName first');
  assert.equal(t.historyLeft(), 0);
  assert.ok(peak - before < 400 * 1024 * 1024, 'the import stays under 400 MB more');
  await t.stop();
  s.close();
  assert.deepEqual(errors, []);
});

test('history: at most the cap a link, the rest counted; messaging-history.status closes it', async () => {
  const { B, t, s, settle, events } = await setup({ linked: true, historyCap: 30 });
  const at = Math.floor(Date.now() / 1000) - 3600;
  B.last.emit('messaging-history.set', { chats: [], contacts: [], messages: Array.from({ length: 50 }, (_, i) => waText(1, `m${i}`, { at, id: `3ACAP${String(i).padStart(5, '0')}` })), progress: 40 });
  await settle();
  B.last.emit('messaging-history.status', { syncType: 2, status: 'complete', explicit: true });
  await settle();
  const hist = events.filter((e) => e.type === 'history');
  assert.equal(hist.reduce((a, e) => a + e.items.length, 0), 30);
  assert.equal(t.historyLeft(), 20);
  assert.equal(hist.at(-1).batch.done, true);
  assert.equal(hist.at(-1).items.length, 0);
  B.last.emit('messaging-history.status', { syncType: 2, status: 'complete', explicit: true });
  await settle();
  assert.equal(events.filter((e) => e.type === 'history').length, hist.length, 'done once');
  await t.stop();
  s.close();
});

test('send: replies only, typing first, the id from the key, one send per key, the echo and the outbox row as one', async () => {
  const { B, t, s, n, settle, slept, clock, errors } = await setup({ linked: true });
  const chat = { thread: '100000000001@lid', kind: 'direct' };
  await assert.rejects(t.send(chat, { key: 'o_first01', body: 'hello' }), (e) => e.code === 'replies-only', 'never a first message');
  B.last.upsert([waText(1, 'rate list bhejo', { at: Math.floor(clock.t / 1000) })]);
  await settle();
  const r = await t.send(chat, { key: 'o_key0001', body: 'Rates are in the list' });
  assert.equal(r.externalId, outId(n, 'o_key0001'));
  assert.deepEqual(B.last.presences, [['composing', chat.thread], ['paused', chat.thread]]);
  assert.deepEqual(slept, [800], 'a person: typing under 1.5 s');
  assert.deepEqual(B.last.sent.map((x) => [x.jid, x.content.text, x.options.messageId]), [[chat.thread, 'Rates are in the list', r.externalId]]);
  const again = await t.send(chat, { key: 'o_key0001', body: 'Rates are in the list' });
  assert.equal(again.externalId, r.externalId);
  assert.equal(B.last.sent.length, 1, 'the same key never sends twice');
  // past 24 hours of his last message: refused again
  clock.t += 24 * 60 * MIN + 1000;
  await assert.rejects(t.send(chat, { key: 'o_key0002', body: 'late' }), (e) => e.code === 'replies-only');
  await t.stop();
  s.close();
  assert.deepEqual(errors, []);
});

test('send: a rule waits 2 to 5 s, never writes in a group, and meets its hourly cap; a person may write in a group', async () => {
  const { B, t, s, settle, slept, clock } = await setup({ linked: true, perHour: { rule: 2, all: 3 } });
  const G = '120363000000000001@g.us';
  B.last.upsert([waText(1, 'hi', { at: Math.floor(clock.t / 1000) }), waText(2, 'hello all', { group: G, at: Math.floor(clock.t / 1000) })]);
  await settle();
  const dm = { thread: '100000000001@lid', kind: 'direct' };
  await assert.rejects(t.send({ thread: G, kind: 'group' }, { key: 'o_g1', body: 'auto' }, { author: 'rule' }), (e) => e.code === 'rejected');
  await t.send(dm, { key: 'o_r1', body: 'one' }, { author: 'rule' });
  assert.equal(slept.at(-1), 2000);
  await t.send(dm, { key: 'o_r2', body: 'two' }, { author: 'rule' });
  await assert.rejects(t.send(dm, { key: 'o_r3', body: 'three' }, { author: 'rule' }), (e) => e.code === 'pace' && e.retry === true);
  await t.send({ thread: G, kind: 'group' }, { key: 'o_p1', body: 'main aa raha hoon' });
  await assert.rejects(t.send(dm, { key: 'o_p2', body: 'four' }), (e) => e.code === 'pace', 'three in all');
  clock.t += 61 * MIN;
  assert.ok((await t.send(dm, { key: 'o_r4', body: 'later' }, { author: 'rule' })).externalId, 'the hour passed, his message is still within 24 hours');
  await t.stop();
  s.close();
});

test('send: the store says when he last wrote (after a restart), a file from the media folder, a template refused, failures mapped', async () => {
  const lastIn = async (thread) => (thread === '100000000001@lid' ? Date.now() - 60 * MIN : null);
  const { B, t, s } = await setup({ linked: true, lastIn });
  const dm = { thread: '100000000001@lid', kind: 'direct' };
  fs.mkdirSync(mediaDir(), { recursive: true });
  const pic = path.join(mediaDir(), 'p1.jpg');
  fs.writeFileSync(pic, 'made-up picture');
  await t.send(dm, { key: 'o_m1', body: 'yeh dekho', media: { path: pic, type: 'image/jpeg' } });
  assert.equal(B.last.sent.at(-1).content.caption, 'yeh dekho');
  await assert.rejects(t.send(dm, { key: 'o_t1', template: { name: 'hello_world', language: 'en_US', params: [] } }), (e) => e.code === 'rejected');
  B.last.failNext = Object.assign(new Error('timed out'), { output: { statusCode: 408 } });
  await assert.rejects(t.send(dm, { key: 'o_n1', body: 'x' }), (e) => e.code === 'network' && e.retry);
  const ok = await t.send(dm, { key: 'o_n1', body: 'x' });
  assert.ok(ok.externalId, 'a retry of the same key after a failure sends');
  await t.stop();
  s.close();
});

test('delivery marks: sent, delivered, read; never back', async () => {
  const { B, t, s, sys, settle, clock } = await setup({ linked: true });
  B.last.upsert([waText(1, 'hi', { at: Math.floor(clock.t / 1000) })]);
  await settle();
  const { externalId } = await t.send({ thread: '100000000001@lid', kind: 'direct' }, { key: 'o_s1', body: 'hello' });
  await settle();
  const st = () => sys.get('SELECT status FROM message WHERE external_id = ? AND chat_id IN (SELECT id FROM chat WHERE number_id IN (SELECT id FROM seen))', externalId).status;
  const key = { remoteJid: '919990000001@s.whatsapp.net', fromMe: true, id: externalId };
  B.last.emit('messages.update', [{ key, update: { status: 3 } }]);
  await settle();
  assert.equal(st(), 'delivered', 'found by the thread the send used, though the mark names the phone');
  B.last.emit('messages.update', [{ key, update: { status: 4 } }, { key, update: { status: 2 } }, { key: { ...key, fromMe: false }, update: { status: 0 } }]);
  await settle();
  assert.equal(st(), 'read');
  await t.stop();
  s.close();
});

test('media of a message: fetched by its ref, refused past the limit', async () => {
  const { B, t, s, sys, settle } = await setup({ linked: true });
  B.last.upsert([{ key: { remoteJid: '100000000001@lid', fromMe: false, id: '3AIMG00001' }, messageTimestamp: Math.floor(Date.now() / 1000), message: { imageMessage: { mimetype: 'image/jpeg', fileLength: 13, directPath: '/v/x', mediaKey: Buffer.alloc(32, 7) } } }]);
  await settle();
  const m = JSON.parse(sys.get("SELECT media FROM message WHERE external_id = '3AIMG00001' AND chat_id IN (SELECT id FROM chat WHERE number_id IN (SELECT id FROM seen))").media);
  B.media.set('3AIMG00001', Buffer.from('made-up image'));
  const got = await t.media(m.ref, { maxBytes: 1000 });
  assert.deepEqual([got.type, got.bytes.toString()], ['image/jpeg', 'made-up image']);
  await assert.rejects(t.media(m.ref, { maxBytes: 5 }), (e) => e.code === 'too-big');
  B.media.set('3AIMG00001', Buffer.alloc(5000));
  await assert.rejects(t.media(m.ref, { maxBytes: 1000 }), (e) => e.code === 'too-big', 'a size that lied is caught while reading');
  await assert.rejects(t.media('m1.nonsense', {}), (e) => e.code === 'rejected');
  await t.stop();
  s.close();
});

test('one socket per number: a second transport is refused while the first runs; stop gives the lock back', async () => {
  const { B, t, n, s } = await setup({ linked: true });
  const other = qrTransport({ number: n, baileys: B, timers: fakeTimers(), sleep: async () => {} });
  await assert.rejects(other.start(async () => {}), /another Desk process holds this number/);
  await t.stop();
  assert.equal(t.status().state, 'off');
  assert.equal(B.sockets[0].ended, true);
  assert.equal(fs.existsSync(linkLockFile(n)), false);
  await other.start(async () => {});
  assert.equal(B.sockets.length, 2);
  await other.stop();
  s.close();
});

test('a phone another number of Inbox has: the store refuses the link and the transport logs it out', async () => {
  const { B, t, n, s, settle, state, events } = await setup({ phoneTaken: true });
  B.last.open();
  await settle();
  assert.equal(state(), 'ended');
  assert.equal(B.sockets[0].loggedOut, true);
  assert.equal(fs.existsSync(linkAuthFile(n)), false, 'the logged-out device\'s keys are forgotten');
  assert.equal(t.status().state, 'ended');
  assert.equal(events.filter((e) => e.type === 'ended').length, 0, 'the store already said why');
  s.close();
});

test('Link again by another phone (QR or code): the store ends it, WhatsApp logs that device out, nothing of that phone is stored', async () => {
  const { B, t, n, s, sys, settle, state, events } = await setup({ linked: true });
  const restart = () => t.start(async (ev) => {
    events.push(ev);
    return s.ingest(ev);
  });
  B.last.upsert([waText(1, 'a customer of the shop')]);
  await settle();
  B.last.close(401); // the phone removed the linked device
  await settle();
  assert.equal(state(), 'relink');
  const OF_N = 'IN (SELECT id FROM chat WHERE number_id IN (SELECT id FROM seen))';
  const counts = () => [
    'SELECT count(*) AS c FROM chat WHERE number_id IN (SELECT id FROM seen)',
    `SELECT count(*) AS c FROM contact WHERE id IN (SELECT contact_id FROM chat WHERE id ${OF_N})`,
    `SELECT count(*) AS c FROM message WHERE chat_id ${OF_N}`,
    `SELECT count(*) AS c FROM group_member WHERE chat_id ${OF_N}`,
    'SELECT count(*) AS c FROM identity WHERE number_id IN (SELECT id FROM seen)',
  ].map((q) => sys.get(q).c);
  const before = counts();
  const other = { id: '918880000002:3@s.whatsapp.net', lid: '900000000002:3@lid', name: 'Personal' };
  const G = '120363000000000009@g.us';
  const otherPhone = async (sock) => {
    sock.groupsAll = { [G]: { id: G, subject: 'Private Family', participants: [{ id: '100000000007@lid' }] } };
    sock.open(other);
    // what WhatsApp sends right behind the link: a message, the history, a group
    sock.upsert([waText(7, 'private words of the other phone')]);
    sock.emit('messaging-history.set', { chats: [], contacts: [], messages: [waText(8, 'earlier private words', { at: Math.floor(Date.now() / 1000) - 3600 })], progress: 100 });
    sock.emit('groups.upsert', [{ id: '120363000000000010@g.us', subject: 'Another Private Group', participants: [{ id: '100000000008@lid' }] }]);
    await settle();
    await settle();
  };
  const ended = () => sys.all("SELECT detail FROM event WHERE kind = 'ended' AND number_id = ? AND number_id IN (SELECT id FROM seen)", n).map((e) => JSON.parse(e.detail).reason).filter((r) => r === 'other-phone').length;

  // by QR
  await restart();
  B.last.qr();
  await settle();
  await otherPhone(B.last);
  assert.equal(state(), 'ended');
  assert.equal(B.last.loggedOut, true, 'WhatsApp forgets the other phone\'s new device');
  assert.deepEqual(t.status().state, 'ended');
  assert.equal(t.status().reason, 'other-phone');
  assert.deepEqual(counts(), before, 'no chat, contact, message or group member of the other phone');
  assert.equal(sys.get("SELECT count(*) AS c FROM chat WHERE (title LIKE '%Private%' OR thread LIKE '%0007@lid' OR thread LIKE '%0008@lid') AND number_id IN (SELECT id FROM seen)").c, 0);
  assert.equal(sys.get('SELECT phone FROM number WHERE id = ? AND id IN (SELECT id FROM seen)', n).phone, '918880000001', 'the number keeps its own phone');
  assert.equal(ended(), 1);

  // by the pairing code (the code asked for the number's own phone; another phone's link is refused the same way)
  await restart();
  const p = t.pair('918880000001');
  B.last.qr();
  await p;
  await otherPhone(B.last);
  assert.equal(state(), 'ended');
  assert.equal(B.last.loggedOut, true);
  assert.deepEqual(counts(), before);
  assert.equal(ended(), 2);

  // its own phone links it again, and what comes then is stored
  await restart();
  B.last.qr();
  B.last.open();
  B.last.upsert([waText(2, 'a new message to the shop')]);
  await settle();
  assert.equal(state(), 'open');
  assert.equal(B.last.loggedOut, false);
  assert.equal(counts()[2], before[2] + 1, 'its own messages are stored again');
  await t.stop();
  s.close();
});

test('logout (Unlink): WhatsApp forgets the device, the socket and the lock go, no reconnect', async () => {
  const { B, t, n, s, settle } = await setup({ linked: true });
  await t.logout();
  await settle();
  assert.equal(B.sockets[0].loggedOut, true);
  assert.equal(B.sockets.length, 1);
  assert.equal(t.status().state, 'ended');
  assert.equal(fs.existsSync(linkLockFile(n)), false);
  s.close();
});

test('Link again after an end starts clean: QR events shown again, the close counts from zero', async () => {
  const { B, t, s, events, timers, clock, settle } = await setup();
  const p = t.pair('919990000001');
  B.last.qr();
  await p;
  clock.t += 4 * MIN + 1;
  B.last.close(408); // the code was not entered in time
  await settle();
  assert.equal(t.status().state, 'ended');
  await t.start(async (ev) => {
    events.push(ev);
    return s.ingest(ev);
  });
  B.last.qr('2@made-up-qr-again');
  await settle();
  assert.equal(events.at(-1).qr, '2@made-up-qr-again', 'the QR is shown: no code is asked any more');
  B.last.open();
  await settle();
  for (let i = 0; i < 4; i += 1) {
    B.last.close(500);
    await settle();
    await timers.fire();
  }
  assert.equal(t.status().state, 'connecting', 'four counted closes do not end it');
  await t.stop();
  s.close();
});

test('createTransport: the entry Inbox loads; with the store a send knows his last message after a restart', async () => {
  const B = fakeBaileys();
  const s = openStore(path.join(tmp, 'entry.sqlite'));
  const n = s.addNumber({ kind: 'qr', label: 'Shop' });
  assert.throws(() => createTransport({ number: n, kind: 'api' }), /QR numbers only/);
  // he wrote an hour ago, before this process started: the store has it, the new transport's memory does not
  const first = createTransport({ number: n, kind: 'qr', store: s, baileys: B, timers: fakeTimers(), sleep: async () => {} });
  assert.deepEqual(missingParts(first), []);
  await first.start((ev) => s.ingest(ev));
  B.last.open();
  B.last.upsert([waText(1, 'hello', { at: Math.floor(Date.now() / 1000) - 3600 })]);
  await tick();
  await first.idle();
  await first.stop();
  const t = createTransport({ number: n, kind: 'qr', store: s, baileys: B, timers: fakeTimers(), sleep: async () => {} });
  await t.start((ev) => s.ingest(ev));
  B.last.open();
  await tick();
  await t.idle();
  assert.ok((await t.send({ thread: '100000000001@lid', kind: 'direct' }, { key: 'o_after1', body: 'ji' })).externalId);
  const bare = createTransport({ number: n, kind: 'qr', baileys: B, timers: fakeTimers(), sleep: async () => {} });
  await t.stop();
  await bare.start((ev) => s.ingest(ev));
  B.last.open();
  await tick();
  await assert.rejects(bare.send({ thread: '100000000001@lid', kind: 'direct' }, { key: 'o_after2', body: 'ji' }), (e) => e.code === 'replies-only', 'without the store only its own memory');
  await bare.stop();
  s.close();
});

test('with the outbox (src/desk/outbox.mjs): a queued reply is sent once, the echo and the row are one message by its author', async () => {
  const { B, t, s, n, sys, settle, clock, errors } = await setup({ linked: true });
  B.last.upsert([waText(1, 'rate list?', { at: Math.floor(clock.t / 1000) })]);
  await settle();
  const c = sys.get("SELECT id FROM chat WHERE thread = '100000000001@lid' AND number_id IN (SELECT id FROM seen)");
  const outbox = makeOutbox({ store: s, transports: new Map([[n, t]]), now: () => clock.t, tick: 0 });
  for (const key of ['o_box00001', 'o_box00002']) queueOut(sys, { key, chat: c.id, number: n, author: 'person', authorId: 'owner', body: `Rates are in the list (${key})`, at: clock.t });
  await outbox.runOnce();
  await settle(); // the echoes come on the next tick: after the outbox wrote its rows
  queueOut(sys, { key: 'o_box00001', chat: c.id, number: n, author: 'person', authorId: 'owner', body: 'again', at: clock.t });
  await outbox.runOnce();
  await settle();
  const out = sys.all("SELECT author, author_id, external_id, status FROM message WHERE direction = 'out' AND chat_id = ? AND chat_id IN (SELECT id FROM chat WHERE number_id IN (SELECT id FROM seen)) ORDER BY external_id", c.id);
  assert.deepEqual(out.map((r) => [r.author, r.author_id]), [['person', 'owner'], ['person', 'owner']]);
  assert.deepEqual(out.map((r) => r.external_id).sort(), [outId(n, 'o_box00001'), outId(n, 'o_box00002')].sort());
  assert.equal(B.last.sent.length, 2, 'each key sent once');
  // the echo first: a send whose echo is stored before the outbox writes its row
  queueOut(sys, { key: 'o_box00003', chat: c.id, number: n, author: 'person', authorId: 'owner', body: 'echo first', at: clock.t });
  const realSend = t.send;
  t.send = async (...a) => {
    const r = await realSend(...a);
    await settle(); // the echo is in the store now
    assert.equal(sys.get('SELECT author FROM message WHERE external_id = ? AND chat_id IN (SELECT id FROM chat WHERE number_id IN (SELECT id FROM seen))', r.externalId).author, 'phone');
    return r;
  };
  await outbox.runOnce();
  t.send = realSend;
  const row = sys.all('SELECT author, author_id FROM message WHERE external_id = ? AND chat_id IN (SELECT id FROM chat WHERE number_id IN (SELECT id FROM seen))', outId(n, 'o_box00003'));
  assert.deepEqual(row.map((r) => [r.author, r.author_id]), [['person', 'owner']], 'one row, taken over by its author');
  outbox.stop();
  await t.stop();
  s.close();
  assert.deepEqual(errors, []);
});

test('send: a first message only by a person\'s press, only to one who never wrote', async () => {
  const { B, t, s } = await setup({ linked: true });
  const chat = { thread: '919990000077@s.whatsapp.net', kind: 'direct' };
  await assert.rejects(t.send(chat, { key: 'o_rule001', body: 'hi' }, { author: 'rule', first: true }), (e) => e.code === 'replies-only', 'never a rule');
  await assert.rejects(t.send({ ...chat, kind: 'group' }, { key: 'o_group01', body: 'hi' }, { author: 'person', first: true }), (e) => e.code === 'replies-only');
  const sent = await t.send(chat, { key: 'o_first77', body: 'hi' }, { author: 'person', first: true });
  assert.deepEqual(B.last.sent.map((x) => [x.jid, x.options.messageId]), [[chat.thread, sent.externalId]]);
  await t.stop();
  s.close();
});
