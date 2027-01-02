// The API transport (src/desk/api/transport.mjs): one WhatsApp Cloud API number keeping Desk's transport contract,
// against a fake Graph on 127.0.0.1 and into a real store. The binding rules first: outside the 24-hour window only an
// approved template goes out; the approved text goes out byte for byte; the same outbox key never sends twice; error
// 190 marks the number "needs a new token". All values are made up; the store lives in a temporary home.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hd2t-')));
const home = path.join(tmp, 'h');
Object.assign(process.env, { HOME: home, USERPROFILE: home, HOPRIG_CONFIG_DIR: path.join(home, 'c'), HOPRIG_STATE_DIR: path.join(home, 's') });

const { apiTransport } = await import('../../../src/desk/api/transport.mjs');
const K = await import('../../../src/desk/api/keys.mjs');
const T = await import('../../../src/desk/transport.mjs');
const S = await import('../../../src/desk/store.mjs');
const P = await import('../../../src/desk/paths.mjs');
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
const T0 = 1766307600 * 1000; // the fixtures' message time
const keys = (number) => K.writeApiKeys(number, { token: F.TOKEN, appSecret: F.APP_SECRET, verifyToken: F.VERIFY_TOKEN, phoneNumberId: F.PHONE_NUMBER_ID, businessId: F.WABA_ID, tokenEnds: null });
const sys = store.view(S.SYSTEM);
const messages = (number) => sys.all('SELECT message.external_id AS id, message.kind, message.body, message.status, chat.thread FROM message JOIN chat ON chat.id = message.chat_id WHERE chat.number_id = ? AND chat.number_id IN (SELECT id FROM seen) ORDER BY message.at, message.rowid', number);

/** A started transport of a new store number, at a clock the test moves. */
// One phone and one Meta number id belong to one live number in the store: each test retires the numbers before it.
const retire = () => sys.run('UPDATE number SET removed_at = ? WHERE removed_at IS NULL AND id IN (SELECT id FROM seen)', Date.now());
async function started({ clock = { now: T0 + H }, ingest = true, ...opts } = {}) {
  retire();
  const n = store.addNumber({ kind: 'api', label: 'Shop API' });
  const number = typeof n === 'string' ? n : n.id;
  keys(number);
  const events = [];
  const t = apiTransport({ number, base: g.base, now: () => clock.now, ...opts });
  await t.start(async (ev) => {
    events.push(ev);
    if (ingest) store.ingest(ev);
  });
  return { t, number, events, clock };
}
const sendsBefore = () => g.sends().length;

test('api transport: keeps the contract; start checks the number with Meta and says linked with its phone and name', async () => {
  const { t, number, events } = await started();
  assert.deepEqual(T.missingParts(t), []);
  assert.equal(t.kind, 'api');
  const linked = events.find((e) => e.type === 'linked');
  assert.deepEqual([linked.self.externalId, linked.phone, linked.name], [F.PHONE_NUMBER_ID, '15550783881', 'Test Shop']);
  assert.equal(t.status().state, 'open');
  assert.equal(t.status().phone, '15550783881');
  assert.equal(sys.get('SELECT state FROM number WHERE id = ? AND id IN (SELECT id FROM seen)', number).state, 'open');
  for (const e of events) T.checkEvent(e);
  await t.stop();
  assert.equal(t.status().state, 'off');
});

test('api transport: messages in reach the store in order, once; statuses mark the message this number sent', async () => {
  const { t, number, events } = await started();
  const who = F.customer(1);
  await t.receive(F.inbound('text', { who, id: 'wamid.IN1' }));
  await t.receive(F.inbound('image', { who, id: 'wamid.IN2' }));
  await t.receive(F.inbound('text', { who, id: 'wamid.IN1' })); // Meta's retry
  await t.receive(F.inbound('contacts', { who, id: 'wamid.IN3' }));
  assert.deepEqual(messages(number).map((m) => [m.id, m.kind]), [['wamid.IN1', 'text'], ['wamid.IN2', 'image'], ['wamid.IN3', 'contact']]);
  assert.equal(events.filter((e) => e.type === 'message').length, 3);
  const { externalId } = await t.send({ thread: who.userId, kind: 'direct' }, { key: 'o-1', body: 'Yes, in blue too.' });
  // the store's outbox writer (the routes and the rules) keeps the sent message; here the test does it as the writer would
  const chat = sys.get('SELECT id FROM chat WHERE number_id = ? AND thread = ? AND number_id IN (SELECT id FROM seen)', number, who.userId);
  sys.run("INSERT INTO message (id, chat_id, direction, author, external_id, kind, body, status, history, at) SELECT ?, ?, 'out', 'person', ?, 'text', ?, 'sent', 0, ? WHERE ? IN (SELECT id FROM chat WHERE number_id IN (SELECT id FROM seen))", S.newId('m'), chat.id, externalId, 'Yes, in blue too.', T0 + 2 * H, chat.id);
  // Meta's status names the phone only (an older payload): the transport knows the thread it sent to
  const st = F.status(externalId, 'delivered');
  delete st.entry[0].changes[0].value.statuses[0].recipient_user_id;
  await t.receive(st);
  await t.receive(F.status(externalId, 'read'));
  await t.receive(F.status(externalId, 'read'));
  assert.equal(messages(number).find((m) => m.id === externalId).status, 'read');
  assert.deepEqual(events.filter((e) => e.type === 'status').map((e) => [e.thread, e.status]), [[who.userId, 'delivered'], [who.userId, 'read']]);
  await t.stop();
});

test('api transport: inside the window the approved text goes out byte for byte, once per outbox key', async () => {
  const { t } = await started();
  const who = F.customer(1);
  await t.receive(F.inbound('text', { who, id: 'wamid.W1' }));
  const approved = 'Price list :smile: is *100* {{emoji:wave}} **now**\n  two spaces\u00a0and a no-break space';
  const before = sendsBefore();
  const a = await t.send({ thread: who.userId, kind: 'direct' }, { key: 'o-byte', body: approved, replyTo: 'wamid.W1' });
  const b = await t.send({ thread: who.userId, kind: 'direct' }, { key: 'o-byte', body: approved });
  assert.equal(a.externalId, b.externalId);
  const sent = g.sends().slice(before);
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0].body, { messaging_product: 'whatsapp', recipient_type: 'individual', to: who.phone, type: 'text', text: { preview_url: false, body: approved }, context: { message_id: 'wamid.W1' } });
  assert.equal(sent[0].path, `/v27.0/${F.PHONE_NUMBER_ID}/messages`);
  await t.stop();
});

test('api transport: outside the window a text is refused before Meta is called; an approved template goes out', async () => {
  const clock = { now: T0 + 30 * H };
  const { t } = await started({ clock });
  const who = F.customer(4);
  await t.receive(F.inbound('text', { who, id: 'wamid.OLD1', at: T0 / 1000 }));
  const before = sendsBefore();
  await assert.rejects(t.send({ thread: who.userId, kind: 'direct' }, { key: 'o-late', body: 'hello again' }), (e) => e instanceof T.SendError && e.code === 'window-closed' && e.retry === false);
  assert.equal(g.sends().length, before);
  const r = await t.send({ thread: who.userId, kind: 'direct' }, { key: 'o-tpl', template: { name: 'order_ready', language: 'en', params: ['Ravi', 'A-12'] } });
  assert.match(r.externalId, /^wamid\./);
  const sent = g.sends().at(-1).body;
  assert.deepEqual(sent.template, { name: 'order_ready', language: { code: 'en' }, components: [{ type: 'body', parameters: [{ type: 'text', text: 'Ravi' }, { type: 'text', text: 'A-12' }] }] });
  // not approved, unknown, or the wrong count of values: refused, nothing sent
  for (const tpl of [{ name: 'still_pending', language: 'en', params: [] }, { name: 'no_such', language: 'en', params: [] }, { name: 'order_ready', language: 'hi', params: ['a', 'b'] }, { name: 'order_ready', language: 'en', params: ['a'] }, { name: 'with_picture', language: 'en', params: [] }]) {
    const n = g.sends().length;
    await assert.rejects(t.send({ thread: who.userId, kind: 'direct' }, { key: `o-${tpl.name}-${tpl.params.length}-${tpl.language}`, template: tpl }), (e) => e.code === 'rejected', JSON.stringify(tpl));
    assert.equal(g.sends().length, n);
  }
  await t.stop();
});

test('api transport: the window is read from the store when the caller gives it, and from no message at all it is closed', async () => {
  const clock = { now: T0 + H };
  const lastIn = new Map([['IN.1', T0]]);
  const { t } = await started({ clock, lastInbound: async (thread) => lastIn.get(thread) ?? null });
  assert.equal(await t.send({ thread: 'IN.1', kind: 'direct' }, { key: 'o-li1', body: 'hi' }).then(() => 'sent'), 'sent');
  await assert.rejects(t.send({ thread: 'IN.2', kind: 'direct' }, { key: 'o-li2', body: 'hi' }), (e) => e.code === 'window-closed');
  clock.now = T0 + 24 * H;
  await assert.rejects(t.send({ thread: 'IN.1', kind: 'direct' }, { key: 'o-li3', body: 'hi' }), (e) => e.code === 'window-closed');
  await t.stop();
});

test('api transport: a username user without a phone is sent to by his user id; a group or a too long text is refused', async () => {
  const { t } = await started();
  const who = F.customer(5, { username: true });
  await t.receive(F.inbound('text', { who, id: 'wamid.U1' }));
  await t.send({ thread: who.userId, kind: 'direct' }, { key: 'o-u1', body: 'hi' });
  const body = g.sends().at(-1).body;
  assert.equal(body.recipient, who.userId);
  assert.equal(body.to, undefined);
  await assert.rejects(t.send({ thread: '120363000000001@g.us', kind: 'group' }, { key: 'o-g', body: 'hi' }), (e) => e.code === 'rejected');
  await assert.rejects(t.send({ thread: who.userId, kind: 'direct' }, { key: 'o-long', body: 'x'.repeat(4097) }), (e) => e.code === 'too-big');
  await t.send({ thread: who.userId, kind: 'direct' }, { key: 'o-4096', body: 'x'.repeat(4096) });
  await t.stop();
});

test('api transport: Meta refusals become the contract errors; 190 ends the number as needs a new token', async () => {
  const { t, number, events } = await started();
  const who = F.customer(6);
  await t.receive(F.inbound('text', { who, id: 'wamid.E1' }));
  const to = { thread: who.userId, kind: 'direct' };
  for (const [fail, code, retry] of [[{ status: 400, code: 131047, message: 'Re-engagement message' }, 'window-closed', false], [{ status: 429, code: 130429, message: 'Rate limit hit' }, 'pace', true], [{ status: 500, code: 131000, message: 'Something went wrong' }, 'network', false], [{ status: 400, code: 131026, message: 'Message undeliverable' }, 'rejected', false]]) {
    g.failNext(/\/messages$/, fail);
    await assert.rejects(t.send(to, { key: `o-${code}`, body: 'hi' }), (e) => e.code === code && e.retry === retry, code);
  }
  g.failNext(/\/messages$/, { status: 401, code: 190, message: 'Error validating access token' });
  await assert.rejects(t.send(to, { key: 'o-190', body: 'hi' }), (e) => e.code === 'token' && e.retry === false);
  const ended = events.find((e) => e.type === 'ended');
  assert.deepEqual([ended.reason, ended.code, ended.relink], ['token', 190, true]);
  assert.equal(t.status().state, 'ended');
  assert.equal(sys.get('SELECT state FROM number WHERE id = ? AND id IN (SELECT id FROM seen)', number).state, 'token');
  await assert.rejects(t.send(to, { key: 'o-after', body: 'hi' }), (e) => e.code === 'not-linked');
  await t.stop();
  const again = await started();
  await again.t.receive(F.inbound('text', { who, id: 'wamid.E2' }));
  g.failNext(/\/messages$/, { status: 500, code: 1, message: 'Unknown' });
  await assert.rejects(again.t.send(to, { key: 'o-retry', body: 'hi' }), (e) => e.code === 'network');
  const ok = await again.t.send(to, { key: 'o-retry', body: 'hi' });
  assert.match(ok.externalId, /^wamid\./);
  await again.t.stop();
});

test('api transport: a start without keys, with a refused token or without Meta says so and comes back by itself', async () => {
  retire();
  const n1 = store.addNumber({ kind: 'api', label: 'No keys' });
  const id1 = typeof n1 === 'string' ? n1 : n1.id;
  const ev1 = [];
  const t1 = apiTransport({ number: id1, base: g.base });
  await t1.start(async (e) => void ev1.push(e));
  assert.deepEqual(ev1.map((e) => [e.type, e.reason]), [['ended', 'token']]);
  assert.equal(t1.status().state, 'ended');

  g.failNext(/GET \/v27\.0\/\d+$/, { status: 401, code: 190, message: 'Session has expired' });
  const r = await started({ ingest: false });
  assert.deepEqual(r.events.map((e) => [e.type, e.reason]), [['ended', 'token']]);
  await r.t.stop();

  let down = true;
  const timers = [];
  const flaky = (u, init) => (down ? Promise.reject(new TypeError('fetch failed')) : fetch(u, init));
  retire();
  const n3 = store.addNumber({ kind: 'api', label: 'Flaky' });
  const id3 = typeof n3 === 'string' ? n3 : n3.id;
  keys(id3);
  const ev3 = [];
  const t3 = apiTransport({ number: id3, base: g.base, fetch: flaky, now: () => T0, setTimer: (fn, ms) => (timers.push({ fn, ms }), timers.length) , clearTimer: () => {} });
  await t3.start(async (e) => void ev3.push(e));
  assert.equal(t3.status().state, 'retrying');
  assert.deepEqual(ev3.map((e) => [e.type, e.state]), [['link', 'retrying']]);
  assert.equal(ev3[0].retryAt, T0 + timers[0].ms);
  down = false;
  await timers[0].fn();
  assert.equal(t3.status().state, 'open');
  assert.equal(ev3.at(-1).type, 'linked');
  await t3.stop();
});

test('api transport: media in come from Meta media address within the limit; a file out is uploaded first, from the media folder only', async () => {
  const { t } = await started();
  const got = await t.media('1003383421387256', { maxBytes: 1024 });
  assert.equal(got.type, 'image/jpeg');
  assert.equal(got.bytes.toString(), 'made-up picture bytes');
  await assert.rejects(t.media('1003383421387256', { maxBytes: 5 }), (e) => e.code === 'too-big');
  g.state.mediaUrl = 'https://example.com/steal';
  await assert.rejects(t.media('1003383421387256', { maxBytes: 1024 }), (e) => e.code === 'rejected');
  g.state.mediaUrl = null;
  await assert.rejects(t.media('../etc', { maxBytes: 1024 }), (e) => e.code === 'rejected');

  const who = F.customer(7);
  await t.receive(F.inbound('text', { who, id: 'wamid.M1' }));
  fs.mkdirSync(P.mediaDir(), { recursive: true });
  const file = path.join(P.mediaDir(), 'm_test_out1.jpg');
  fs.writeFileSync(file, 'made-up jpeg');
  await t.send({ thread: who.userId, kind: 'direct' }, { key: 'o-pic', body: 'Our blue one', media: { path: file, type: 'image/jpeg', name: 'blue.jpg' } });
  const upload = g.calls.filter((c) => c.path.endsWith('/media')).at(-1);
  assert.match(upload.body.multipart, /made-up jpeg/);
  assert.match(upload.body.multipart, /name="messaging_product"\r\n\r\nwhatsapp/);
  const sent = g.sends().at(-1).body;
  assert.equal(sent.type, 'image');
  assert.equal(sent.image.caption, 'Our blue one');
  assert.match(sent.image.id, /^\d+$/);
  const doc = path.join(P.mediaDir(), 'm_test_out2.pdf');
  fs.writeFileSync(doc, '%PDF made up');
  await t.send({ thread: who.userId, kind: 'direct' }, { key: 'o-doc', media: { path: doc, type: 'application/pdf', name: 'prices.pdf' } });
  assert.deepEqual([g.sends().at(-1).body.type, g.sends().at(-1).body.document.filename], ['document', 'prices.pdf']);
  const outside = path.join(tmp, 'outside.jpg');
  fs.writeFileSync(outside, 'x');
  await assert.rejects(t.send({ thread: who.userId, kind: 'direct' }, { key: 'o-out', media: { path: outside, type: 'image/jpeg' } }), (e) => e.code === 'rejected');
  await assert.rejects(t.send({ thread: who.userId, kind: 'direct' }, { key: 'o-dots', media: { path: path.join(P.mediaDir(), '..', 'desk.sqlite'), type: 'image/jpeg' } }), (e) => e.code === 'rejected');
  await t.stop();
});

test('api transport: templates() lists the approved ones and reads Meta again after a template change', async () => {
  const { t } = await started();
  const list = await t.templates();
  assert.deepEqual(list.map((x) => x.name), ['hello_world', 'order_ready', 'offer_named', 'login_code']);
  const reads = () => g.calls.filter((c) => c.path.endsWith('/message_templates')).length;
  const n = reads();
  await t.templates();
  assert.equal(reads(), n);
  await t.receive(F.envelope({ event: 'APPROVED', message_template_name: 'x' }, { field: 'message_template_status_update' }));
  await t.templates();
  assert.equal(reads(), n + 1);
  await t.stop();
});

test('api transport: nothing it gives or throws carries the token or the app secret', async () => {
  const { t, events } = await started();
  g.failNext(/\/messages$/, { status: 400, code: 100, message: 'Invalid parameter' });
  await t.receive(F.inbound('text', { id: 'wamid.S1' }));
  const err = await t.send({ thread: F.customer(1).userId, kind: 'direct' }, { key: 'o-sec', body: 'hi' }).catch((e) => e);
  const all = JSON.stringify([events, t.status(), { m: err.message, s: err.stack }, Object.keys(t)]);
  assert.ok(!all.includes(F.TOKEN) && !all.includes(F.APP_SECRET));
  await t.stop();
});

test('api transport: without the store a thread it has not seen goes to Meta, whose own wall answers; one it saw closed is refused here', async () => {
  const clock = { now: T0 + 30 * H };
  const { t } = await started({ clock });
  const n = g.sends().length;
  g.failNext(/\/messages$/, { status: 400, code: 131047, message: 'Re-engagement message' });
  await assert.rejects(t.send({ thread: 'IN.unseen1', kind: 'direct' }, { key: 'o-unseen', body: 'hi' }), (e) => e.code === 'window-closed');
  assert.equal(g.sends().length, n + 1);
  await t.receive(F.inbound('text', { who: F.customer(8), id: 'wamid.SEEN1', at: T0 / 1000 }));
  await assert.rejects(t.send({ thread: F.customer(8).userId, kind: 'direct' }, { key: 'o-seen', body: 'hi' }), (e) => e.code === 'window-closed');
  assert.equal(g.sends().length, n + 1);
  await t.stop();
});

test('api transport: proves its address every 6 hours, pushes once when it fails and once a day when the token ends within 7 days', async () => {
  const timers = [];
  const pushes = [];
  let address = { url: 'http://127.0.0.1:1', kind: 'custom' };
  const proofs = [];
  const clock = { now: T0 };
  const n = store.addNumber({ kind: 'api', label: 'Checked' });
  retire();
  K.writeApiKeys(n, { token: F.TOKEN, appSecret: F.APP_SECRET, verifyToken: F.VERIFY_TOKEN, phoneNumberId: F.PHONE_NUMBER_ID, businessId: F.WABA_ID, tokenEnds: T0 + 3 * 24 * H });
  const t = apiTransport({
    number: n, base: g.base, now: () => clock.now,
    address: async () => address,
    prove: async ({ url }) => (proofs.push(url), url.startsWith('https://ok.') ? { ok: true, at: clock.now, why: null } : { ok: false, at: clock.now, why: 'the public link could not be reached' }),
    push: async (body) => void pushes.push(body),
    setTimer: (fn, ms) => (timers.push({ fn, ms }), timers.length), clearTimer: () => {},
  });
  await t.start(async () => {});
  await t.checked;
  assert.deepEqual(pushes, [{ kind: 'link-ended' }, { kind: 'token-ends' }]);
  const { proven } = await import('../../../src/desk/api/transport.mjs');
  assert.equal(proven(n), null);
  address = { url: 'https://ok.example.com', kind: 'custom' };
  clock.now += 6 * H;
  await timers.at(-1).fn();
  assert.equal(proofs.at(-1), `https://ok.example.com/hook/whatsapp/${n}`);
  assert.equal(proven(n), clock.now);
  assert.deepEqual(pushes.length, 2); // the token reminder waits a day
  address = { url: 'http://127.0.0.1:1', kind: 'custom' };
  clock.now += 24 * H;
  await timers.at(-1).fn();
  assert.deepEqual(pushes.slice(2), [{ kind: 'link-ended' }, { kind: 'token-ends' }]);
  await t.stop();
});

test('api transport: the self-check proves the temporary address only while Inbox says the owner allowed it there', async () => {
  const timers = [];
  const proofs = [];
  const pushes = [];
  const clock = { now: T0 };
  const temporary = { url: 'https://some-words.trycloudflare.com', kind: 'temporary' };
  let allowed = false;
  const asked = [];
  const n = store.addNumber({ kind: 'api', label: 'Checked on the temporary address' });
  retire();
  keys(n);
  const t = apiTransport({
    number: n, base: g.base, now: () => clock.now,
    address: async () => temporary,
    allowTemporary: (a) => (asked.push(a), allowed),
    prove: async ({ url }) => (proofs.push(url), { ok: true, at: clock.now, why: null }),
    push: async (body) => void pushes.push(body),
    setTimer: (fn, ms) => (timers.push({ fn, ms }), timers.length), clearTimer: () => {},
  });
  await t.start(async () => {});
  await t.checked;
  assert.deepEqual(proofs, [], 'not allowed: nothing to prove, the address is not given to Meta');
  assert.deepEqual(pushes, [{ kind: 'link-ended' }]);
  assert.deepEqual(asked, [temporary], 'Inbox was asked about this very address');
  allowed = true;
  clock.now += 6 * H;
  await timers.at(-1).fn();
  assert.deepEqual(proofs, [`https://some-words.trycloudflare.com/hook/whatsapp/${n}`]);
  await t.stop();
});

test('api transport: createTransport makes the api kind only; error 190 pushes token-ended', async () => {
  const { createTransport } = await import('../../../src/desk/api/transport.mjs');
  assert.throws(() => createTransport({ number: 'n_api_x1', kind: 'qr' }), /api/);
  const pushes = [];
  const { t } = await started({ push: async (b) => void pushes.push(b) });
  await t.receive(F.inbound('text', { id: 'wamid.P190' }));
  g.failNext(/\/messages$/, { status: 401, code: 190, message: 'Error validating access token' });
  await assert.rejects(t.send({ thread: F.customer(1).userId, kind: 'direct' }, { key: 'o-p190', body: 'hi' }), (e) => e.code === 'token');
  assert.deepEqual(pushes, [{ kind: 'token-ended' }]);
  await t.stop();
});

// ---- the join: what Desk's process gives the API way (cli.mjs makers[kind]({ number, kind, store })) ----

test('join: createTransport with the store reads the window and the phone from it, so a restart of Inbox changes nothing', async () => {
  const { createTransport } = await import('../../../src/desk/api/transport.mjs');
  const who = F.customer(4);
  const first = await started({ clock: { now: T0 + H } });
  await first.t.receive(F.inbound('text', { who, id: 'wamid.RESTART1' }));
  await first.t.stop();
  // Desk restarted: a new transport of the same number knows nothing of the chat but what the store kept.
  const clock = { now: T0 + 27 * H };
  const t = createTransport({ number: first.number, kind: 'api', store, base: g.base, now: () => clock.now, address: null, push: null });
  await t.start(async (ev) => store.ingest(ev));
  const before = sendsBefore();
  await assert.rejects(t.send({ thread: who.userId, kind: 'direct' }, { key: 'r-1', body: 'Late reply' }), { code: 'window-closed' });
  assert.equal(sendsBefore(), before, 'refused here, from the store, without asking Meta');
  clock.now = T0 + 2 * H;
  await t.send({ thread: who.userId, kind: 'direct' }, { key: 'r-2', body: 'In time' });
  assert.equal(g.sends().at(-1).body.to, who.phone, 'the phone the store kept');
  await t.stop();
});

test('join: a payload answered 200 and not stored stays in its queue file and is handed in again at the next start', async () => {
  const qdir = path.join(tmp, 'hook-queue-test');
  const who = F.customer(5);
  let failing = true;
  const run = await started({ ingest: false });
  await run.t.stop();
  const t = apiTransport({ number: run.number, base: g.base, now: () => T0 + H, queueDir: qdir });
  await t.start(async (ev) => {
    if (failing && ev.type === 'message') throw new Error('the store failed');
    store.ingest(ev);
  });
  await assert.rejects(t.receive(F.inbound('text', { who, id: 'wamid.QUEUED1' })));
  assert.equal(fs.readdirSync(qdir).length, 1, 'kept until stored');
  if (process.platform !== 'win32') assert.equal(fs.statSync(path.join(qdir, fs.readdirSync(qdir)[0])).mode & 0o777, 0o600);
  assert.equal(messages(run.number).length, 0);
  await t.stop();
  failing = false;
  const again = apiTransport({ number: run.number, base: g.base, now: () => T0 + H, queueDir: qdir });
  await again.start(async (ev) => store.ingest(ev));
  for (let i = 0; i < 20 && fs.readdirSync(qdir).length; i += 1) await new Promise((r) => setTimeout(r, 10));
  assert.deepEqual(messages(run.number).map((m) => m.id), ['wamid.QUEUED1'], 'stored once, at the next start');
  assert.deepEqual(fs.readdirSync(qdir), [], 'and its file is gone');
  await again.receive(F.inbound('text', { who, id: 'wamid.QUEUED2' }));
  assert.deepEqual(fs.readdirSync(qdir), [], 'a payload stored at once leaves no file');
  fs.writeFileSync(path.join(qdir, `${String(T0 - 8 * 24 * H).padStart(13, '0')}-000100000000.json`), '{}');
  const third = apiTransport({ number: run.number, base: g.base, now: () => T0 + H, queueDir: qdir });
  await third.start(async (ev) => store.ingest(ev));
  assert.deepEqual(fs.readdirSync(qdir), [], 'one older than Meta\'s 7 days of retries goes');
  await again.stop();
  await third.stop();
});

test('api transport: a send that may have gone out is never tried again by itself; one that never left is', async () => {
  let fail = null;
  const { t } = await started({
    fetch: async (u, init) => {
      if (!fail || init?.method !== 'POST' || !String(u).includes('/messages')) return fetch(u, init);
      return fail();
    },
  });
  const who = F.customer(7);
  await t.receive(F.inbound('text', { who, id: 'wamid.U1' }));
  const to = { thread: who.userId, kind: 'direct' };
  for (const [key, how, retry] of [
    ['u-timeout', () => { throw Object.assign(new Error('slow'), { name: 'TimeoutError' }); }, false],
    ['u-cut', () => { throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNRESET' } }); }, false],
    ['u-noid', () => new Response('{}', { status: 200 }), false],
    ['u-nojson', () => new Response('<html>', { status: 200 }), false],
    ['u-502', () => new Response('bad gateway', { status: 502 }), false],
    ['u-offline', () => { throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ENOTFOUND' } }); }, true],
  ]) {
    fail = how;
    await assert.rejects(t.send(to, { key, body: 'hi' }), (e) => e.code === 'network' && e.retry === retry, key);
  }
  await t.stop();
});
