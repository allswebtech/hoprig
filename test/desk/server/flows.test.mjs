// Desk's server in use: the sign-in through its routes (a link used twice or after 10 minutes, the
// slow-down, sign-out, a removed person), a POST from another site, a reply through the outbox and its checks (QR
// replies only, the API window, a template by the owner), assign and its fixed words, take over and hand back,
// merge and undo, delete a contact, export, media served as safe types, the live socket filtered by person with the
// QR only to the owner, the local socket, unlink, Delete Desk's data, and logs that hold no customer text.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import WebSocket from 'ws';

const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hd3f-')));
const home = path.join(tmp, 'h');
Object.assign(process.env, { HOME: home, USERPROFILE: home, HOPRIG_CONFIG_DIR: path.join(home, 'c'), HOPRIG_STATE_DIR: path.join(home, 's') });
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

const { kit, clock } = await import('./kit.mjs');
const { callDesk } = await import('../../../src/desk/localapi.mjs');
const { SYSTEM } = await import('../../../src/desk/store.mjs');
const { linkDir, mediaDir } = await import('../../../src/desk/paths.mjs');
const { serveAs, shownAs, windowOf } = await import('../../../src/desk/routes.mjs');
const { fromOwnPage } = await import('../../../src/desk/server.mjs');
const { FREE_TRIES } = await import('../../../src/desk/signin.mjs');
const { fakePerson } = await import('../fakes/transport.mjs');

const SECRET = 'CUSTOMERWORDS';
const HOUR = 3_600_000;

async function linked(k, owner, label = 'Shop QR') {
  const r = await k.call('POST', '/api/numbers/link', { cookie: owner, body: { label } });
  assert.equal(r.status, 200, r.text);
  const t = k.fakes.get(r.json.number);
  await t.scan();
  return { n: r.json.number, t };
}
const chatOf = (k, n, person) => k.store.view(SYSTEM).get('SELECT * FROM chat WHERE number_id = ? AND thread = ? AND number_id IN (SELECT id FROM seen)', n, typeof person === 'string' ? person : fakePerson(person).externalId);

test('sign-in by its routes: a link once and within 10 minutes, the slow-down, sign-out, a removed person', async () => {
  const k = await kit(tmp);
  try {
    const owner = await k.owner();
    const add = await k.call('POST', '/api/people/p_ravi/add', { cookie: owner, body: {} });
    assert.equal(add.json.person.inDesk, true);
    const l = await k.call('POST', '/api/people/p_ravi/link', { cookie: owner, body: {} });
    assert.equal(l.json.sent, false, 'the stand-in dashboard has no Telegram chat for him: the link is shown to copy');
    assert.match(l.json.link, /^https:\/\/shop-desk\.example\.test\/#signin=[A-Za-z0-9_-]{43}$/);
    const tell = k.calls.find((c) => c.route === 'POST /api/desk/tell');
    assert.deepEqual(Object.keys(tell.body).sort(), ['kind', 'link', 'person']);
    assert.equal(tell.body.kind, 'signin-link');
    const token = l.json.link.split('#signin=')[1];
    const first = await k.call('POST', '/api/signin', { body: { token, label: 'Ravi phone' } });
    assert.equal(first.status, 200);
    const cookie = [].concat(first.headers['set-cookie'])[0];
    for (const part of ['HttpOnly', 'Secure', 'SameSite=Strict']) assert.ok(cookie.includes(part), part);
    assert.ok(!/Domain=/i.test(cookie));
    const ravi = cookie.split(';')[0];
    assert.equal((await k.call('POST', '/api/signin', { body: { token } })).status, 401, 'a link used twice is refused');
    const old = (await k.call('POST', '/api/people/p_ravi/link', { cookie: owner, body: {} })).json.link.split('#signin=')[1];
    k.now.t += 10 * 60_000 + 1;
    assert.equal((await k.call('POST', '/api/signin', { body: { token: old } })).status, 401, 'a link after 10 minutes is refused');
    // The slow-down: the failures above count; past the free tries the address waits, whatever it sends.
    for (let i = 0; i < FREE_TRIES; i += 1) await k.call('POST', '/api/signin', { body: { token: 'b'.repeat(43) }, headers: { 'cf-connecting-ip': '203.0.113.9' } });
    const slowed = await k.call('POST', '/api/signin', { body: { token: 'b'.repeat(43) }, headers: { 'cf-connecting-ip': '203.0.113.9' } });
    assert.equal(slowed.status, 429);
    assert.ok(Number(slowed.headers['retry-after']) >= 1);
    // The owner sees the device and ends it; a removed person's cookie is no sign-in.
    const devices = await k.call('GET', '/api/people/p_ravi/devices', { cookie: owner });
    assert.equal(devices.json.devices.length, 1);
    assert.equal(devices.json.devices[0].label, 'Ravi phone');
    assert.equal((await k.call('GET', '/api/me', { cookie: ravi })).status, 200);
    assert.equal((await k.call('POST', `/api/devices/${devices.json.devices[0].id}/end`, { cookie: owner, body: {} })).status, 200);
    assert.equal((await k.call('GET', '/api/me', { cookie: ravi })).status, 401);
    const again = await k.member('p_ravi', owner);
    assert.equal((await k.call('POST', '/api/people/p_ravi/remove', { cookie: owner, body: {} })).status, 200);
    assert.equal((await k.call('GET', '/api/me', { cookie: again.cookie })).status, 401, 'removed from Inbox: signed out');
    // Sign-out ends the owner's own device.
    const out = await k.call('POST', '/api/signout', { cookie: owner, body: {} });
    assert.match([].concat(out.headers['set-cookie'])[0], /Max-Age=0/);
    assert.equal((await k.call('GET', '/api/me', { cookie: owner })).status, 401);
  } finally {
    await k.close();
  }
});

test('a POST from another site or not as JSON is refused; the sign-in too', async () => {
  const k = await kit(tmp);
  try {
    const owner = await k.owner();
    for (const headers of [{ origin: 'https://evil.example.test' }, { 'sec-fetch-site': 'cross-site' }, { 'sec-fetch-site': 'same-site' }, { origin: 'null' }]) {
      assert.equal((await k.call('POST', '/api/me/available', { cookie: owner, body: { available: false }, headers })).status, 403, JSON.stringify(headers));
      assert.equal((await k.call('POST', '/api/signin', { body: { token: 'a'.repeat(43) }, headers })).status, 403);
    }
    assert.equal((await k.call('POST', '/api/me/available', { cookie: owner, raw: '{"available":false}', headers: { 'content-type': 'text/plain' } })).status, 415);
    const own = await k.call('POST', '/api/me/available', { cookie: owner, body: { available: false }, headers: { origin: 'https://shop-desk.example.test', 'sec-fetch-site': 'same-origin' } });
    assert.equal(own.status, 200);
    assert.equal(fromOwnPage({ headers: { host: 'a.test', origin: 'https://a.test' } }), true);
    assert.equal(fromOwnPage({ headers: { host: 'a.test', origin: 'https://b.test' } }), false);
    // A body or query out of shape is 400, an unknown key too.
    assert.equal((await k.call('POST', '/api/me/available', { cookie: owner, body: { available: 'yes' } })).status, 400);
    assert.equal((await k.call('POST', '/api/me/available', { cookie: owner, body: { available: true, role: 'owner' } })).status, 400);
    assert.equal((await k.call('GET', '/api/inbox?show=everything', { cookie: owner })).status, 400);
    assert.equal((await k.call('GET', '/api/inbox?admin=1', { cookie: owner })).status, 400);
  } finally {
    await k.close();
  }
});

test('a reply goes through the outbox once; it takes the chat for 12 h; QR replies only and the API window are kept', async () => {
  const k = await kit(tmp);
  try {
    const owner = await k.owner();
    const { n, t } = await linked(k, owner);
    await t.inbound({ text: `${SECRET} price?`, person: 1 });
    const c = chatOf(k, n, 1);
    let inbox = await k.call('GET', '/api/inbox?show=waiting', { cookie: owner });
    assert.deepEqual(inbox.json.rows.map((r) => [r.chat, r.waiting, r.unread]), [[c.id, true, 1]]);
    const send = await k.call('POST', `/api/chats/${c.id}/send`, { cookie: owner, body: { key: 'r1', text: 'Hello from the shop' } });
    assert.equal(send.status, 200, send.text);
    const again = await k.call('POST', `/api/chats/${c.id}/send`, { cookie: owner, body: { key: 'r1', text: 'Hello from the shop' } });
    assert.equal(again.json.outbox, send.json.outbox, 'the same key is the same row');
    await k.settle();
    assert.equal(t.sent.length, 1);
    assert.equal(t.sent[0].message.body, 'Hello from the shop');
    assert.deepEqual(t.sent[0].chat, { thread: fakePerson(1).externalId, kind: 'direct' });
    const chat = await k.call('GET', `/api/chats/${c.id}`, { cookie: owner });
    const last = chat.json.messages.at(-1);
    assert.deepEqual([last.direction, last.author, last.status, last.body], ['out', 'person', 'sent', 'Hello from the shop']);
    assert.equal(chat.json.chat.holder, 'owner', 'his reply took the chat');
    assert.equal(chat.json.chat.window.kind, 'qr');
    assert.equal(chat.json.chat.window.open, true);
    await t.mark(t.sent[0].externalId, 'read');
    assert.equal((await k.call('GET', `/api/chats/${c.id}`, { cookie: owner })).json.messages.at(-1).status, 'read');
    inbox = await k.call('GET', '/api/inbox?show=waiting', { cookie: owner });
    assert.equal(inbox.json.rows.length, 0, 'answered: not waiting');
    assert.equal((await k.call('POST', `/api/chats/${c.id}/handback`, { cookie: owner, body: {} })).status, 200);
    assert.equal((await k.call('GET', `/api/chats/${c.id}`, { cookie: owner })).json.chat.holder, null);
    // A failed send stays visible as failed; a send the transport refuses for good is not retried.
    t.refuseNext('rejected');
    await k.call('POST', `/api/chats/${c.id}/send`, { cookie: owner, body: { key: 'r2', text: 'second' } });
    await k.settle();
    const failed = (await k.call('GET', `/api/chats/${c.id}`, { cookie: owner })).json.messages.at(-1);
    assert.deepEqual([failed.status, failed.body], ['failed', 'second']);
    // 25 h later: QR replies only.
    k.now.t += 25 * HOUR;
    const late = await k.call('POST', `/api/chats/${c.id}/send`, { cookie: owner, body: { key: 'r3', text: 'late' } });
    assert.deepEqual([late.status, late.json.error], [409, 'replies-only']);
    assert.equal((await k.call('GET', `/api/chats/${c.id}`, { cookie: owner })).json.chat.window.open, false);
    assert.equal(t.sent.length, 1);
    // The API number: the window closed, a reply refused, a template only by the owner.
    const api = await k.call('POST', '/api/numbers/api', { cookie: owner, body: { label: 'Shop API', phoneNumberId: '1234567890', token: 'x', appSecret: 'x' } });
    const an = api.json.number.id;
    assert.match(api.json.callback, new RegExp(`/hook/whatsapp/${an}$`));
    const at = k.fakes.get(an);
    await at.inbound({ text: 'hi', person: 3, at: k.now() - 30 * HOUR });
    const ac = chatOf(k, an, fakePerson(3).externalId.replace(/@lid$/, ''));
    const closed = await k.call('POST', `/api/chats/${ac.id}/send`, { cookie: owner, body: { key: 'a1', text: 'hello' } });
    assert.deepEqual([closed.status, closed.json.error], [409, 'window-closed']);
    const list = await k.call('GET', `/api/numbers/${an}/templates`, { cookie: owner });
    assert.deepEqual(list.json.templates.map((x) => x.name), ['hello_world']);
    assert.equal((await k.call('POST', `/api/chats/${ac.id}/template`, { cookie: owner, body: { key: 't1', name: 'nope', language: 'en_US', params: [] } })).status, 404);
    const tpl = await k.call('POST', `/api/chats/${ac.id}/template`, { cookie: owner, body: { key: 't1', name: 'hello_world', language: 'en_US', params: [] } });
    assert.equal(tpl.status, 200, tpl.text);
    await k.settle();
    assert.deepEqual(at.sent[0].message.template, { name: 'hello_world', language: 'en_US', params: [] });
    await at.inbound({ text: 'thanks', person: 3 });
    const open = await k.call('POST', `/api/chats/${ac.id}/template`, { cookie: owner, body: { key: 't2', name: 'hello_world', language: 'en_US', params: [] } });
    assert.deepEqual([open.status, open.json.error], [409, 'window-open']);
    assert.equal((await k.call('POST', `/api/chats/${ac.id}/send`, { cookie: owner, body: { key: 'a2', text: 'welcome' } })).status, 200);
    assert.deepEqual(windowOf('api', 1000, 1000 + 24 * HOUR), { kind: 'api', open: false, closesAt: 1000 + 24 * HOUR });
  } finally {
    await k.close();
  }
});

test('a draft card is sent by a person once; a stale or used card is refused; a pick sent unchanged counts', async () => {
  const k = await kit(tmp);
  try {
    const owner = await k.owner();
    const { n, t } = await linked(k, owner);
    await t.inbound({ text: 'price?', person: 1 });
    const c = chatOf(k, n, 1);
    const sys = k.store.view(SYSTEM);
    const newest = sys.get('SELECT id FROM message WHERE chat_id = ? AND chat_id IN (SELECT id FROM chat WHERE number_id IN (SELECT id FROM seen))', c.id).id;
    sys.run("INSERT INTO rule (id, when_json, then_text, created_at, updated_at) VALUES ('r_rule0001', '{}', 'The list', 1, 1)");
    sys.run("INSERT INTO card (id, kind, chat_id, rule_id, body, before_id, made_by, created_at, expires_at) SELECT 'k_pick0001', 'pick', ?, 'r_rule0001', 'The list', ?, 'tia', ?, ? WHERE EXISTS (SELECT 1 FROM seen)", c.id, newest, k.now(), k.now() + 600_000);
    const shown = await k.call('GET', `/api/chats/${c.id}`, { cookie: owner });
    assert.equal(shown.json.chat.card.id, 'k_pick0001');
    const sent = await k.call('POST', '/api/cards/k_pick0001/send', { cookie: owner, body: { key: 'c1' } });
    assert.equal(sent.status, 200, sent.text);
    assert.equal((await k.call('POST', '/api/cards/k_pick0001/send', { cookie: owner, body: { key: 'c2' } })).json.error, 'card-used');
    await k.settle();
    assert.equal(t.sent[0].message.body, 'The list');
    assert.equal(sys.get("SELECT picks_unchanged FROM rule WHERE id = 'r_rule0001'").picks_unchanged, 1);
    sys.run("INSERT INTO card (id, kind, chat_id, body, before_id, made_by, created_at, expires_at) SELECT 'k_stale001', 'draft', ?, 'x', ?, 'tia', ?, ? WHERE EXISTS (SELECT 1 FROM seen)", c.id, newest, k.now(), k.now() + 600_000);
    assert.equal((await k.call('POST', '/api/cards/k_stale001/send', { cookie: owner, body: { key: 'c3' } })).json.error, 'card-stale', 'the chat moved on since the card');
    assert.equal((await k.call('POST', '/api/cards/k_stale001/discard', { cookie: owner, body: {} })).status, 200);
    assert.equal(sys.get("SELECT state FROM card WHERE id = 'k_stale001' AND chat_id IN (SELECT id FROM chat WHERE number_id IN (SELECT id FROM seen))").state, 'discarded');
  } finally {
    await k.close();
  }
});

test('assign tells the person in fixed words with no customer text; a group is never assigned', async () => {
  const k = await kit(tmp);
  try {
    const owner = await k.owner();
    const { n, t } = await linked(k, owner);
    await t.inbound({ text: `${SECRET} hello`, person: 1 });
    await t.inbound({ text: 'all', group: true, person: 2 });
    const c = chatOf(k, n, 1);
    await k.member('p_ravi', owner);
    assert.equal((await k.call('POST', `/api/numbers/${n}`, { cookie: owner, body: { seenBy: 'team' } })).status, 200, 'a chat is given only to a person who sees its number');
    k.calls.length = 0;
    assert.equal((await k.call('POST', `/api/chats/${c.id}/assign`, { cookie: owner, body: { person: 'p_ravi' } })).status, 200);
    await new Promise((r) => setImmediate(r));
    const tell = k.calls.find((x) => x.route === 'POST /api/desk/tell');
    assert.deepEqual(tell.body, { person: 'p_ravi', kind: 'chat-given', link: `https://shop-desk.example.test/#chat=${c.id}` });
    assert.equal((await k.call('POST', `/api/chats/${c.id}/assign`, { cookie: owner, body: { person: 'p_nobody' } })).status, 404);
    const mine = await k.call('GET', '/api/inbox?show=mine', { cookie: owner });
    assert.equal(mine.json.rows.length, 0);
    const all = await k.call('GET', '/api/inbox?show=all', { cookie: owner });
    assert.equal(all.json.rows.find((r) => r.chat === c.id).assignee, 'p_ravi');
    const g = k.store.view(SYSTEM).get("SELECT id FROM chat WHERE kind = 'group' AND number_id IN (SELECT id FROM seen)").id;
    assert.equal((await k.call('POST', `/api/chats/${g}/assign`, { cookie: owner, body: { person: 'p_ravi' } })).json.error, 'group');
    assert.deepEqual((await k.call('GET', '/api/inbox?show=groups', { cookie: owner })).json.rows.map((r) => r.kind), ['group']);
    assert.equal((await k.call('POST', `/api/chats/${g}/hide`, { cookie: owner, body: { hidden: true } })).status, 200);
    assert.ok(!(await k.call('GET', '/api/inbox?show=all', { cookie: owner })).json.rows.some((r) => r.chat === g), 'a hidden group leaves All');
    // Make a task: the customer's words are quoted in the note as his.
    const m = k.store.view(SYSTEM).get('SELECT id FROM message WHERE chat_id = ? AND chat_id IN (SELECT id FROM chat WHERE number_id IN (SELECT id FROM seen))', c.id).id;
    assert.equal((await k.call('POST', `/api/chats/${c.id}/task`, { cookie: owner, body: { title: 'Call him back', message: m } })).json.task, 'w_task1');
    const task = k.calls.find((x) => x.route === 'POST /api/desk/task');
    assert.equal(task.body.note, `The customer wrote:\n> ${SECRET} hello`);
  } finally {
    await k.close();
  }
});

test('merge joins two contacts and Undo parts them; delete takes every message and its media; export gives one file', async () => {
  const k = await kit(tmp);
  try {
    const owner = await k.owner();
    const { n, t } = await linked(k, owner);
    await t.inbound({ text: `${SECRET} one`, person: 1 });
    await t.inbound({ text: `${SECRET} two`, person: 2, media: 'image/png' });
    const a = chatOf(k, n, 1);
    const b = chatOf(k, n, 2);
    const merge = await k.call('POST', `/api/contacts/${a.contact_id}/merge`, { cookie: owner, body: { with: b.contact_id } });
    assert.equal(merge.status, 200, merge.text);
    assert.equal(merge.json.contact.identities.length, 2);
    const timeline = await k.call('GET', `/api/chats/${a.id}`, { cookie: owner });
    assert.deepEqual(timeline.json.messages.map((m) => m.body), [`${SECRET} one`, `${SECRET} two`], 'one timeline');
    assert.equal((await k.call('GET', `/api/contacts/${b.contact_id}`, { cookie: owner })).status, 404, 'the merged one is gone from view');
    assert.equal((await k.call('POST', `/api/merges/${merge.json.undo}/undo`, { cookie: owner, body: {} })).status, 200);
    assert.equal((await k.call('POST', `/api/merges/${merge.json.undo}/undo`, { cookie: owner, body: {} })).json.error, 'undone');
    assert.equal((await k.call('GET', `/api/contacts/${b.contact_id}`, { cookie: owner })).status, 200);
    const edit = await k.call('POST', `/api/contacts/${b.contact_id}`, { cookie: owner, body: { stage: 'won', note: 'paid' } });
    assert.deepEqual([edit.json.contact.stage, edit.json.contact.note], ['won', 'paid']);
    // Export: one JSON file, a download.
    const ex = await k.call('GET', '/api/export', { cookie: owner });
    assert.match(ex.headers['content-disposition'], /^attachment; filename="desk-export\.json"$/);
    assert.equal(JSON.parse(ex.text).contacts.length, 2);
    const one = JSON.parse((await k.call('GET', `/api/contacts/${b.contact_id}/export`, { cookie: owner })).text);
    assert.deepEqual(one.contacts[0].chats[0].messages.map((m) => m.body), [`${SECRET} two`]);
    // Media: fetched at once for a direct chat; bytes that are not the type they claim are a download.
    const media = k.store.view(SYSTEM).get('SELECT message.id FROM message WHERE chat_id = ? AND media IS NOT NULL AND chat_id IN (SELECT id FROM chat WHERE number_id IN (SELECT id FROM seen))', b.id).id;
    for (let i = 0; i < 20 && !fs.existsSync(path.join(mediaDir(), media)); i += 1) await new Promise((r) => setTimeout(r, 10));
    const got = await k.call('GET', `/api/media/${media}`, { cookie: owner });
    assert.equal(got.status, 200);
    assert.equal(got.headers['content-type'], 'application/octet-stream');
    assert.match(got.headers['content-disposition'], /^attachment/);
    assert.equal(got.headers['x-content-type-options'], 'nosniff');
    // Delete everything of the contact: his messages, media and search rows go.
    assert.equal((await k.call('POST', `/api/contacts/${b.contact_id}/delete`, { cookie: owner, body: { confirm: false } })).status, 400);
    assert.equal((await k.call('POST', `/api/contacts/${b.contact_id}/delete`, { cookie: owner, body: { confirm: true } })).status, 200);
    assert.equal(fs.existsSync(path.join(mediaDir(), media)), false);
    assert.equal((await k.call('GET', `/api/chats/${b.id}`, { cookie: owner })).status, 404);
    assert.deepEqual((await k.call('GET', '/api/search?q=two', { cookie: owner })).json.hits, []);
    assert.equal((await k.call('GET', '/api/search?q=one', { cookie: owner })).json.hits.length, 1);
    assert.equal(k.store.view(SYSTEM).get("SELECT count(*) AS c FROM identity WHERE external_id = ? AND number_id IN (SELECT id FROM seen)", fakePerson(2).externalId).c, 0);
  } finally {
    await k.close();
  }
});

test('media types: a checked picture, video or audio inline, the rest a download, SVG never inline', () => {
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(16)]);
  assert.deepEqual(serveAs('image/png', png), { type: 'image/png', inline: true });
  assert.deepEqual(serveAs('image/jpeg', png), { type: 'application/octet-stream', inline: false });
  assert.deepEqual(serveAs('image/svg+xml', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script/></svg>')), { type: 'application/octet-stream', inline: false });
  assert.deepEqual(serveAs('text/html', Buffer.from('<html><script>x</script></html>')), { type: 'application/octet-stream', inline: false });
  assert.equal(shownAs('image/svg+xml'), 'download');
  assert.equal(shownAs('audio/ogg; codecs=opus'), 'inline');
});

test('upload and send a file: only into the chat it was uploaded for, by the person who uploaded it', async () => {
  const k = await kit(tmp);
  try {
    const owner = await k.owner();
    const { n, t } = await linked(k, owner);
    await t.inbound({ text: 'send the menu', person: 1 });
    await t.inbound({ text: 'me too', person: 2 });
    const c = chatOf(k, n, 1);
    const up = await k.call('POST', `/api/chats/${c.id}/upload`, { cookie: owner, raw: '%PDF-1.4 made-up', headers: { 'content-type': 'application/pdf', 'x-desk-name': encodeURIComponent('menu card.pdf') } });
    assert.equal(up.status, 200, up.text);
    const other = chatOf(k, n, 2);
    assert.equal((await k.call('POST', `/api/chats/${other.id}/send`, { cookie: owner, body: { key: 'f0', file: up.json.file } })).status, 404);
    assert.equal((await k.call('POST', `/api/chats/${c.id}/send`, { cookie: owner, body: { key: 'f1', file: up.json.file, text: 'Our menu' } })).status, 200);
    await k.settle();
    assert.equal(t.sent[0].message.media.type, 'application/pdf');
    assert.equal(t.sent[0].message.media.name, 'menu card.pdf');
    assert.equal(t.sent[0].message.body, 'Our menu');
    assert.equal((await k.call('POST', `/api/chats/${c.id}/upload`, { cookie: owner, raw: '', headers: { 'content-type': 'application/pdf' } })).status, 400);
  } finally {
    await k.close();
  }
});

/** A live socket of a signed-in page. → { messages, closed, ws } */
function liveOf(k, cookie, { origin = 'https://shop-desk.example.test' } = {}) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${k.running.port}/live`, { headers: { cookie, host: 'shop-desk.example.test', ...(origin ? { origin } : {}) } });
    const box = { messages: [], ws, closed: null };
    ws.on('message', (d) => box.messages.push(JSON.parse(String(d))));
    ws.on('close', (code) => {
      box.closed = code;
    });
    ws.on('open', () => resolve(box));
    ws.on('unexpected-response', (_q, res) => reject(Object.assign(new Error('refused'), { status: res.statusCode })));
    ws.on('error', reject);
  });
}
const tick = () => new Promise((r) => setTimeout(r, 30));

test('the live socket: changes to whoever sees the number, the QR and the code to the owner only', async () => {
  const k = await kit(tmp);
  try {
    const owner = await k.owner();
    const ravi = await k.member('p_ravi', owner);
    await assert.rejects(liveOf(k, ravi.cookie, { origin: null }), (e) => e.status === 403, 'a socket with no page origin');
    await assert.rejects(liveOf(k, ravi.cookie, { origin: 'https://evil.example.test' }), (e) => e.status === 403);
    await assert.rejects(liveOf(k, 'desk_s=nothing'), (e) => e.status === 401);
    const o = await liveOf(k, owner);
    const m = await liveOf(k, ravi.cookie);
    const r = await k.call('POST', '/api/numbers/link', { cookie: owner, body: { label: 'Shop QR', phone: '919990000555' } });
    const n = r.json.number;
    await tick();
    const linking = o.messages.filter((x) => x.linking);
    assert.ok(linking.some((x) => x.linking.state === 'qr' && x.linking.qr), 'the owner gets the QR');
    assert.ok(linking.some((x) => x.linking.state === 'code' && x.linking.code === 'ABCD1234'), 'and the pairing code');
    assert.ok(!m.messages.some((x) => x.linking), 'a member never gets a QR or a code');
    const t = k.fakes.get(n);
    await t.scan();
    await t.inbound({ text: `${SECRET} hi`, person: 1 });
    await tick();
    assert.ok(o.messages.some((x) => x.change?.kind === 'message'));
    assert.ok(!m.messages.some((x) => x.change && x.change.kind !== 'people'), 'a member gets no change of a number he does not see');
    await k.call('POST', `/api/numbers/${n}`, { cookie: owner, body: { seenBy: 'team' } });
    await t.inbound({ text: `${SECRET} again`, person: 1 });
    await tick();
    assert.ok(m.messages.some((x) => x.change?.kind === 'message'), 'shared: he gets it');
    for (const x of [...o.messages, ...m.messages]) assert.ok(!JSON.stringify(x).includes(SECRET), 'a change carries ids only');
    // A page sends nothing; ending his device ends his socket.
    const dev = (await k.call('GET', '/api/people/p_ravi/devices', { cookie: owner })).json.devices[0].id;
    await k.call('POST', `/api/devices/${dev}/end`, { cookie: owner, body: {} });
    await tick();
    assert.equal(m.closed, 4001);
    o.ws.send('hello');
    await tick();
    assert.equal(o.closed, 1008);
    // The QR and the code were never stored.
    const all = JSON.stringify(k.store.view(SYSTEM).all('SELECT * FROM number WHERE id IN (SELECT id FROM seen)'));
    assert.ok(!all.includes('ABCD1234') && !all.includes('fake-qr'));
  } finally {
    await k.close();
  }
});

test('the local socket: status, the owner ticket, a backup copy, restored; the local key and no browser', async () => {
  const k = await kit(tmp);
  try {
    const owner = await k.owner();
    const { t } = await linked(k, owner);
    await t.inbound({ text: 'hi', person: 1 });
    const st = await callDesk('GET /local/status', null, { key: k.key, socket: k.socket });
    assert.equal(st.schema, 2);
    assert.equal(st.waiting, 1);
    assert.deepEqual(st.numbers.map((x) => [x.kind, x.state]), [['qr', 'open']]);
    await assert.rejects(callDesk('GET /local/status', null, { key: 'k'.repeat(43), socket: k.socket }), (e) => e.status === 401);
    const b = await callDesk('POST /local/backup', {}, { key: k.key, socket: k.socket });
    assert.ok(b.bytes > 0 && fs.existsSync(b.file));
    const rs = await callDesk('POST /local/restored', {}, { key: k.key, socket: k.socket });
    assert.equal(rs.relink, 1);
    assert.equal((await k.call('GET', '/api/numbers', { cookie: owner })).json.numbers[0].state, 'relink');
    // The public listener has no local route.
    assert.equal((await k.call('GET', '/local/status', { cookie: owner, headers: { 'x-hoprig-desk-key': k.key } })).status, 404);
  } finally {
    await k.close();
  }
});

test('unlink deletes the link keys; Delete Inbox data asks for the computer name; logs hold no customer text', async () => {
  const k = await kit(tmp);
  try {
    const owner = await k.owner();
    const { n, t } = await linked(k, owner);
    await t.inbound({ text: `${SECRET} private words`, person: 1 });
    fs.mkdirSync(linkDir(n), { recursive: true });
    fs.writeFileSync(path.join(linkDir(n), 'auth.sqlite'), 'made-up keys');
    assert.equal((await k.call('POST', `/api/numbers/${n}/unlink`, { cookie: owner, body: {} })).status, 200);
    assert.equal(fs.existsSync(linkDir(n)), false);
    assert.equal(t.status().state, 'off');
    assert.deepEqual((await k.call('GET', '/api/numbers', { cookie: owner })).json.numbers, []);
    assert.equal((await k.call('GET', '/api/inbox', { cookie: owner })).json.rows.length, 1, 'the chats stay as history for the owner');
    const second = await linked(k, owner, 'Second');
    await second.t.inbound({ text: `${SECRET} more`, person: 2 });
    const ravi = await k.member('p_ravi', owner);
    assert.equal((await k.call('POST', '/api/data/delete', { cookie: owner, body: { computer: 'another' } })).json.error, 'computer-name');
    assert.equal((await k.call('POST', '/api/data/delete', { cookie: owner, body: { computer: 'Test-Computer' } })).status, 200);
    assert.deepEqual((await k.call('GET', '/api/inbox', { cookie: owner })).json.rows, []);
    assert.deepEqual((await k.call('GET', '/api/numbers', { cookie: owner })).json.numbers, []);
    assert.equal((await k.call('GET', '/api/me', { cookie: ravi.cookie })).status, 401, 'every other device ended');
    assert.equal((await k.call('GET', '/api/me', { cookie: owner })).status, 200, 'the owner who pressed it stays');
    const all = k.logs.join('\n');
    for (const bad of [SECRET, 'private words', fakePerson(1).phone, k.key, ravi.token]) assert.ok(!all.includes(bad), `a log line holds ${bad.slice(0, 12)}`);
  } finally {
    await k.close();
  }
});

test('the person filter holds when a member is removed: his view sees no number at all', async () => {
  const k = await kit(tmp, { now: clock() });
  try {
    const owner = await k.owner();
    const { n, t } = await linked(k, owner);
    await t.inbound({ text: 'hi', person: 1 });
    await k.call('POST', `/api/numbers/${n}`, { cookie: owner, body: { seenBy: 'team' } });
    const ravi = await k.member('p_ravi', owner);
    assert.equal((await k.call('GET', '/api/inbox', { cookie: ravi.cookie })).json.rows.length, 1);
    k.store.view(SYSTEM).run("UPDATE person SET removed_at = 1 WHERE id = 'p_ravi'");
    assert.equal((await k.call('GET', '/api/inbox', { cookie: ravi.cookie })).status, 401);
  } finally {
    await k.close();
  }
});

test('Link WhatsApp again links the same number again: the same phone is taken back, never refused as taken', async () => {
  const k = await kit(tmp);
  try {
    const owner = await k.owner();
    const { n, t } = await linked(k, owner);
    const self = t.events.find((e) => e.type === 'linked').self;
    await t.inbound({ text: 'hi', person: 1 });
    await t.end('logged-out'); // the phone removed the linked device
    assert.equal((await k.call('GET', '/api/numbers', { cookie: owner })).json.numbers[0].state, 'relink');
    const r = await k.call('POST', '/api/numbers/link', { cookie: owner, body: { label: 'Shop QR', number: n } });
    assert.equal(r.status, 200, r.text);
    assert.equal(r.json.number, n, 'the same number');
    const t2 = k.fakes.get(n);
    assert.notEqual(t2, t, 'a new link of it');
    await t2.scan(self);
    const nums = (await k.call('GET', '/api/numbers', { cookie: owner })).json.numbers;
    assert.deepEqual(nums.map((x) => [x.id, x.state]), [[n, 'open']], 'one number, linked again');
    assert.equal(k.store.view(SYSTEM).get("SELECT count(*) AS c FROM event WHERE kind = 'ended' AND detail LIKE '%phone-taken%'").c, 0);
    assert.equal((await k.call('GET', '/api/inbox', { cookie: owner })).json.rows.length, 1, 'its chats are its own still');
    // An open number is not linked again; another kind or a number not there is not found.
    assert.equal((await k.call('POST', '/api/numbers/link', { cookie: owner, body: { label: 'Shop QR', number: n } })).status, 409);
    assert.equal((await k.call('POST', '/api/numbers/link', { cookie: owner, body: { label: 'Shop QR', number: 'n_nothere01' } })).status, 404);
  } finally {
    await k.close();
  }
});

test('Link WhatsApp again by another phone (QR or code): refused, logged out, nothing of that phone in the shared number', async () => {
  const k = await kit(tmp);
  try {
    const owner = await k.owner();
    const { n, t } = await linked(k, owner);
    const own = t.events.find((e) => e.type === 'linked').self;
    await t.inbound({ text: 'hi', person: 1 });
    await k.call('POST', `/api/numbers/${n}`, { cookie: owner, body: { seenBy: 'team' } });
    const ravi = await k.member('p_ravi', owner);
    await t.end('logged-out');
    const other = { externalId: '90000999@lid', phone: '918889999999', name: 'Personal' };
    const sys = k.store.view(SYSTEM);
    const rowsOf = (cookie) => k.call('GET', '/api/inbox', { cookie }).then((r) => r.json.rows.length);
    const stateOf = () => sys.get('SELECT state FROM number WHERE id = ? AND id IN (SELECT id FROM seen)', n).state;

    // by QR: the other phone scans; the link ends, the device is logged out, its chats and history never come in
    const r = await k.call('POST', '/api/numbers/link', { cookie: owner, body: { label: 'Shop QR', number: n } });
    assert.equal(r.status, 200, r.text);
    const t2 = k.fakes.get(n);
    await t2.scan(other);
    assert.equal(t2.loggedOut, true, 'the transport logs the other phone out');
    await t2.history(3);
    await t2.inbound({ text: SECRET, person: 9 });
    const num = sys.get('SELECT state, phone FROM number WHERE id = ? AND id IN (SELECT id FROM seen)', n);
    assert.deepEqual({ ...num }, { state: 'ended', phone: own.phone }, 'ended, its own phone kept');
    assert.equal(sys.get("SELECT count(*) AS c FROM event WHERE kind = 'ended' AND number_id = ? AND json_extract(detail, '$.reason') = 'other-phone' AND number_id IN (SELECT id FROM seen)", n).c, 1);
    assert.equal(sys.get('SELECT count(*) AS c FROM message WHERE body = ? AND chat_id IN (SELECT id FROM chat WHERE number_id IN (SELECT id FROM seen))', SECRET).c, 0);
    assert.equal(sys.get('SELECT count(*) AS c FROM message WHERE history = 1 AND chat_id IN (SELECT id FROM chat WHERE number_id IN (SELECT id FROM seen))').c, 0, 'no history of the other phone');
    assert.equal(await rowsOf(owner), 1, 'only its own chat');
    assert.equal(await rowsOf(ravi.cookie), 1, 'the team sees nothing of the other phone');

    // by the pairing code: a code for another phone than its own is refused before anything starts
    const code = await k.call('POST', '/api/numbers/link', { cookie: owner, body: { label: 'Shop QR', number: n, phone: other.phone } });
    assert.deepEqual([code.status, code.json.error], [409, 'other-phone']);
    assert.equal(k.fakes.get(n), t2, 'no new link was started');
    // the code for its own phone is asked; a link of another phone behind it ends the same way
    const ownCode = await k.call('POST', '/api/numbers/link', { cookie: owner, body: { label: 'Shop QR', number: n, phone: own.phone } });
    assert.equal(ownCode.status, 200, ownCode.text);
    const t3 = k.fakes.get(n);
    assert.notEqual(t3, t2);
    await t3.scan(other);
    assert.equal(t3.loggedOut, true);
    assert.equal(stateOf(), 'ended');

    // its own phone links it again
    await k.call('POST', '/api/numbers/link', { cookie: owner, body: { label: 'Shop QR', number: n } });
    await k.fakes.get(n).scan(own);
    assert.equal(stateOf(), 'open');
    assert.equal(await rowsOf(owner), 1);
  } finally {
    await k.close();
  }
});
