// Desk's server where a person's press or a failing store could lose data or end Desk: a member's merge and the
// owner's delete keep a chat on a number the member does not see; a sign-in store that fails answers 500 on the live
// socket and Desk goes on; the step after an event (Tia's draft) never holds the next event of its number; assign by
// hand only to a person who sees the number; delete everything of a contact takes his group messages and their files
// too; Delete Desk's data logs the QR links out; a sent upload goes, and one never sent goes after a day.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import WebSocket from 'ws';

const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hdkd-')));
const home = path.join(tmp, 'h');
Object.assign(process.env, { HOME: home, USERPROFILE: home, HOPRIG_CONFIG_DIR: path.join(home, 'c'), HOPRIG_STATE_DIR: path.join(home, 's') });
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

const { kit } = await import('./kit.mjs');
const { SYSTEM } = await import('../../../src/desk/store.mjs');
const { mediaDir } = await import('../../../src/desk/paths.mjs');
const { fakePerson } = await import('../fakes/transport.mjs');

const HOUR = 3_600_000;
let selfNo = 0;
async function linked(k, owner, label = 'Shop QR') {
  const r = await k.call('POST', '/api/numbers/link', { cookie: owner, body: { label } });
  assert.equal(r.status, 200, r.text);
  const t = k.fakes.get(r.json.number);
  selfNo += 1; // each number its own phone: one phone is one number in Inbox
  await t.scan({ externalId: `9000${String(selfNo).padStart(6, '0')}@lid`, phone: `91888${String(selfNo).padStart(7, '0')}`, name: label });
  return { n: r.json.number, t };
}
const sys = (k) => k.store.view(SYSTEM);
const chatOf = (k, n, person, kind = 'direct') => sys(k).get('SELECT * FROM chat WHERE number_id = ? AND kind = ? AND (? = \'group\' OR thread = ?) AND number_id IN (SELECT id FROM seen)', n, kind, kind, fakePerson(person).externalId);
const count = (k, chat) => sys(k).get('SELECT count(*) AS c FROM message WHERE chat_id = ? AND chat_id IN (SELECT id FROM chat WHERE number_id IN (SELECT id FROM seen))', chat).c;

test('a member merge and then the owner delete keep the chat on a number the member does not see', async () => {
  const k = await kit(tmp);
  try {
    const owner = await k.owner();
    const own = await linked(k, owner, 'Owner only');
    const team = await linked(k, owner, 'Team');
    assert.equal((await k.call('POST', `/api/numbers/${team.n}`, { cookie: owner, body: { seenBy: 'team' } })).status, 200);
    await own.t.inbound({ text: 'on the owner number', person: 1 });
    await team.t.inbound({ text: 'on the team number', person: 3 });
    await team.t.inbound({ text: 'another customer', person: 4 });
    const a = chatOf(k, own.n, 1);
    const a2 = chatOf(k, team.n, 3);
    const b = chatOf(k, team.n, 4);
    // The owner knows contacts 1 and 3 are one person: he merges them.
    assert.equal((await k.call('POST', `/api/contacts/${a.contact_id}/merge`, { cookie: owner, body: { with: a2.contact_id } })).status, 200);
    // A member sees that person through the team number and merges him into contact B.
    const ravi = await k.member('p_ravi', owner);
    const m = await k.call('POST', `/api/contacts/${b.contact_id}/merge`, { cookie: ravi.cookie, body: { with: a.contact_id } });
    assert.equal(m.status, 200, m.text);
    assert.equal(chatOf(k, own.n, 1).contact_id, a.contact_id, 'the owner-only chat stays with its contact');
    assert.equal(count(k, a.id), 1, 'its messages before the delete of B');
    assert.equal((await k.call('POST', `/api/contacts/${b.contact_id}/delete`, { cookie: owner, body: { confirm: true } })).status, 200);
    assert.equal(count(k, a.id), 1, 'its messages after the delete of B');
    assert.equal((await k.call('GET', `/api/contacts/${a.contact_id}`, { cookie: owner })).status, 200, 'and the contact is still there');
  } finally {
    await k.close();
  }
});

test('a sign-in store that fails: the live socket is refused with 500 and Inbox keeps answering', async () => {
  const k = await kit(tmp);
  let closed = false;
  try {
    const owner = await k.owner();
    k.signin.close(); // a broken or locked signin.sqlite: every read of it throws
    closed = true;
    const status = await new Promise((resolve) => {
      const ws = new WebSocket(`ws://127.0.0.1:${k.running.port}/live`, { headers: { cookie: owner, host: 'shop-desk.example.test', origin: 'https://shop-desk.example.test' } });
      ws.on('unexpected-response', (_q, res) => resolve(res.statusCode));
      ws.on('open', () => (ws.close(), resolve('open')));
      ws.on('error', () => resolve('error'));
    });
    assert.equal(status, 500);
    assert.ok(k.logs.some((l) => /sign-in/.test(l)), `said in the log: ${k.logs.join(' | ')}`);
    assert.equal((await k.call('GET', '/api/me', { cookie: owner })).status, 500, 'Inbox is still there');
  } finally {
    if (closed) {
      await k.running.close();
      k.store.close();
    } else await k.close();
  }
});

test('the step after an event (Tia drafts by herself) does not hold the next events of the number; it runs in order', async () => {
  const k = await kit(tmp);
  try {
    const owner = await k.owner();
    const { t } = await linked(k, owner);
    let release;
    const gate = new Promise((r) => {
      release = r;
    });
    const steps = [];
    k.desk.parts.onIngest = async (result, ev) => {
      steps.push(`start ${ev.message?.body}`);
      if (ev.message?.body === 'first') await gate;
      steps.push(`end ${ev.message?.body}`);
    };
    const held = (p) => Promise.race([p.then(() => 'stored'), new Promise((r) => setTimeout(() => r('held'), 300))]);
    assert.equal(await held(t.inbound({ text: 'first', person: 1 })), 'stored');
    assert.equal(await held(t.inbound({ text: 'second', person: 1 })), 'stored', 'the next message is stored while Tia works');
    assert.equal(count(k, chatOf(k, t.number, 1).id), 2);
    assert.deepEqual(steps, ['start first'], 'the second step waits for the first');
    release();
    for (let i = 0; i < 50 && steps.length < 4; i += 1) await new Promise((r) => setTimeout(r, 10));
    assert.deepEqual(steps, ['start first', 'end first', 'start second', 'end second']);
  } finally {
    k.desk.parts.onIngest = undefined;
    await k.close();
  }
});

test('assign by hand only to a person who sees the number', async () => {
  const k = await kit(tmp);
  try {
    const owner = await k.owner();
    const { n, t } = await linked(k, owner);
    await t.inbound({ text: 'hello', person: 1 });
    const c = chatOf(k, n, 1);
    await k.member('p_ravi', owner);
    k.calls.length = 0;
    const r = await k.call('POST', `/api/chats/${c.id}/assign`, { cookie: owner, body: { person: 'p_ravi' } });
    assert.deepEqual([r.status, r.json.error], [409, 'not-shared'], 'the number is the owner\'s only');
    await new Promise((x) => setImmediate(x));
    assert.ok(!k.calls.some((x) => x.route === 'POST /api/desk/tell'), 'nobody is told of a chat he cannot open');
    assert.equal(sys(k).get('SELECT assignee FROM contact WHERE id = ?  AND id IN (SELECT contact_id FROM chat WHERE number_id IN (SELECT id FROM seen))', c.contact_id).assignee, null);
    assert.equal((await k.call('POST', `/api/numbers/${n}`, { cookie: owner, body: { seenBy: 'team' } })).status, 200);
    assert.equal((await k.call('POST', `/api/chats/${c.id}/assign`, { cookie: owner, body: { person: 'p_ravi' } })).status, 200, 'shared: given');
    assert.equal((await k.call('POST', `/api/chats/${c.id}/assign`, { cookie: owner, body: { person: 'p_nobody' } })).status, 404);
    assert.equal((await k.call('POST', `/api/chats/${c.id}/assign`, { cookie: owner, body: {} })).status, 200, 'nobody');
  } finally {
    await k.close();
  }
});

test('delete everything of a contact takes his messages in groups and their files too; the others stay', async () => {
  const k = await kit(tmp);
  try {
    const owner = await k.owner();
    const { n, t } = await linked(k, owner);
    await t.inbound({ text: 'direct words', person: 1 });
    await t.inbound({ text: 'his group words', person: 1, group: true, media: 'image/png' });
    await t.inbound({ text: 'another member', person: 2, group: true });
    const c = chatOf(k, n, 1);
    const g = chatOf(k, n, 1, 'group');
    const his = sys(k).get("SELECT id FROM message WHERE chat_id = ? AND body = 'his group words' AND chat_id IN (SELECT id FROM chat WHERE number_id IN (SELECT id FROM seen))", g.id).id;
    fs.mkdirSync(mediaDir(), { recursive: true });
    fs.writeFileSync(path.join(mediaDir(), his), 'made-up group picture'); // fetched on a tap
    const up = await k.call('POST', `/api/chats/${c.id}/upload`, { cookie: owner, raw: '%PDF-1.4 made-up', headers: { 'content-type': 'application/pdf' } });
    assert.equal(up.status, 200, up.text);
    assert.equal((await k.call('POST', `/api/contacts/${c.contact_id}/delete`, { cookie: owner, body: { confirm: true } })).status, 200);
    assert.deepEqual(sys(k).all('SELECT body FROM message WHERE chat_id = ? AND chat_id IN (SELECT id FROM chat WHERE number_id IN (SELECT id FROM seen))', g.id).map((m) => m.body), ['another member'], 'his group message is gone');
    assert.equal(fs.existsSync(path.join(mediaDir(), his)), false, 'and its file');
    assert.equal(fs.existsSync(path.join(mediaDir(), 'uploads', up.json.file)), false, 'and a file uploaded for his chat');
    assert.deepEqual((await k.call('GET', '/api/search?q=group', { cookie: owner })).json.hits, []);
  } finally {
    await k.close();
  }
});

test('Delete Inbox data logs each QR link out on WhatsApp before its keys go', async () => {
  const k = await kit(tmp);
  try {
    const owner = await k.owner();
    const { t } = await linked(k, owner);
    let out = 0;
    const logout = t.logout;
    t.logout = async () => {
      out += 1;
      return logout();
    };
    assert.equal((await k.call('POST', '/api/data/delete', { cookie: owner, body: { computer: 'test-computer' } })).status, 200);
    assert.equal(out, 1, 'the phone no longer keeps a dead linked device');
  } finally {
    await k.close();
  }
});

test('uploads: a sent file leaves the uploads folder; one never sent goes after a day; one still queued stays', async () => {
  const k = await kit(tmp);
  try {
    const owner = await k.owner();
    const { n, t } = await linked(k, owner);
    await t.inbound({ text: 'send the menu', person: 1 });
    const c = chatOf(k, n, 1);
    const upload = async () => (await k.call('POST', `/api/chats/${c.id}/upload`, { cookie: owner, raw: '%PDF-1.4 made-up', headers: { 'content-type': 'application/pdf' } })).json.file;
    const up = path.join(mediaDir(), 'uploads');
    const sent = await upload();
    assert.equal((await k.call('POST', `/api/chats/${c.id}/send`, { cookie: owner, body: { key: 'u1', file: sent } })).status, 200);
    await k.settle();
    assert.equal(t.sent.length, 1);
    const msg = sys(k).get("SELECT id FROM message WHERE chat_id = ? AND direction = 'out' AND chat_id IN (SELECT id FROM chat WHERE number_id IN (SELECT id FROM seen))", c.id).id;
    assert.ok(fs.existsSync(path.join(mediaDir(), msg)), 'the copy for the page stays');
    assert.deepEqual(fs.readdirSync(up).filter((f) => f.startsWith(sent)), [], 'the sent upload is gone');
    const never = await upload();
    const queued = await upload();
    t.send = async () => {
      throw Object.assign(new Error('later'), { code: 'network', retry: true });
    };
    assert.equal((await k.call('POST', `/api/chats/${c.id}/send`, { cookie: owner, body: { key: 'u2', file: queued } })).status, 200);
    k.now.t += 2 * HOUR;
    k.desk.cleanUploads();
    assert.ok(fs.existsSync(path.join(up, never)), 'an hour old: kept (the person may still send it)');
    k.now.t += 24 * HOUR;
    k.desk.cleanUploads();
    assert.equal(fs.existsSync(path.join(up, never)), false, 'never sent, a day old: gone');
    assert.equal(fs.existsSync(path.join(up, `${never}.json`)), false);
    assert.ok(fs.existsSync(path.join(up, queued)), 'still in the outbox: kept');
  } finally {
    await k.close();
  }
});

test('Needs a new token: the owner pastes a new token for the same API number; it starts again, no new number', async () => {
  const k = await kit(tmp);
  try {
    const owner = await k.owner();
    const r = await k.call('POST', '/api/numbers/api', { cookie: owner, body: { label: 'Shop API', phoneNumberId: '106540352242922', token: ['EAAnew', 'TOKENVALUE', '01'].join(''), appSecret: 'made-up' } });
    assert.equal(r.status, 200, r.text);
    const n = r.json.number.id;
    await k.fakes.get(n).end('token', { code: 190, relink: true });
    assert.equal(sys(k).get('SELECT state FROM number WHERE id = ? AND id IN (SELECT id FROM seen)', n).state, 'token');
    const p = await k.call('POST', `/api/numbers/${n}/token`, { cookie: owner, body: { token: ['EAAother', 'TOKENVALUE', '02'].join('') } });
    assert.equal(p.status, 200, p.text);
    assert.equal(p.json.number.id, n, 'the same number: its callback and its chats stay');
    assert.deepEqual(k.calls.filter((x) => x.route === 'api.renew').map((x) => x.number), [n]);
    assert.equal(sys(k).get('SELECT count(*) AS c FROM number WHERE removed_at IS NULL AND id IN (SELECT id FROM seen)').c, 1);
    const ravi = await k.member('p_ravi', owner);
    assert.equal((await k.call('POST', `/api/numbers/${n}/token`, { cookie: ravi.cookie, body: { token: 'x' } })).status, 403, 'the owner only');
  } finally {
    await k.close();
  }
});
