// Inbox tools on the running server (src/desk/features/organise.mjs): done, snooze, star, pin, labels over one chat or
// many, the views, saved replies, send later and Undo. The fake transport plays the numbers; everything is made up.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hdo-')));
const home = path.join(tmp, 'h');
Object.assign(process.env, { HOME: home, USERPROFILE: home, HOPRIG_CONFIG_DIR: path.join(home, 'c'), HOPRIG_STATE_DIR: path.join(home, 's') });
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

const { SYSTEM } = await import('../../../src/desk/store.mjs');
const { loadFeatures } = await import('../../../src/desk/features/registry.mjs');
const organise = (await loadFeatures()).find((f) => f.name === 'organise');
const { LATE_MS, UNDO_MS } = await import('../../../src/desk/features/organise.mjs');
const { kit: plainKit, sample } = await import('./kit.mjs');
const { ROUTES, RECORDS } = await import('../../../src/desk/features/organise.list.mjs');
// `features: null`: the server loads Desk's own features, as it does for the owner.
const kit = (dir) => plainKit(dir, { features: null });

const HOUR = 3_600_000;

/** A desk with a QR number and two contacts who wrote, the first before the second. */
async function seeded() {
  const k = await kit(tmp);
  const owner = await k.owner();
  const number = (await k.call('POST', '/api/numbers/link', { cookie: owner, body: { label: 'Shop' } })).json.number;
  const t = k.fakes.get(number);
  await t.scan();
  const say = async (person, text) => {
    k.now.t += 1000;
    await t.inbound({ person, text });
    await new Promise((r) => setTimeout(r, 20)); // the feature's step after an event
  };
  await say(1, 'first price');
  await say(2, 'second hello');
  const get = async (url, cookie = owner) => (await k.call('GET', url, { cookie })).json;
  const post = (url, body, cookie = owner) => k.call('POST', url, { cookie, body });
  const rows = async (query = '', cookie = owner) => (await get(`/api/inbox${query}`, cookie)).rows;
  const names = async (query, cookie) => (await rows(query, cookie)).map((r) => r.name);
  const id = async (name) => (await rows('?show=all')).find((r) => r.name === name).chat;
  const one = await id('Test Person 1');
  const two = await id('Test Person 2');
  const mark = (chats, action, extra = {}, cookie) => post('/api/organise/mark', { chats, action, ...extra }, cookie);
  return { k, owner, number, t, say, get, post, rows, names, mark, one, two };
}

test('done puts a chat away until the contact writes again; reopen brings it back', async () => {
  const s = await seeded();
  try {
    assert.equal((await s.mark([s.one], 'done')).status, 200);
    assert.deepEqual(await s.names(''), ['Test Person 2']);
    assert.deepEqual(await s.names('?show=waiting'), ['Test Person 2']);
    assert.deepEqual(await s.names('?view=done'), ['Test Person 1']);
    assert.equal((await s.get(`/api/chats/${s.one}`)).chat.extra.organise.done, true);
    await s.say(1, 'still there?');
    assert.deepEqual(await s.names(''), ['Test Person 1', 'Test Person 2']);
    assert.deepEqual(await s.names('?view=done'), []);
    assert.equal((await s.get(`/api/chats/${s.one}`)).chat.extra.organise.done, false);
    await s.mark([s.one, s.two], 'done');
    assert.deepEqual(await s.names(''), []);
    await s.mark([s.two], 'reopen');
    assert.deepEqual(await s.names(''), ['Test Person 2']);
  } finally {
    await s.k.close();
  }
});

test('snooze hides a chat until its time, and a time that is past or missing is refused', async () => {
  const s = await seeded();
  try {
    assert.equal((await s.mark([s.one], 'snooze')).json.error, 'bad-time');
    assert.equal((await s.mark([s.one], 'snooze', { until: s.k.now() - 1 })).json.error, 'bad-time');
    const until = s.k.now() + HOUR;
    assert.equal((await s.mark([s.one], 'snooze', { until })).status, 200);
    assert.deepEqual(await s.names(''), ['Test Person 2']);
    assert.deepEqual(await s.names('?view=snoozed'), ['Test Person 1']);
    assert.deepEqual(await s.names('?view=done'), []);
    assert.equal((await s.rows('?view=snoozed'))[0].extra.organise.snoozedUntil, until);
    s.k.now.t = until + 1;
    assert.deepEqual(await s.names(''), ['Test Person 2', 'Test Person 1']);
    assert.deepEqual(await s.names('?view=snoozed'), []);
  } finally {
    await s.k.close();
  }
});

test('pin leads the list, star and unread have their views, mark read clears the count', async () => {
  const s = await seeded();
  try {
    assert.deepEqual(await s.names(''), ['Test Person 2', 'Test Person 1']);
    await s.mark([s.one], 'pin');
    await s.mark([s.one], 'star');
    assert.deepEqual(await s.names(''), ['Test Person 1', 'Test Person 2']);
    assert.equal((await s.rows(''))[0].extra.organise.pinned, true);
    assert.deepEqual(await s.names('?view=starred'), ['Test Person 1']);
    assert.deepEqual(await s.names('?view=unread'), ['Test Person 2', 'Test Person 1']);
    await s.mark([s.two], 'read');
    assert.deepEqual(await s.names('?view=unread'), ['Test Person 1']);
    await s.mark([s.one], 'unpin');
    await s.mark([s.one], 'unstar');
    assert.deepEqual(await s.names(''), ['Test Person 2', 'Test Person 1']);
    assert.deepEqual(await s.names('?view=starred'), []);
    assert.deepEqual(await s.names('?view=ch-qr'), ['Test Person 2', 'Test Person 1']);
    assert.deepEqual(await s.names('?view=ch-api'), []);
  } finally {
    await s.k.close();
  }
});

test('labels and saved replies are the owner\'s to make and everyone\'s to use, only on chats each one sees', async () => {
  const s = await seeded();
  try {
    assert.equal((await s.post('/api/organise/labels', { name: ' New  lead ' })).status, 200);
    assert.equal((await s.post('/api/organise/labels', { name: 'new lead' })).json.error, 'label-taken');
    assert.equal((await s.post('/api/organise/replies', { title: 'Price', body: 'Our price list' })).status, 200);
    let lists = await s.get('/api/organise');
    assert.deepEqual([lists.labels.map((l) => l.name), lists.replies.map((r) => r.title)], [['New lead'], ['Price']]);
    const [label] = lists.labels;

    const ravi = await s.k.member('p_ravi', s.owner);
    assert.equal((await s.post('/api/organise/labels', { name: 'x' }, ravi.cookie)).status, 403);
    assert.equal((await s.mark([s.one], 'done', {}, ravi.cookie)).status, 404, 'a number he does not see');
    await s.post(`/api/numbers/${s.number}`, { seenBy: 'team' });
    assert.equal((await s.mark([s.one], 'label', { label: label.id }, ravi.cookie)).status, 200);
    assert.deepEqual(await s.names(`?view=label-${label.id}`, ravi.cookie), ['Test Person 1']);
    assert.deepEqual((await s.get(`/api/chats/${s.one}`, ravi.cookie)).chat.extra.organise.labels, [{ id: label.id, name: 'New lead' }]);
    // One chat that is not his to see refuses the whole press.
    assert.equal((await s.mark([s.two, 'h_none0000'], 'done', {}, ravi.cookie)).status, 404);
    assert.equal((await s.names('?view=done')).length, 0);

    await s.post('/api/organise/labels', { id: label.id, name: 'Lead' });
    assert.equal((await s.get('/api/organise')).labels[0].name, 'Lead');
    await s.post(`/api/organise/labels/${label.id}/delete`, {});
    lists = await s.get('/api/organise');
    await s.post(`/api/organise/replies/${lists.replies[0].id}/delete`, {});
    assert.deepEqual(await s.get('/api/organise'), { labels: [], replies: [] });
    assert.deepEqual(await s.names(`?view=label-${label.id}`), []);
  } finally {
    await s.k.close();
  }
});

test('send: held for Undo, then sent once; taken back it never goes', async () => {
  const s = await seeded();
  try {
    const send = (key, text, extra = {}) => s.post(`/api/organise/chats/${s.one}/send`, { key, text, ...extra });
    const held = (await send('k1', 'Hello there')).json;
    assert.equal(held.at, s.k.now() + UNDO_MS);
    await s.k.settle();
    assert.equal(s.t.sent.length, 0, 'nothing goes while Undo is open');
    const chat = await s.get(`/api/chats/${s.one}`);
    assert.deepEqual(chat.chat.extra.organise.scheduled, [{ id: held.outbox, at: held.at, mine: true }]);
    assert.deepEqual((await s.post(`/api/organise/outbox/${held.outbox}/undo`, {})).json, { text: 'Hello there' });
    s.k.now.t += UNDO_MS + 1;
    await s.k.settle();
    assert.equal(s.t.sent.length, 0);

    const again = (await send('k2', 'Hello again')).json;
    s.k.now.t += UNDO_MS + 1;
    await s.k.settle();
    assert.deepEqual(s.t.sent.map((m) => m.message.body), ['Hello again']);
    assert.equal((await s.post(`/api/organise/outbox/${again.outbox}/undo`, {})).json.error, 'already-sent');

    assert.equal((await send('k3', 'x', { at: s.k.now() - 5 })).json.error, 'bad-time');
    assert.equal((await send('k4', 'x', { at: s.k.now() + 30 * HOUR })).json.error, 'window-later', 'the reply window closes first');
    assert.equal((await send('k5', '   ')).json.error, 'nothing-to-send');
  } finally {
    await s.k.close();
  }
});

test('a scheduled message stops when the contact says STOP, and one found long late is not sent', async () => {
  const s = await seeded();
  try {
    const at = s.k.now() + 2 * HOUR;
    const send = (chat, key) => s.post(`/api/organise/chats/${chat}/send`, { key, text: 'See you', at });
    const stopped = (await send(s.one, 'k1')).json;
    const late = (await send(s.two, 'k2')).json;
    const state = (id) => s.k.store.view(SYSTEM).get('SELECT state, error FROM outbox WHERE id = ? AND number_id IN (SELECT id FROM seen)', id);
    s.k.store.view(SYSTEM).run("UPDATE contact SET opted_out = 1 WHERE id = (SELECT contact_id FROM chat WHERE id = ? AND number_id IN (SELECT id FROM seen))", s.one);
    await s.say(1, 'STOP');
    assert.deepEqual({ ...state(stopped.outbox) }, { state: 'failed', error: 'opted-out' });
    assert.equal(state(late.outbox).state, 'queued');
    s.k.now.t = at + LATE_MS + 1;
    organise.start(s.k.desk);
    assert.deepEqual({ ...state(late.outbox) }, { state: 'failed', error: 'missed' });
    await s.k.settle();
    assert.equal(s.t.sent.length, 0);
  } finally {
    await s.k.close();
  }
});

test('each route needs a sign-in and Inbox\'s own page; the owner\'s refuse a member; a number not seen shows and changes nothing', async () => {
  const s = await seeded();
  try {
    const held = (await s.post(`/api/organise/chats/${s.one}/send`, { key: 'k1', text: 'SECRETTEXT', at: s.k.now() + HOUR })).json.outbox;
    const ravi = await s.k.member('p_ravi', s.owner);
    const params = { chat: s.one, outbox: held, label: 'l_none0000', reply: 's_none0000' };
    const special = { 'organise-mark': { chats: [s.one], action: 'done' }, 'organise-later': { key: 'k2', text: 'x' } };
    const dump = () => JSON.stringify(['chat', 'outbox', 'chat_mark'].map((t) => s.k.store.view(SYSTEM).all(`SELECT * FROM ${t} WHERE ${t === 'chat' ? 'number_id IN (SELECT id FROM seen)' : 'chat_id IN (SELECT id FROM chat WHERE number_id IN (SELECT id FROM seen))'}`)));
    const before = dump();
    assert.equal(ROUTES.length, 8);
    for (const r of ROUTES) {
      const url = r.path.replace(/:([a-z]+)/g, (_, n) => params[n]);
      const body = r.body === null ? undefined : special[r.name] ?? sample(r.body, RECORDS);
      const call = (more) => s.k.call(r.method, url, { body, ...more });
      assert.equal((await call({})).status, 401, `${r.name} without a sign-in`);
      if (r.method === 'POST') assert.equal((await call({ cookie: s.owner, headers: { origin: 'https://other.example.test' } })).status, 403, `${r.name} from another site`);
      const got = await call({ cookie: ravi.cookie });
      if (r.who === 'owner') assert.equal(got.status, 403, r.name);
      else if (r.name !== 'organise-lists') assert.equal(got.status, 404, `${r.name}: ${got.text}`);
      assert.ok(!got.text.includes('SECRETTEXT'), r.name);
    }
    assert.equal(dump(), before);
  } finally {
    await s.k.close();
  }
});
