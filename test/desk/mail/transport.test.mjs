// The email transport over a real store, with stand-in libraries: first round as history, new mail as messages, blocked
// senders, sending (headers, aliases, no double send), what a rule may never answer, a refused password.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hd-mail-')));
const home = path.join(tmp, 'h');
Object.assign(process.env, { HOME: home, USERPROFILE: home, HOPRIG_CONFIG_DIR: path.join(home, 'c'), HOPRIG_STATE_DIR: path.join(home, 's') });
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

const { openStore, SYSTEM } = await import('../../../src/desk/store.mjs');
const { createTransport } = await import('../../../src/desk/mail/transport.mjs');
const { writeAccount, serverOk } = await import('../../../src/desk/mail/account.mjs');
const { stateOf } = await import('../../../src/desk/mail/state.mjs');
const { missingParts } = await import('../../../src/desk/transport.mjs');
const { fakeLibs } = await import('./fakelibs.mjs');

let n = 0;
async function account() {
  const libs = fakeLibs();
  const store = openStore(path.join(tmp, `s${(n += 1)}.sqlite`));
  const number = store.addNumber({ kind: 'email', label: 'Shop mail' });
  writeAccount(number, { address: 'shop@mail.example.test', user: 'shop@mail.example.test', password: 'made-up', imap: { host: 'imap.example.test', port: 993, security: 'tls' }, smtp: { host: 'smtp.example.test', port: 465, security: 'tls' } });
  const t = createTransport({ number, kind: 'email', store }, { load: libs.load });
  const events = [];
  await t.start(async (ev) => {
    events.push(ev);
    store.ingest(ev);
  });
  const rows = (sql) => store.view(SYSTEM).all(sql);
  const messages = () => rows('SELECT message.* FROM message JOIN chat ON chat.id = message.chat_id WHERE chat.number_id IN (SELECT id FROM seen) ORDER BY message.at, message.rowid');
  const chat = () => rows('SELECT thread, kind FROM chat WHERE number_id IN (SELECT id FROM seen)')[0];
  return { libs, store, number, t, events, messages, chat };
}

test('it keeps the contract; only a server on this computer may go without encryption', async () => {
  const a = await account();
  assert.deepEqual(missingParts(a.t, ['older', 'part']), []);
  assert.deepEqual([serverOk('127.0.0.1', 1143, 'none'), serverOk('mail.example.test', 143, 'none'), serverOk('a b', 993, 'tls')], [true, false, false]);
  a.store.close();
});

test('the first round is history; a later mail is a message with its subject, cleaned HTML and files; a blocked sender is not stored', async () => {
  const a = await account();
  a.libs.arrive({ subject: 'Old' });
  await a.t.sync();
  assert.deepEqual(a.events.map((e) => e.type), ['linked', 'history']);
  assert.equal(a.messages()[0].history, 1);
  a.libs.arrive({ html: '<p onclick=x>Hi<script>x</script></p>', files: [{ name: 'order.pdf', data: 'PDF' }] });
  stateOf(a.store, a.number).set('blocked', ['@spam.example.test']);
  a.libs.arrive({ from: 'x@spam.example.test' });
  await a.t.sync();
  await a.t.sync();
  const got = a.messages();
  assert.equal(got.length, 2);
  assert.deepEqual([got[1].direction, got[1].subject, got[1].html, got[1].body], ['in', 'Price', '<p>Hi</p>', 'What is the price?']);
  const extra = JSON.parse(got[1].extra);
  assert.equal((await a.t.part(extra, '3', { maxBytes: 100 })).bytes.toString(), 'PDF');
  await assert.rejects(a.t.part(extra, '9', { maxBytes: 100 }), (e) => e.code === 'rejected');
  await assert.rejects(a.t.part(extra, '3', { maxBytes: 1 }), (e) => e.code === 'too-big');
  a.store.close();
});

test('a reply goes from the alias he wrote to, answers his mail, once; a sent copy is kept', async () => {
  const a = await account();
  await a.t.sync();
  stateOf(a.store, a.number).set('aliases', ['sales@mail.example.test']);
  a.libs.arrive({ to: 'sales@mail.example.test' });
  await a.t.sync();
  const chat = a.chat();
  const first = await a.t.send(chat, { key: 'k1', body: '100 rupees' });
  const again = await a.t.send(chat, { key: 'k1', body: '100 rupees' });
  assert.deepEqual(again, first);
  assert.equal(a.libs.sent.length, 1);
  const { mail, envelope } = a.libs.sent[0];
  assert.deepEqual([envelope.from, envelope.to, mail.subject], ['sales@mail.example.test', ['ravi@buyer.example.test'], 'Re: Price']);
  assert.match(mail.inReplyTo, /^<m\d+@buyer\.example\.test>$/);
  assert.equal(a.libs.appended.length, 1);
  a.store.close();
});

test('a send that failed: refused stays refused, a lost answer after the text is not sent again, a network fault retries', async () => {
  const a = await account();
  a.libs.arrive();
  await a.t.sync();
  for (const [err, code] of [[{ responseCode: 550 }, 'rejected'], [{ command: 'DATA' }, 'rejected'], [{ code: 'EAUTH' }, 'token'], [{ responseCode: 552 }, 'too-big'], [{ code: 'ECONNECTION' }, 'network']]) {
    a.libs.failSend = Object.assign(new Error('x'), err);
    await assert.rejects(a.t.send(a.chat(), { key: `f-${code}-${Math.random()}`, body: 'x' }), (e) => e.code === code, code);
  }
  a.store.close();
});

test('a rule never answers a list, a machine or an old mail, and one address once a day', async () => {
  const a = await account();
  await a.t.sync();
  const rule = (key) => a.t.send(a.chat(), { key, body: 'auto' }, { author: 'rule' });
  a.libs.arrive({ headers: 'List-Id: <x.example.test>\r\n' });
  await a.t.sync();
  await assert.rejects(rule('r1'), (e) => e.code === 'rejected');
  a.libs.arrive({ at: Date.now() + 1 });
  await a.t.sync();
  await rule('r2');
  assert.equal(a.libs.sent[0].mail.headers['Auto-Submitted'], 'auto-replied');
  await assert.rejects(rule('r3'), (e) => e.code === 'rejected');
  a.store.close();
});

test('a server that is down is retried; a refused password ends the link until the owner mends it', async () => {
  const a = await account();
  a.libs.down = true;
  await a.t.sync();
  assert.equal(a.t.status().state, 'retrying');
  a.libs.down = false;
  a.libs.failAuth = true;
  await a.t.sync();
  assert.equal(a.t.status().state, 'ended');
  assert.deepEqual([a.events.at(-1).type, a.events.at(-1).relink], ['ended', true]);
  await assert.rejects(a.t.send({ thread: 'x@y.test', kind: 'direct' }, { key: 'k', body: 'x' }), (e) => e.code === 'not-linked');
  a.store.close();
});
