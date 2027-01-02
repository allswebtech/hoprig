// The Meta channels against a fake Graph: connecting, what a round brings, replies, publishing.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hoprig-desk-meta-')));
const home = path.join(tmp, 'home');
Object.assign(process.env, { HOME: home, USERPROFILE: home, HOPRIG_CONFIG_DIR: path.join(home, 'c'), HOPRIG_STATE_DIR: path.join(home, 's') });
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

const { fakeGraph, TOKEN, APP_SECRET, PAGE_ID, IG_ID } = await import('./fakegraph.mjs');
const { wire, writeKeys, readKeys } = await import('../../../src/desk/meta/client.mjs');
const { createTransport } = await import('../../../src/desk/meta/transport.mjs');
const { openStore, SYSTEM } = await import('../../../src/desk/store.mjs');
const { mediaDir } = await import('../../../src/desk/paths.mjs');
const { missingParts } = await import('../../../src/desk/transport.mjs');
const { channelOf } = await import('../../../src/desk/channels/registry.mjs');
const instagram = (await import('../../../src/desk/meta/publish-instagram.mjs')).default;
const page = (await import('../../../src/desk/meta/publish-page.mjs')).default;
const tickets = await import('../../../src/desk/meta/tickets.mjs');
const list = await import('../../../src/desk/features/meta.list.mjs');
const feature = (await import('../../../src/desk/features/meta.mjs')).default;
const { kit } = await import('../server/kit.mjs');

const g = await fakeGraph();
wire.base = g.base;
test.after(() => g.close());

const T0 = Date.parse('2027-01-02T10:00:00+0000');
const when = (min) => new Date(T0 + min * 60_000).toISOString().replace('.000Z', '+0000');
const keysOf = (kind) => ({ token: TOKEN, appSecret: APP_SECRET, pageId: PAGE_ID, selfId: kind === 'instagram' ? IG_ID : PAGE_ID, username: kind === 'instagram' ? 'testshop' : null, name: 'Test Page' });
const dm = (id, min, from, to, message, extra = {}) => ({ id, created_time: when(min), from: { id: from, name: 'Test Person' }, to: { data: [{ id: to, name: 'Test Person' }] }, message, ...extra });

/** A transport on a real store, with a poll the test runs itself. */
async function account(kind, { now = () => T0, keys = keysOf(kind) } = {}) {
  const store = openStore(':memory:');
  const number = store.addNumber({ kind, label: 'Test' });
  if (keys) writeKeys(number, keys);
  let job = null;
  const poll = { every: (run) => (job = run), kick() {}, stop: () => (job = null) };
  const t = createTransport({ number, kind, store, poll, now, sleep: async () => {} });
  const events = [];
  await t.start(async (ev) => {
    events.push(ev);
    return store.ingest(ev);
  });
  const sys = store.view(SYSTEM);
  return {
    t, store, number, events,
    round: () => job?.(),
    polling: () => !!job,
    messages: () => sys.all('SELECT message.external_id, message.direction, message.history, message.body, chat.thread, chat.kind FROM message JOIN chat ON chat.id = message.chat_id WHERE chat.number_id IN (SELECT id FROM seen) ORDER BY message.at'),
  };
}

test('the three channels keep the contract', async () => {
  for (const kind of ['instagram', 'messenger', 'fbpage']) {
    const a = await account(kind);
    assert.deepEqual(missingParts(a.t, channelOf(kind).methods), []);
    await a.t.stop();
    assert.equal(a.polling(), false);
  }
});

test('direct messages: what was there is history, what comes later is live, nothing twice', async () => {
  let updated = when(-5);
  const thread = [dm('mid_1', -10, 'psid_1', PAGE_ID, 'old question'), dm('mid_2', -5, PAGE_ID, 'psid_1', 'old answer')];
  g.st.data[`GET /${PAGE_ID}/conversations?messenger`] = () => ({ data: [{ id: 't_1', updated_time: updated }] });
  g.st.data['GET /t_1'] = () => ({ messages: { data: [...thread].reverse() } });
  const a = await account('messenger');
  await a.round();
  assert.equal(a.t.status().state, 'open');
  assert.deepEqual(a.messages().map((m) => [m.external_id, m.direction, m.history, m.thread, m.kind]), [['mid_1', 'in', 1, 'psid_1', 'direct'], ['mid_2', 'out', 1, 'psid_1', 'direct']]);
  updated = when(3);
  thread.push(dm('mid_3', 3, 'psid_1', PAGE_ID, '', { attachments: { data: [{ id: 'a1', mime_type: 'image/jpeg', name: 'p.jpg', size: 15, image_data: { url: `${g.base}/bytes/p` } }] } }));
  assert.equal(await a.round(), true);
  assert.deepEqual(a.events.filter((e) => e.type === 'message').map((e) => [e.message.externalId, e.message.kind]), [['mid_3', 'image']]);
  assert.equal(await a.round(), false);
  assert.equal(a.messages().length, 3);

  g.st.data['GET /mid_3'] = { attachments: { data: [{ image_data: { url: `${g.base}/bytes/p` } }] } };
  const got = await a.t.media('m:mid_3', { maxBytes: 100 });
  assert.equal(got.bytes.toString(), 'made-up picture');
  assert.equal(g.calls.at(-1).auth, null, 'no token goes to the media address');
  await assert.rejects(a.t.media('m:mid_3', { maxBytes: 3 }), { code: 'too-big' });
  g.st.data['GET /mid_3'] = { attachments: { data: [{ image_data: { url: 'https://example.test/x' } }] } };
  await assert.rejects(a.t.media('m:mid_3', { maxBytes: 100 }), { code: 'rejected' });
});

test('a reply: inside the window, once per key, a file then its text; refusals by their codes', async () => {
  g.st.data[`GET /${PAGE_ID}/conversations?messenger`] = { data: [{ id: 't_1', updated_time: when(1) }] };
  g.st.data['GET /t_1'] = { messages: { data: [dm('mid_9', 1, 'psid_1', PAGE_ID, 'hello')] } };
  let clock = T0;
  const a = await account('messenger', { now: () => clock });
  await assert.rejects(a.t.send({ thread: 'psid_1', kind: 'direct' }, { key: 'k0', body: 'x' }), { code: 'not-linked' });
  clock = T0;
  await a.round();
  clock = T0 + 5 * 60_000;
  const before = g.calls.length;
  const first = await a.t.send({ thread: 'psid_1', kind: 'direct' }, { key: 'k1', body: 'hi' });
  const again = await a.t.send({ thread: 'psid_1', kind: 'direct' }, { key: 'k1', body: 'hi' });
  assert.equal(again.externalId, first.externalId);
  assert.equal(g.calls.length, before + 1);
  assert.deepEqual(g.calls.at(-1).body, { recipient: { id: 'psid_1' }, messaging_type: 'RESPONSE', message: { text: 'hi' } });

  fs.mkdirSync(mediaDir(), { recursive: true });
  const file = path.join(mediaDir(), 'f1');
  fs.writeFileSync(file, 'bytes');
  await a.t.send({ thread: 'psid_1', kind: 'direct' }, { key: 'k2', body: 'see', media: { path: file, type: 'image/png', name: 'a.png' } });
  assert.match(g.calls.at(-2).body, /filedata/);
  assert.equal(g.calls.at(-1).body.message.text, 'see');
  await assert.rejects(a.t.send({ thread: 'psid_1', kind: 'direct' }, { key: 'k3', media: { path: '/etc/hosts', type: 'text/plain' } }), { code: 'rejected' });
  await assert.rejects(a.t.send({ thread: 'psid_1', kind: 'direct' }, { key: 'k4', body: 'x'.repeat(2001) }), { code: 'too-big' });

  g.failNext(/POST .*\/messages/, { code: 10, subcode: 2018278 });
  await assert.rejects(a.t.send({ thread: 'psid_1', kind: 'direct' }, { key: 'k5', body: 'x' }), { code: 'window-closed' });
  g.failNext(/POST .*\/messages/, { status: 500, code: 2 });
  await assert.rejects(a.t.send({ thread: 'psid_1', kind: 'direct' }, { key: 'k6', body: 'x' }), { code: 'network', retry: false });
  clock = T0 + 25 * 3_600_000;
  await assert.rejects(a.t.send({ thread: 'psid_1', kind: 'direct' }, { key: 'k7', body: 'x' }), { code: 'window-closed' });
  clock = T0 + 5 * 60_000;
  g.failNext(/POST .*\/messages/, { code: 190 });
  await assert.rejects(a.t.send({ thread: 'psid_1', kind: 'direct' }, { key: 'k8', body: 'x' }), { code: 'token' });
  assert.equal(a.t.status().state, 'ended');
  assert.equal(a.polling(), false);
});

test('comments: threads on posts, the reply goes under its comment; Instagram and a Page', async () => {
  g.st.data[`GET /${IG_ID}/media`] = { data: [{ id: 'm1', caption: 'New stock', permalink: 'https://www.instagram.com/p/x/', comments: { data: [
    { id: 'c1', text: 'price?', timestamp: when(2), username: 'asker', from: { id: 'u1', username: 'asker' }, replies: { data: [{ id: 'r1', text: 'sent', timestamp: when(3), username: 'testshop', from: { id: IG_ID, username: 'testshop' } }] } },
    { id: 'c2', text: 'our own note', timestamp: when(2), username: 'testshop' },
  ] } }] };
  const a = await account('instagram');
  await a.round();
  assert.deepEqual(a.messages().map((m) => [m.external_id, m.direction, m.thread, m.kind]), [['c1', 'in', 'c1', 'public'], ['r1', 'out', 'c1', 'public']]);
  const ev = a.events.find((e) => e.type === 'message');
  assert.deepEqual([ev.chat.title, ev.chat.postRef, ev.chat.peer.externalId], ['asker: New stock', 'm1', 'u1']);
  await a.t.send({ thread: 'c1', kind: 'public' }, { key: 'p1', body: 'DM sent' });
  assert.deepEqual([g.calls.at(-1).path, g.calls.at(-1).body], ['/c1/replies', { message: 'DM sent' }]);

  g.st.data[`GET /${PAGE_ID}/feed`] = { data: [{ id: 'post_1', message: 'Open today', permalink_url: 'https://www.facebook.com/x', comments: { data: [
    { id: 'post_1_b', message: 'till when?', created_time: when(4), from: { id: 'psid_2', name: 'Test Person' }, parent: { id: 'post_1_a' } },
    { id: 'post_1_a', message: 'nice', created_time: when(1), from: { id: 'psid_2', name: 'Test Person' } },
  ] } }] };
  const f = await account('fbpage');
  await f.round();
  assert.deepEqual(f.messages().map((m) => [m.external_id, m.thread]), [['post_1_a', 'post_1_a'], ['post_1_b', 'post_1_a']]);
  await f.t.send({ thread: 'post_1_a', kind: 'public' }, { key: 'p2', body: 'till 8' });
  assert.equal(g.calls.at(-1).path, '/post_1_a/comments');
  await assert.rejects(f.t.send({ thread: 'psid_2', kind: 'direct' }, { key: 'p3', body: 'x' }), { code: 'rejected' });
});

test('no keys, a refused token, Meta not reached', async () => {
  const none = await account('fbpage', { keys: null });
  assert.equal(none.t.status().state, 'ended');
  assert.equal(none.events[0].reason, 'token');
  const bad = await account('fbpage', { keys: { ...keysOf('fbpage'), token: `${TOKEN}x` } });
  await bad.round();
  assert.deepEqual([bad.t.status().state, bad.polling()], ['ended', false]);
  g.failNext(new RegExp(`GET /${PAGE_ID}$`), { status: 500, code: 2 });
  const slow = await account('fbpage');
  await slow.round();
  assert.equal(slow.t.status().state, 'retrying');
  await slow.round();
  assert.equal(slow.t.status().state, 'open');
});

const job = (kind, more = {}) => {
  const store = openStore(':memory:');
  const number = store.addNumber({ kind, label: 'Test' });
  writeKeys(number, keysOf(kind));
  return { number, kind, text: 'caption', media: [], at: null, key: 'post1', resume: null, ref: null, now: () => T0, ...more };
};
const file = (name, type) => {
  const p = path.join(tmp, name);
  fs.writeFileSync(p, 'bytes');
  return { path: p, type, name, size: 5 };
};

test('Instagram: a public address, containers, wait for a video, publish once', async () => {
  tickets.useAddress(null);
  const photo = file('a.jpg', 'image/jpeg');
  await assert.rejects(instagram.publish(job('instagram')), { code: 'rejected' });
  await assert.rejects(instagram.publish(job('instagram', { media: [photo] })), { code: 'rejected' });
  tickets.useAddress(async () => ({ url: 'https://shop.example.test/' }));
  let status = 'IN_PROGRESS';
  g.st.made = 0;
  for (const id of ['made_1', 'made_2', 'made_3']) g.st.data[`GET /${id}`] = () => ({ status_code: status });
  g.st.data['GET /made_4'] = { permalink: 'https://www.instagram.com/p/y/' };
  const j = job('instagram', { media: [photo, file('b.mp4', 'video/mp4')] });
  const waiting = await instagram.publish(j);
  assert.equal(waiting.state, 'wait');
  const made = g.calls.filter((c) => c.method === 'POST' && c.path === `/${IG_ID}/media`);
  assert.match(made.at(-2).body.image_url, /^https:\/\/shop\.example\.test\/api\/meta\/media\/[\w-]{43}$/);
  assert.equal(made.at(-1).body.media_type, 'VIDEO');
  status = 'FINISHED';
  const done = await instagram.publish({ ...j, resume: waiting.resume });
  assert.deepEqual(done, { state: 'posted', ref: 'made_4', url: 'https://www.instagram.com/p/y/' });
  const publishes = g.calls.filter((c) => c.path === `/${IG_ID}/media_publish`);
  assert.deepEqual([publishes.length, publishes[0].body.creation_id], [1, 'made_3']);

  // A lost answer of the publish call may have published: never repeated by itself.
  g.st.made = 0;
  g.failNext(/media_publish/, { status: 500, code: 2 });
  await assert.rejects(instagram.publish(job('instagram', { media: [photo] })), { code: 'network' });
  g.failNext(new RegExp(`POST /${IG_ID}/media$`), { status: 500, code: 2 });
  await assert.rejects(instagram.publish(job('instagram', { media: [photo] })), { code: 'pace', retry: true });
});

test('a Page: now, scheduled on Meta, checked and cancelled', async () => {
  g.st.made = 0;
  g.st.data['GET /made_1'] = { permalink_url: '/1/posts/2', is_published: false };
  const now = await page.publish(job('fbpage'));
  assert.deepEqual(now, { state: 'posted', ref: 'made_1', url: 'https://www.facebook.com/1/posts/2' });

  const at = T0 + 3_600_000;
  const j = job('fbpage', { at, media: [file('c.jpg', 'image/jpeg')] });
  const later = await page.publish(j);
  assert.equal(later.state, 'scheduled');
  assert.deepEqual(g.calls.at(-1).body.scheduled_publish_time, at / 1000);
  assert.equal(g.calls.at(-1).body.attached_media.length, 1);
  assert.match(g.calls.at(-2).body, /temporary/);
  g.st.data[`GET /${later.ref}`] = { is_published: false };
  assert.equal((await page.check({ ...j, ref: later.ref })).state, 'scheduled');
  g.failNext(new RegExp(`GET /${later.ref}`), { code: 100 });
  assert.equal((await page.check({ ...j, ref: later.ref })).state, 'failed');
  assert.equal(await page.cancel({ ...j, ref: later.ref }), true);
  assert.equal((await page.publish(job('fbpage', { at: T0 + 60_000 }))).state, 'wait');
  assert.equal((await page.publish(job('fbpage', { at: T0 + 40 * 24 * 3_600_000 }))).state, 'wait');
});

test('connecting on the running server: tried first, three accounts, keys in their own files, a ticket serves its file', async () => {
  const k = await kit(tmp, { features: [{ name: 'meta', ...list, ...feature }] });
  try {
    const cookie = await k.owner();
    const owner = { post: (p, b) => k.call('POST', p, { cookie, body: b }) };
    const body = { token: TOKEN, appSecret: APP_SECRET, messenger: true, fbpage: true, instagram: true };
    const wrong = await owner.post('/api/meta/connect', { ...body, appSecret: 'wrongsecret' });
    assert.deepEqual([wrong.status, wrong.json.error], [409, 'meta-token']);
    g.failNext(/GET .*\/feed/, { code: 200 });
    const lacks = await owner.post('/api/meta/connect', body);
    assert.deepEqual([lacks.status, lacks.json.error], [409, 'meta-permission']);
    const sys = k.store.view(SYSTEM);
    const numbers = () => sys.all('SELECT id, kind, label FROM number WHERE id IN (SELECT id FROM seen) AND removed_at IS NULL ORDER BY kind');
    assert.equal(numbers().length, 0, 'nothing is stored by a refused connect');

    const ok = await owner.post('/api/meta/connect', body);
    assert.equal(ok.status, 200);
    assert.deepEqual(numbers().map((n) => [n.kind, n.label]), [['fbpage', 'Test Page'], ['instagram', 'testshop'], ['messenger', 'Test Page']]);
    const ig = numbers().find((n) => n.kind === 'instagram');
    assert.equal(readKeys(ig.id).selfId, IG_ID);
    assert.equal((await owner.post('/api/meta/connect', body)).json.error, 'meta-already');
    assert.equal((await owner.post(`/api/meta/${ig.id}/token`, { token: TOKEN, appSecret: APP_SECRET })).status, 200);

    const url = await tickets.publicUrl(file('d.jpg', 'image/jpeg'), Date.UTC(2026, 11, 21, 9));
    const served = await fetch(`http://127.0.0.1:${k.running.port}${new URL(url).pathname}`);
    assert.deepEqual([served.status, served.headers.get('content-type'), await served.text()], [200, 'image/jpeg', 'bytes']);
    assert.equal((await fetch(`http://127.0.0.1:${k.running.port}/api/meta/media/nothing`)).status, 404);
  } finally {
    await k.close();
  }
});

test('a Page video set more than 29 days ahead waits for its time in one step', async () => {
  const ahead = 40 * 24 * 3_600_000;
  assert.deepEqual(await page.publish(job('fbpage', { media: [file('c.mp4', 'video/mp4')], at: T0 + ahead })), { state: 'wait', afterMs: ahead, resume: null });
});
