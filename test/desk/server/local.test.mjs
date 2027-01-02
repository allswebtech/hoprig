// The join of Desk (0.7.0): the local routes `hoprig desk link | unlink | export` call (localapi.mjs TO_DESK), answered
// by Desk's server over its local socket with the same steps as the owner's pages; and a person told on Telegram only
// when the owner approved the class for him (tell.mjs tellPerson: held, so the dashboard is never asked).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hdjl-')));
const home = path.join(tmp, 'h');
Object.assign(process.env, { HOME: home, USERPROFILE: home, HOPRIG_CONFIG_DIR: path.join(home, 'c'), HOPRIG_STATE_DIR: path.join(home, 's') });
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

const { kit } = await import('./kit.mjs');
const { callDesk, TO_DESK } = await import('../../../src/desk/localapi.mjs');
const { SYSTEM } = await import('../../../src/desk/store.mjs');
const { deskDataDir, exportsDir, linkDir } = await import('../../../src/desk/paths.mjs');

test('the local routes of hoprig desk are in the seam', () => {
  for (const r of ['POST /local/link', 'POST /local/unlink', 'POST /local/export']) assert.ok(Object.hasOwn(TO_DESK, r), r);
});

test('link: a new QR number, its QR until the phone links, then open; by phone the pairing code', async () => {
  const k = await kit(tmp);
  const ask = (body) => callDesk('POST /local/link', body, { key: k.key, socket: k.socket });
  try {
    const a = await ask({});
    assert.equal(a.state, 'qr');
    assert.equal(a.qr, `2@fake-qr-${a.number}`);
    assert.equal(k.store.view(SYSTEM).get('SELECT kind, label FROM number WHERE id = ? AND id IN (SELECT id FROM seen)', a.number).kind, 'qr');
    assert.deepEqual(await ask({ number: a.number }), { number: a.number, state: 'qr', qr: a.qr }, 'asked again: the same QR');
    await k.fakes.get(a.number).scan();
    assert.deepEqual(await ask({ number: a.number }), { number: a.number, state: 'open' });
    const b = await ask({ phone: '919990000001' });
    assert.deepEqual(b, { number: b.number, state: 'code', code: 'ABCD1234' });
    await k.fakes.get(b.number).end('logged-out');
    assert.equal((await ask({ number: b.number })).state, 'ended');
    assert.equal((await ask({ number: 'n_none00000' })).state, 'ended', 'a number Inbox does not have');
    const audit = k.store.view(SYSTEM).all('SELECT actor FROM event WHERE kind = ?', 'number-add').map((r) => r.actor);
    assert.deepEqual(audit, ['owner', 'owner']);
    assert.ok(!JSON.stringify(k.logs).includes('fake-qr'), 'the QR is never logged');
  } finally {
    await k.close();
  }
});

test('unlink: logged out, its keys gone, its chats kept; a number Inbox does not have is unknown', async () => {
  const k = await kit(tmp);
  try {
    const a = await callDesk('POST /local/link', {}, { key: k.key, socket: k.socket });
    const t = k.fakes.get(a.number);
    await t.scan();
    await t.inbound({ text: 'hello' });
    fs.mkdirSync(linkDir(a.number), { recursive: true });
    fs.writeFileSync(path.join(linkDir(a.number), 'auth.sqlite'), 'made-up keys');
    assert.deepEqual(await callDesk('POST /local/unlink', { number: a.number }, { key: k.key, socket: k.socket }), { state: 'unlinked' });
    assert.equal(fs.existsSync(linkDir(a.number)), false, 'the link\'s keys are deleted');
    assert.equal(t.status().state, 'off', 'the number stopped');
    const sys = k.store.view(SYSTEM);
    assert.ok(sys.get('SELECT removed_at FROM number WHERE id = ? AND id IN (SELECT id FROM seen)', a.number).removed_at > 0);
    assert.equal(sys.get('SELECT count(*) AS c FROM message WHERE chat_id IN (SELECT id FROM chat WHERE number_id IN (SELECT id FROM seen))').c, 1, 'its chats stay as history');
    assert.deepEqual(await callDesk('POST /local/unlink', { number: a.number }, { key: k.key, socket: k.socket }), { state: 'unknown' });
  } finally {
    await k.close();
  }
});

test('export: one file in Inbox\'s own folder (600), of all or of one contact; an unknown contact is 404', async () => {
  const k = await kit(tmp);
  try {
    const a = await callDesk('POST /local/link', {}, { key: k.key, socket: k.socket });
    const t = k.fakes.get(a.number);
    await t.scan();
    await t.inbound({ text: 'made-up customer words', person: 1 });
    await t.inbound({ text: 'another', person: 2 });
    const all = await callDesk('POST /local/export', {}, { key: k.key, socket: k.socket });
    assert.ok(all.file.startsWith(exportsDir() + path.sep) && exportsDir().startsWith(deskDataDir()));
    if (process.platform !== 'win32') assert.equal(fs.statSync(all.file).mode & 0o777, 0o600);
    const v = JSON.parse(fs.readFileSync(all.file, 'utf8'));
    assert.equal(fs.statSync(all.file).size, all.bytes);
    assert.equal(v.contacts.length, 2);
    assert.deepEqual(v.numbers.map((n) => n.id), [a.number]);
    const contact = v.contacts.find((c) => c.chats[0].messages[0].body === 'made-up customer words').id;
    const one = await callDesk('POST /local/export', { contact }, { key: k.key, socket: k.socket });
    const w = JSON.parse(fs.readFileSync(one.file, 'utf8'));
    assert.deepEqual(w.contacts.map((c) => c.id), [contact]);
    await assert.rejects(callDesk('POST /local/export', { contact: 'c_none00000' }, { key: k.key, socket: k.socket }), { status: 404 });
    assert.equal(k.store.view(SYSTEM).get("SELECT count(*) AS c FROM event WHERE kind = 'export'").c, 2, 'each export is audited');
  } finally {
    await k.close();
  }
});

test('a person the owner has not approved the Telegram class for is never told: held, his link shown to copy', async () => {
  const k = await kit(tmp);
  try {
    const owner = await k.owner();
    assert.equal((await k.call('POST', '/api/people/p_ravi/add', { cookie: owner, body: {} })).status, 200);
    k.store.view(SYSTEM).run("UPDATE person SET tell = 0 WHERE id = 'p_ravi'");
    const l = await k.call('POST', '/api/people/p_ravi/link', { cookie: owner, body: {} });
    assert.equal(l.status, 200);
    assert.equal(l.json.sent, false);
    assert.match(l.json.link, /#signin=[A-Za-z0-9_-]{43}$/);
    const a = await callDesk('POST /local/link', {}, { key: k.key, socket: k.socket });
    const t = k.fakes.get(a.number);
    await t.scan();
    await t.inbound({ text: 'hello' });
    const chat = k.store.view(SYSTEM).get('SELECT id FROM chat WHERE number_id = ? AND number_id IN (SELECT id FROM seen)', a.number).id;
    assert.equal((await k.call('POST', `/api/numbers/${a.number}`, { cookie: owner, body: { seenBy: 'team' } })).status, 200, 'a chat is given only to a person who sees its number');
    assert.equal((await k.call('POST', `/api/chats/${chat}/assign`, { cookie: owner, body: { person: 'p_ravi' } })).status, 200);
    await new Promise((r) => setTimeout(r, 20));
    assert.deepEqual(k.calls.filter((c) => c.route === 'POST /api/desk/tell'), [], 'the dashboard was never asked to tell him');
    k.store.view(SYSTEM).run("UPDATE person SET tell = 1 WHERE id = 'p_ravi'");
    assert.equal((await k.call('POST', `/api/chats/${chat}/assign`, { cookie: owner, body: { person: 'p_ravi' } })).status, 200);
    await new Promise((r) => setTimeout(r, 20));
    const told = k.calls.filter((c) => c.route === 'POST /api/desk/tell');
    assert.deepEqual(told.map((c) => [c.body.kind, c.body.link]), [['chat-given', `https://shop-desk.example.test/#chat=${chat}`]]);
  } finally {
    await k.close();
  }
});
