// Desk's store (src/desk/store.mjs): schema v2 and its unique keys, forward-only migrations, the search index or its
// LIKE path, the person filter in the view's one query function, a transport's events stored once, and the
// sign-ins in their own file. Made-up numbers and people only.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';

const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hoprig-desk-store-')));
const home = path.join(tmp, 'home');
Object.assign(process.env, { HOME: home, USERPROFILE: home, HOPRIG_CONFIG_DIR: path.join(home, 'cfg'), HOPRIG_STATE_DIR: path.join(home, 'state') });
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

const S = await import('../../src/desk/store.mjs');
const { fakeTransport, fakePerson } = await import('./fakes/transport.mjs');
const { storeFile, signinFile } = await import('../../src/desk/paths.mjs');

let n = 0;
const fresh = (opts) => S.openStore(path.join(tmp, `s${(n += 1)}.sqlite`), opts);
const tables = (db) => db.prepare("SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE 'message_fts_%' ORDER BY name").all().map((r) => r.name);

test('schema v2: the tables it must have, its version, and a second open changes nothing', () => {
  const file = path.join(tmp, 'v1.sqlite');
  const s = S.openStore(file);
  assert.equal(s.version, 2);
  s.close();
  const db = new DatabaseSync(file);
  assert.equal(db.prepare('PRAGMA user_version').get().user_version, 2);
  const t = tables(db);
  for (const name of ['number', 'contact', 'identity', 'chat', 'group_member', 'message', 'rule', 'card', 'outbox', 'person', 'setting', 'event']) assert.ok(t.includes(name), name);
  assert.ok(!t.includes('signin') && !t.includes('person_device'), 'no sign-in in the store: a backup of it never carries one');
  db.close();
  const again = S.openStore(file);
  assert.equal(again.version, 2);
  again.close();
});

test('a store of schema v1 with data: copied first, then brought to v2 with every row and reference kept', () => {
  const file = path.join(tmp, 'old.sqlite');
  const old = new DatabaseSync(file, { enableForeignKeyConstraints: true });
  S.migrate(old, S.MIGRATIONS.slice(0, 1));
  old.exec(`INSERT INTO number (id, kind, label, phone, state_at, created_at) VALUES ('n_aaaaaaaa', 'qr', 'Shop', '919990000001', 1, 1);
    INSERT INTO contact (id, name, created_at) VALUES ('c_aaaaaaaa', 'Asha', 1);
    INSERT INTO identity (id, number_id, external_id, contact_id) VALUES ('i_aaaaaaaa', 'n_aaaaaaaa', 'a@lid', 'c_aaaaaaaa');
    INSERT INTO chat (id, number_id, kind, thread, contact_id, unread) VALUES ('h_aaaaaaaa', 'n_aaaaaaaa', 'direct', 'a@lid', 'c_aaaaaaaa', 2);
    INSERT INTO message (id, chat_id, direction, sender_id, author, external_id, kind, body, at) VALUES ('m_aaaaaaaa', 'h_aaaaaaaa', 'in', 'i_aaaaaaaa', 'contact', 'E1', 'text', 'kitne ka hai', 5);
    INSERT INTO card (id, kind, chat_id, body, made_by, created_at) VALUES ('k_aaaaaaaa', 'draft', 'h_aaaaaaaa', 'x', 'tia', 1);
    INSERT INTO outbox (id, key, chat_id, number_id, author, author_id, body, text_hash, next_at, message_id, created_at) VALUES ('o_aaaaaaaa', 'k1', 'h_aaaaaaaa', 'n_aaaaaaaa', 'person', 'owner', 'ok', 'h', 1, 'm_aaaaaaaa', 1);`);
  old.close();
  const s = S.openStore(file);
  assert.equal(s.version, 2);
  const v = s.view(S.SYSTEM);
  const count = (t) => v.get(`SELECT count(*) AS c FROM ${t} WHERE EXISTS (SELECT 1 FROM seen)`).c;
  for (const t of ['number', 'contact', 'identity', 'chat', 'message', 'card', 'outbox']) assert.equal(Number(count(t)), 1, t);
  assert.equal(v.get('SELECT unread FROM chat WHERE number_id IN (SELECT id FROM seen)').unread, 2);
  assert.equal(v.search('kitne').length, 1);
  // The rebuilt tables take what v1 refused, and still delete what hangs on a number.
  s.addNumber({ kind: 'api', label: 'Sales' });
  s.close();
  const after = new DatabaseSync(file, { enableForeignKeyConstraints: true });
  assert.equal(after.prepare('PRAGMA foreign_key_check').get(), undefined);
  after.exec("DELETE FROM number WHERE id = 'n_aaaaaaaa'");
  for (const t of ['identity', 'chat', 'message', 'card', 'outbox']) assert.equal(after.prepare(`SELECT count(*) c FROM ${t}`).get().c, 0, t);
  after.close();
  // The copy taken before is the old file; a second open makes none; deleting data drops it.
  const copy = S.migrationCopy(file, 1);
  const was = new DatabaseSync(copy);
  assert.equal(was.prepare('PRAGMA user_version').get().user_version, 1);
  assert.equal(was.prepare('SELECT body FROM message').get().body, 'kitne ka hai');
  was.close();
  const again = S.openStore(file);
  again.dropOldCopies();
  again.close();
  assert.equal(fs.existsSync(copy), false);
  assert.equal(fs.existsSync(S.migrationCopy(path.join(tmp, 'v1.sqlite'), 1)), false, 'a new store copies nothing');
});

test('a public thread: its first writer is its contact, and it is no part of his direct chats', async () => {
  const s = fresh();
  const n = s.addNumber({ kind: 'qr', label: 'Shop' });
  const r = s.ingest({
    type: 'message', number: n, at: 5,
    chat: { thread: 'post1/c1', kind: 'public', peer: { externalId: 'u1', name: 'Asha' }, title: 'Our new shop', postRef: 'post1', url: 'https://social.test/p/1' },
    message: { externalId: 'c1', direction: 'in', from: { externalId: 'u1' }, at: 5, kind: 'text', body: 'price?', subject: 'Re: shop' },
  });
  assert.equal(r.kind, 'public');
  const c = s.view(S.SYSTEM).get('SELECT chat.*, (SELECT subject FROM message WHERE chat_id = chat.id) AS subject FROM chat WHERE number_id IN (SELECT id FROM seen)');
  assert.deepEqual([c.kind, c.title, c.post_ref, c.url, !!c.contact_id, c.subject], ['public', 'Our new shop', 'post1', 'https://social.test/p/1', true, 'Re: shop']);
  s.close();
});

test('migrations go forward only: a file of a newer schema is refused and left as it was', () => {
  const file = path.join(tmp, 'newer.sqlite');
  const db = new DatabaseSync(file);
  db.exec('PRAGMA user_version = 7; CREATE TABLE x (a);');
  db.close();
  assert.throws(() => S.openStore(file), /newer Hoprig \(schema 7, this one knows 2\)/);
  const after = new DatabaseSync(file);
  assert.equal(after.prepare('PRAGMA user_version').get().user_version, 7);
  after.close();
  // Each migration names the version it brings, in order, and a failing one leaves the file at the version before it.
  S.MIGRATIONS.forEach((m, i) => assert.equal(m.to, i + 1));
  const mem = new DatabaseSync(':memory:');
  assert.throws(() => S.migrate(mem, [{ to: 1, sql: 'CREATE TABLE a (x); CREATE TABLE a (x);' }]));
  assert.equal(mem.prepare('PRAGMA user_version').get().user_version, 0);
  assert.equal(mem.prepare("SELECT count(*) c FROM sqlite_schema WHERE name = 'a'").get().c, 0, 'rolled back whole');
  assert.equal(S.migrate(mem, [{ to: 1, sql: 'CREATE TABLE a (x);' }, { to: 2, sql: 'CREATE TABLE b (y);' }]), 2);
  mem.close();
});

test('unique keys: a number by its phone, an identity per number and outside id, a chat per number and thread, a message per chat and outside id', () => {
  const s = fresh();
  const v = s.view(S.SYSTEM);
  const a = s.addNumber({ kind: 'qr', label: 'Shop', phone: '919990000001' });
  assert.throws(() => s.addNumber({ kind: 'api', label: 'Shop API', phone: '919990000001' }), /UNIQUE/, 'a number Inbox already has by the other kind');
  const b = s.addNumber({ kind: 'api', label: 'Shop API', phone: '919990000002' });
  v.run('INSERT INTO identity (id, number_id, external_id) SELECT ?, ?, ? WHERE EXISTS (SELECT 1 FROM seen)', 'i_aaaaaaaa', a, 'x@lid');
  assert.throws(() => v.run('INSERT INTO identity (id, number_id, external_id) SELECT ?, ?, ? WHERE EXISTS (SELECT 1 FROM seen)', 'i_bbbbbbbb', a, 'x@lid'), /UNIQUE/);
  v.run('INSERT INTO identity (id, number_id, external_id) SELECT ?, ?, ? WHERE EXISTS (SELECT 1 FROM seen)', 'i_cccccccc', b, 'x@lid');
  v.run('INSERT INTO chat (id, number_id, kind, thread, title) SELECT ?, ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM seen)', 'h_aaaaaaaa', a, 'group', 'g@g.us', 'G');
  assert.throws(() => v.run('INSERT INTO chat (id, number_id, kind, thread, title) SELECT ?, ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM seen)', 'h_bbbbbbbb', a, 'group', 'g@g.us', 'G'), /UNIQUE/);
  assert.throws(() => v.run('INSERT INTO chat (id, number_id, kind, thread) SELECT ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM seen)', 'h_cccccccc', a, 'direct', 'd@lid'), /CHECK/, 'a direct chat has a contact');
  const msg = (id) => v.run("INSERT INTO message (id, chat_id, direction, author, external_id, kind, at) SELECT ?, 'h_aaaaaaaa', 'in', 'contact', 'E1', 'text', 1 WHERE EXISTS (SELECT 1 FROM seen)", id);
  msg('m_aaaaaaaa');
  assert.throws(() => msg('m_bbbbbbbb'), /UNIQUE/);
  // An approved rule carries who approved it, when, and the hash of its text.
  assert.throws(() => s.view(S.ownerViewer('owner')).run("INSERT INTO rule (id, state, when_json, created_at, updated_at) VALUES ('r_aaaaaaaa', 'approved', '{}', 1, 1)"), /CHECK/);
  s.close();
});

test('ingest: a message stored once, its chat and contact made, unread and the last message moved; a duplicate dropped', async () => {
  const s = fresh();
  const num = s.addNumber({ kind: 'qr', label: 'Shop' });
  const t = fakeTransport({ number: num, linked: true });
  const out = [];
  await t.start(async (ev) => out.push(s.ingest(ev)));
  assert.equal(out[0].type, 'linked');
  const ev = await t.inbound({ text: 'price kya hai?' });
  const r = out.at(-1);
  assert.equal(r.stored, true);
  assert.equal(r.kind, 'direct');
  assert.ok(r.contactId && r.chatId && r.messageId);
  const dup = s.ingest(ev);
  assert.equal(dup.stored, false, 'the same outside id again (a retried webhook) is dropped');
  assert.equal(dup.messageId, r.messageId);
  const v = s.view(S.SYSTEM);
  const chat = v.get('SELECT unread, last_in, last_at, contact_id FROM chat WHERE id = ? AND number_id IN (SELECT id FROM seen)', r.chatId);
  assert.deepEqual({ ...chat }, { unread: 1, last_in: ev.message.at, last_at: ev.message.at, contact_id: r.contactId });
  assert.equal(v.get('SELECT count(*) c FROM message WHERE chat_id IN (SELECT id FROM chat WHERE number_id IN (SELECT id FROM seen))').c, 1);
  // The same person again: the same contact and chat.
  await t.inbound({ text: 'hello?' });
  assert.equal(out.at(-1).chatId, r.chatId);
  assert.equal(out.at(-1).contactId, r.contactId);
  assert.equal(v.get("SELECT state FROM number WHERE id = ? AND id IN (SELECT id FROM seen)", num).state, 'open');
  s.close();
});

test('ingest: history is marked, counts no unread and opens no window; groups have no contact; marks never go back', async () => {
  const s = fresh();
  const num = s.addNumber({ kind: 'qr', label: 'Shop' });
  const t = fakeTransport({ number: num, linked: true });
  const out = [];
  await t.start(async (ev) => out.push(s.ingest(ev)));
  await t.history(7, { size: 3 });
  const batches = out.filter((o) => o.type === 'history');
  assert.equal(batches.length, 3);
  assert.equal(batches.reduce((a, b) => a + b.stored, 0), 7);
  const v = s.view(S.SYSTEM);
  assert.equal(v.get('SELECT count(*) c FROM message WHERE history = 1 AND chat_id IN (SELECT id FROM chat WHERE number_id IN (SELECT id FROM seen))').c, 7);
  assert.equal(v.get('SELECT sum(unread) u, max(last_in) l FROM chat WHERE number_id IN (SELECT id FROM seen)').u, 0);
  assert.equal(v.get('SELECT max(last_in) l FROM chat WHERE number_id IN (SELECT id FROM seen)').l, null, 'no window from history');
  assert.equal(s.view(S.ownerViewer('owner')).get("SELECT count(*) c FROM event WHERE kind = 'history'").c, 1, 'one audit row when the history is in');

  await t.inbound({ group: true, text: 'hello all', person: 2 });
  const g = out.at(-1);
  assert.equal(g.kind, 'group');
  assert.equal(g.contactId, null, 'a group is not a contact');
  await t.groupChange({ members: [1, 2, 3] });
  assert.equal(v.get('SELECT count(*) c FROM group_member WHERE chat_id = ? AND chat_id IN (SELECT id FROM chat WHERE number_id IN (SELECT id FROM seen))', g.chatId).c, 3);
  await t.groupChange({ members: [], left: true });
  assert.ok(v.get('SELECT left_at FROM chat WHERE id = ? AND number_id IN (SELECT id FROM seen)', g.chatId).left_at);

  // Delivery marks on a message this number sent: up only; failed only before delivered.
  const sentEv = await t.inbound({ text: 'x', person: 4 });
  const outMsg = { ...sentEv, message: { ...sentEv.message, externalId: '3EB0SENT01', direction: 'out', from: null } };
  s.ingest(outMsg);
  const status = (st) => s.ingest({ type: 'status', number: num, at: Date.now(), thread: sentEv.chat.thread, externalId: '3EB0SENT01', status: st });
  assert.equal(status('read').updated, true);
  assert.equal(status('delivered').updated, false);
  assert.equal(status('failed').updated, false);
  assert.equal(v.get("SELECT status FROM message WHERE external_id = '3EB0SENT01' AND chat_id IN (SELECT id FROM chat WHERE number_id IN (SELECT id FROM seen))").status, 'read');
  assert.equal(v.get("SELECT author FROM message WHERE external_id = '3EB0SENT01' AND chat_id IN (SELECT id FROM chat WHERE number_id IN (SELECT id FROM seen))").author, 'phone');

  // A second number that links with a phone Desk already has is refused, not merged.
  const other = s.addNumber({ kind: 'api', label: 'Same phone' });
  const r2 = s.ingest({ type: 'linked', number: other, at: Date.now(), self: { externalId: 'x' }, phone: t.status().phone });
  assert.deepEqual({ ...r2 }, { type: 'linked', state: 'ended', taken: num });
  // The link: a QR to show changes the state only (the QR itself is never stored); ended asks for a relink.
  await t.end('logged-out', { code: 401 });
  assert.equal(v.get('SELECT state FROM number WHERE id = ? AND id IN (SELECT id FROM seen)', num).state, 'relink');
  const all = JSON.stringify(v.all('SELECT * FROM number WHERE id IN (SELECT id FROM seen)'));
  assert.ok(!/fake-qr/.test(all));
  s.close();
});

test('ingest: a QR number linked again takes its own phone only; another phone, or none named, ends the link and changes nothing', () => {
  const s = fresh();
  const v = s.view(S.SYSTEM);
  const num = s.addNumber({ kind: 'qr', label: 'Shop' });
  const own = { externalId: '900000000001@lid', phone: '918880000001', name: 'Shop' };
  const linked = (self, phone = self.phone) => s.ingest({ type: 'linked', number: num, at: Date.now(), self, phone, name: self.name });
  const row = () => v.get('SELECT state, phone, external_id FROM number WHERE id = ? AND id IN (SELECT id FROM seen)', num);
  // The first link of a new number takes the phone that links it.
  assert.deepEqual({ ...linked(own) }, { type: 'linked', state: 'open' });
  assert.deepEqual({ ...row() }, { state: 'open', phone: own.phone, external_id: own.externalId });
  // Linked again by another phone: ended, the audit says why, and the number keeps its own phone and id.
  const other = { externalId: '900000000002@lid', phone: '918880000002', name: 'Personal' };
  assert.deepEqual({ ...linked(other) }, { type: 'linked', state: 'ended', otherPhone: true });
  assert.deepEqual({ ...row() }, { state: 'ended', phone: own.phone, external_id: own.externalId });
  const why = v.all("SELECT detail FROM event WHERE kind = 'ended' AND number_id = ? AND number_id IN (SELECT id FROM seen)", num).map((e) => JSON.parse(e.detail));
  assert.deepEqual(why, [{ reason: 'other-phone' }]);
  assert.equal(linked(other, null).state, 'ended', 'a link whose phone WhatsApp did not name is not taken as the own one');
  assert.equal(row().phone, own.phone);
  // Its own phone links it again.
  assert.equal(linked(own).state, 'open');
  assert.deepEqual({ ...row() }, { state: 'open', phone: own.phone, external_id: own.externalId });
  // An API number is held by its Meta number id, not by this check: its linked at every start stays as it was.
  const api = s.addNumber({ kind: 'api', label: 'API', phone: '918880000003' });
  assert.equal(s.ingest({ type: 'linked', number: api, at: Date.now(), self: { externalId: '1234567890', phone: null, name: 'API' }, phone: null, name: 'API' }).state, 'open');
  s.close();
});

test('ingest refuses what is out of the contract: an unknown event, an unknown key, a number Inbox does not have', () => {
  const s = fresh();
  const num = s.addNumber({ kind: 'api', label: 'API' });
  assert.throws(() => s.ingest({ type: 'typing', number: num, at: 1 }), /not a known event/);
  assert.throws(() => s.ingest({ type: 'link', number: num, at: 1, state: 'qr', secret: 'x' }), /not a known key/);
  assert.throws(() => s.ingest({ type: 'link', number: 'n_nothere1', at: 1, state: 'connecting' }), /no such number/);
  assert.throws(() => s.ingest({ type: 'message', number: num, at: 1, chat: { thread: 'x', kind: 'direct' }, message: { externalId: 'a', direction: 'in', at: 1, kind: 'text', body: 'b' } }), /names its peer/);
  s.close();
});

test('the person filter: a statement on a number\'s rows must use seen; a member sees only shared numbers and none of the owner\'s tables', async () => {
  const s = fresh();
  const shared = s.addNumber({ kind: 'api', label: 'Shared' });
  const mine = s.addNumber({ kind: 'qr', label: 'Mine' });
  const owner = s.view(S.ownerViewer('owner'));
  owner.run("UPDATE number SET seen_by = 'team' WHERE id = ? AND id IN (SELECT id FROM seen)", shared);
  owner.run("INSERT INTO person (id, name, role, added_at) VALUES ('ravi', 'Ravi', 'member', 1)");
  for (const num of [shared, mine]) {
    const t = fakeTransport({ number: num, kind: num === shared ? 'api' : 'qr', linked: true });
    await t.start(async (ev) => s.ingest(ev));
    await t.inbound({ text: `hello on ${num}` });
  }
  // Forgetting the filter is refused, for every viewer.
  for (const sql of ['SELECT * FROM chat', 'SELECT body FROM message', 'UPDATE contact SET note = 1', 'SELECT * FROM identity', 'DELETE FROM outbox', 'SELECT * FROM card']) {
    assert.throws(() => owner.all(sql), /person filter/, sql);
  }
  assert.throws(() => owner.all('SELECT 1; DROP TABLE chat'), /one statement/);
  assert.throws(() => owner.all('PRAGMA table_info(chat)'), /data statements/);
  assert.throws(() => owner.all("ATTACH DATABASE 'x' AS y"), /data statements/);

  const ravi = s.view(S.memberViewer('ravi'));
  const chats = (v) => v.all('SELECT chat.id, chat.number_id FROM chat WHERE chat.number_id IN (SELECT id FROM seen)');
  assert.equal(chats(owner).length, 2);
  assert.deepEqual(chats(ravi).map((c) => c.number_id), [shared], 'a member sees the shared number only');
  assert.equal(ravi.search('hello').length, 1);
  assert.equal(owner.search('hello').length, 2);
  for (const sql of ['SELECT * FROM rule', 'SELECT * FROM setting', 'SELECT * FROM event', "UPDATE person SET role = 'owner'", "INSERT INTO setting (key, value) VALUES ('a', 'b')"]) {
    assert.throws(() => ravi.all(sql), /not for a member/, sql);
  }
  assert.equal(ravi.all("SELECT name FROM person WHERE id = 'ravi'").length, 1, 'a member reads the names of the people');
  // A member who left Desk, or one never added, sees nothing at all.
  owner.run("UPDATE person SET removed_at = 5 WHERE id = 'ravi'");
  assert.equal(chats(ravi).length, 0);
  assert.equal(chats(s.view(S.memberViewer('stranger'))).length, 0);
  assert.throws(() => s.view({ role: 'admin', id: 'x' }), /viewer/);
  s.close();
});

test('search: the index (trigram: Hinglish and Devanagari alike) and the LIKE path give the same hits; a deleted contact leaves none', async () => {
  for (const fts of [true, false]) {
    const s = fresh({ fts });
    if (fts) assert.equal(s.fts, S.ftsAvailable(new DatabaseSync(':memory:')), 'the index when the build has FTS5');
    else assert.equal(s.fts, false);
    const num = s.addNumber({ kind: 'qr', label: 'Shop' });
    const t = fakeTransport({ number: num, linked: true });
    const out = [];
    await t.start(async (ev) => out.push(s.ingest(ev)));
    await t.inbound({ text: 'Bhaiya PRICE list bhejo', person: 1 });
    await t.inbound({ text: 'दाम कितना है?', person: 2 });
    await t.inbound({ text: '100% sure_thing', person: 3 });
    const v = s.view(S.ownerViewer('owner'));
    const hit = (q) => v.search(q).map((m) => m.body);
    assert.deepEqual(hit('price'), ['Bhaiya PRICE list bhejo'], `case-blind (fts ${fts})`);
    assert.deepEqual(hit('कितना'), ['दाम कितना है?'], `Devanagari (fts ${fts})`);
    assert.deepEqual(hit('0%'), ['100% sure_thing'], `LIKE's own characters are text (fts ${fts})`);
    assert.deepEqual(hit('e_t'), ['100% sure_thing']);
    assert.deepEqual(hit('"'), []);
    assert.deepEqual(hit('nothing like this'), []);
    // Delete everything of a contact: his chats and messages go, and the index with them.
    const c = out.find((o) => o.type === 'message').contactId;
    s.view(S.ownerViewer('owner')).run('DELETE FROM contact WHERE id = ? AND id IN (SELECT contact_id FROM chat WHERE number_id IN (SELECT id FROM seen))', c);
    assert.deepEqual(hit('price'), [], `gone from search (fts ${fts})`);
    assert.equal(v.get('SELECT count(*) c FROM message WHERE chat_id IN (SELECT id FROM chat WHERE number_id IN (SELECT id FROM seen))').c, 2);
    s.close();
  }
});

test('a store made without the index gets it when the build has FTS5, and the index is filled from what is there', async () => {
  const file = path.join(tmp, 'later-fts.sqlite');
  const a = S.openStore(file, { fts: false });
  const num = a.addNumber({ kind: 'qr', label: 'Shop' });
  const t = fakeTransport({ number: num, linked: true });
  await t.start(async (ev) => a.ingest(ev));
  await t.inbound({ text: 'catalogue please' });
  a.close();
  const b = S.openStore(file);
  if (!b.fts) return b.close(); // a build without FTS5: the LIKE path above is the proof
  assert.equal(b.view(S.SYSTEM).search('catalogue').length, 1);
  b.close();
});

test('WAL, a copy of the store while it is open, the audit\'s closed kinds, and the sign-ins in their own file', async () => {
  const s = S.openStore(storeFile());
  assert.equal(s.wal, true);
  const num = s.addNumber({ kind: 'qr', label: 'Shop' });
  const t = fakeTransport({ number: num, linked: true });
  await t.start(async (ev) => s.ingest(ev));
  await t.inbound({ text: 'hello', person: fakePerson(9) });
  assert.throws(() => s.audit({ kind: 'whatever', actor: 'owner' }), /not an audit kind/);
  s.audit({ kind: 'send', actor: 'person:ravi', number: num, detail: { hash: 'h' } });
  const copy = path.join(tmp, 'copy', 'desk.sqlite');
  await s.backup(copy);
  const c = S.openStore(copy);
  assert.equal(c.view(S.SYSTEM).search('hello').length, 1);
  c.close();
  if (process.platform !== 'win32') assert.equal(fs.statSync(copy).mode & 0o777, 0o600);
  s.close();
  const si = S.openSignins(signinFile());
  assert.equal(si.version, 1);
  assert.deepEqual(tables(si.db), ['person_device', 'signin']);
  si.close();
  assert.ok(signinFile().startsWith(path.join(home, 'cfg', 'desk') + path.sep), 'in the key folder <config>/desk');
  assert.ok(storeFile().startsWith(path.join(home, 'state', 'desk') + path.sep), 'in the data folder <state>/desk');
});
