// Bluesky against a made-up server: mentions and replies as public threads, direct messages, replies, a renewed
// session and a post with a picture.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hoprig-desk-bsky-')));
const home = path.join(tmp, 'home');
Object.assign(process.env, { HOME: home, USERPROFILE: home, HOPRIG_CONFIG_DIR: path.join(home, 'c'), HOPRIG_STATE_DIR: path.join(home, 's') });

const { account, internet, lost, status } = await import('./kit.mjs');
const net = internet();
test.after(() => {
  net.restore();
  fs.rmSync(tmp, { recursive: true, force: true });
});
const B = await import('../../../src/desk/social/bluesky.mjs');
const { readKeys } = await import('../../../src/desk/social/account.mjs');

const S = 'bsky.social/xrpc';
const ME = 'did:plc:me';
const asha = { did: 'did:plc:asha', handle: 'asha.test', displayName: 'Asha' };
const uri = (did, k) => `at://${did}/app.bsky.feed.post/${k}`;
const session = { did: ME, handle: 'shop.test', accessJwt: 'access-1', refreshJwt: 'refresh-1' };
const keys = { server: 'https://bsky.social', pds: 'https://bsky.social', handle: 'shop.test', did: ME, password: 'app-pass', access: 'access-1', refresh: 'refresh-1' };
net.on('POST', `${S}/com.atproto.server.createSession`, session);
net.on('GET', `${S}/com.atproto.server.getSession`, { did: ME, handle: 'shop.test' });

test('the name and app password are checked; a server on this computer is refused', async () => {
  const found = await B.connect({ handle: '@shop.test', token: 'app-pass' });
  assert.deepEqual([found.externalId, found.name, found.keys.access], [ME, '@shop.test', 'access-1']);
  assert.equal(net.of('createSession')[0].body.identifier, 'shop.test');
  await assert.rejects(B.connect({ handle: 'a', token: 'b', server: 'https://127.0.0.1' }), { code: 'rejected' });
  await assert.rejects(B.connect({ handle: 'a', token: 'b', server: 'http://bsky.social' }), { code: 'rejected' });
});

test('mentions and replies come as public threads, direct messages as direct chats; replies go back', async () => {
  const a = account(tmp, 'bluesky', { keys, settings: { since: 0, dmSince: 0 } });
  const t = await a.start(B.createTransport);
  net.on('GET', `${S}/app.bsky.notification.listNotifications`, { notifications: [
    { uri: uri(asha.did, 'r1'), cid: 'cidr1', author: asha, reason: 'reply', indexedAt: '2027-01-02T10:01:00Z', record: { text: 'how much?', reply: { root: { uri: uri(ME, 'p1'), cid: 'cidp1' }, parent: { uri: uri(ME, 'p1'), cid: 'cidp1' } } } },
    { uri: uri(asha.did, 'l1'), cid: 'cidl1', author: asha, reason: 'like', indexedAt: '2027-01-02T10:00:30Z', record: {} },
    { uri: uri(asha.did, 'm1'), cid: 'cidm1', author: asha, reason: 'mention', indexedAt: '2027-01-02T10:00:00Z', record: { text: '@shop.test hi' } },
  ] });
  net.on('GET', `${S}/chat.bsky.convo.listConvos`, { convos: [{ id: 'c1', members: [{ did: ME }, asha], lastMessage: { sentAt: '2027-01-02T10:02:00Z' } }] });
  net.on('GET', `${S}/chat.bsky.convo.getMessages`, { messages: [{ id: 'dm1', text: 'in private', sender: { did: asha.did }, sentAt: '2027-01-02T10:02:00Z' }] });
  await a.pull();
  assert.deepEqual(a.rows().map((r) => [r.thread, r.chat_kind, r.body]), [
    [`${uri(asha.did, 'm1')}|cidm1`, 'public', '@shop.test hi'],
    [`${uri(ME, 'p1')}|cidp1`, 'public', 'how much?'],
    ['dm:c1', 'direct', 'in private'],
  ]);
  assert.equal(a.rows()[1].url, `https://bsky.app/profile/${ME}/post/p1`);
  assert.equal(net.of('listConvos')[0].headers['atproto-proxy'], 'did:web:api.bsky.chat#bsky_chat');
  await a.pull();
  assert.equal(a.messages().length, 3, 'nothing comes twice');

  net.on('POST', `${S}/com.atproto.repo.createRecord`, { uri: uri(ME, 'a1'), cid: 'cida1' });
  assert.deepEqual(await t.send({ thread: `${uri(ME, 'p1')}|cidp1`, kind: 'public' }, { key: 'k1', body: '500, see https://shop.example.com #sale' }), { externalId: `${uri(ME, 'a1')}|cida1` });
  const record = net.of('createRecord')[0].body.record;
  assert.deepEqual(record.reply, { root: { uri: uri(ME, 'p1'), cid: 'cidp1' }, parent: { uri: uri(asha.did, 'r1'), cid: 'cidr1' } });
  assert.deepEqual(record.facets.map((f) => [f.index.byteStart, f.features[0].uri ?? f.features[0].tag]), [[9, 'https://shop.example.com'], [34, 'sale']]);
  net.on('POST', `${S}/chat.bsky.convo.sendMessage`, { id: 'dm2' });
  assert.deepEqual(await t.send({ thread: 'dm:c1', kind: 'direct' }, { key: 'k2', body: 'sure' }), { externalId: 'dm2' });
  await assert.rejects(t.send({ thread: 'dm:c1', kind: 'direct' }, { key: 'k3', body: 'x'.repeat(1001) }), { code: 'too-big' });
  await t.stop();
  a.close();
});

test('an app password without direct messages: mentions go on', async () => {
  const a = account(tmp, 'bluesky', { keys, settings: { since: 0, dmSince: 0 } });
  const t = await a.start(B.createTransport);
  net.on('GET', `${S}/app.bsky.notification.listNotifications`, { notifications: [] });
  net.on('GET', `${S}/chat.bsky.convo.listConvos`, status(400, { error: 'InvalidRequest', message: 'Bad token method' }));
  await a.pull();
  assert.deepEqual([a.state.get('dm'), t.status().state], ['off', 'open']);
  await t.stop();
  a.close();
});

test('an ended session is renewed once, and a post carries its picture', async () => {
  const a = account(tmp, 'bluesky', { keys });
  let first = true;
  net.on('POST', `${S}/com.atproto.repo.uploadBlob`, () => {
    if (!first) return { blob: { ref: 'b1' } };
    first = false;
    return status(400, { error: 'ExpiredToken' });
  });
  net.on('POST', `${S}/com.atproto.server.refreshSession`, { accessJwt: 'access-2', refreshJwt: 'refresh-2' });
  net.on('POST', `${S}/com.atproto.repo.createRecord`, { uri: uri(ME, 'n1'), cid: 'cidn1' });
  const file = path.join(tmp, 'p.png');
  fs.writeFileSync(file, 'png');
  const out = await B.default.publish(a.job({ media: [{ path: file, type: 'image/png', name: 'p.png', size: 3 }] }));
  assert.deepEqual(out, { externalId: `${uri(ME, 'n1')}|cidn1`, url: `https://bsky.app/profile/${ME}/post/n1` });
  assert.equal(readKeys(a.number).refresh, 'refresh-2');
  assert.equal(net.of('createRecord').at(-1).body.record.embed.images.length, 1);
  assert.equal(net.of('createRecord').at(-1).headers.authorization, 'Bearer access-2');
  net.on('POST', `${S}/com.atproto.repo.createRecord`, lost);
  await assert.rejects(B.default.publish(a.job()), { code: 'network' });
  await assert.rejects(B.default.publish(a.job({ text: 'x'.repeat(301) })), { code: 'too-big' });
  a.close();
});
