// The Telegram customer bot against a made-up Bot API: private chats and groups in, replies and files out, a second
// program reading the same bot, and a post to a channel.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hoprig-desk-tg-')));
const home = path.join(tmp, 'home');
Object.assign(process.env, { HOME: home, USERPROFILE: home, HOPRIG_CONFIG_DIR: path.join(home, 'c'), HOPRIG_STATE_DIR: path.join(home, 's') });

const { account, internet, lost, status } = await import('./kit.mjs');
const T = await import('../../../src/desk/telegram/transport.mjs');
const publisher = (await import('../../../src/desk/telegram/publish.mjs')).default;

const TOKEN = ['123456', 'TESTtesttestTESTtesttest0123'].join(':');
const API = `api.telegram.org/bot${TOKEN}`;
const ok = (result) => ({ ok: true, result });
const net = internet();
test.after(() => {
  net.restore();
  fs.rmSync(tmp, { recursive: true, force: true });
});
net.on('POST', `${API}/getMe`, ok({ id: 123456, username: 'shop_bot', first_name: 'Shop' }));
net.on('POST', `${API}/getWebhookInfo`, ok({ url: '' }));

const asha = { id: 7001, first_name: 'Asha' };
const updates = [
  { update_id: 10, message: { message_id: 1, date: 1_800_000_000, chat: { id: 7001, type: 'private' }, from: asha, text: 'price?' } },
  { update_id: 11, message: { message_id: 2, date: 1_800_000_001, chat: { id: -100555666, type: 'supergroup', title: 'Buyers' }, from: asha, photo: [{ file_id: 'small' }, { file_id: 'big', file_size: 9 }], caption: 'this one' } },
  { update_id: 12, message: { message_id: 3, date: 1_800_000_002, chat: { id: -100555666, type: 'supergroup', title: 'Buyers' }, from: asha, new_chat_members: [{}] } },
  { update_id: 13, message: { message_id: 4, date: 1_800_000_003, chat: { id: 7001, type: 'private' }, from: { id: 9, is_bot: true }, text: 'spam' } },
];

test('a pasted token is checked; a bot a webhook already reads is refused', async () => {
  assert.deepEqual(await T.connect({ token: TOKEN }), { externalId: '123456', name: '@shop_bot', keys: { token: TOKEN } });
  net.on('POST', `${API}/getWebhookInfo`, ok({ url: 'https://elsewhere.example.com/x' }));
  await assert.rejects(T.connect({ token: TOKEN }), { code: 'token' });
  net.on('POST', `${API}/getWebhookInfo`, ok({ url: '' }));
  await assert.rejects(T.connect({ token: 'nonsense' }), { code: 'token' });
});

test('messages in, the offset kept, replies and files out, once per key', async () => {
  const a = account(tmp, 'telegram', { keys: { token: TOKEN } });
  const t = await a.start(T.createTransport);
  assert.equal(t.status().state, 'open');
  net.on('POST', `${API}/getUpdates`, ok(updates));
  assert.equal(await a.pull(), true);
  assert.deepEqual(a.rows().map((r) => [r.external_id, r.thread, r.chat_kind, r.body]), [['7001:1', '7001', 'direct', 'price?'], ['-100555666:2', '-100555666', 'group', 'this one']]);
  assert.equal(a.messages()[1].message.media.ref, 'big');
  assert.equal(a.state.get('offset'), '14');
  net.on('POST', `${API}/getUpdates`, ok([]));
  await a.pull();
  assert.equal(net.of('getUpdates').at(-1).body.offset, 14);

  net.on('POST', `${API}/sendMessage`, ok({ message_id: 50 }));
  const chat = { thread: '7001', kind: 'direct' };
  assert.deepEqual(await t.send(chat, { key: 'k1', body: '500', replyTo: '7001:1' }), { externalId: '7001:50' });
  await t.send(chat, { key: 'k1', body: '500' });
  assert.equal(net.of('sendMessage').length, 1);
  assert.deepEqual(net.of('sendMessage')[0].body, { chat_id: '7001', text: '500', reply_parameters: { message_id: 1, allow_sending_without_reply: true } });

  const file = path.join(tmp, 'list.pdf');
  fs.writeFileSync(file, 'made-up pdf');
  net.on('POST', `${API}/sendDocument`, ok({ message_id: 51 }));
  assert.deepEqual(await t.send(chat, { key: 'k2', body: 'the list', media: { path: file, type: 'application/pdf', name: 'list.pdf' } }), { externalId: '7001:51' });
  assert.equal(net.of('sendDocument')[0].body.get('caption'), 'the list');

  // No answer after the request left: not tried again by itself. Never left: tried again.
  net.on('POST', `${API}/sendMessage`, lost);
  await assert.rejects(t.send(chat, { key: 'k3', body: 'x' }), { code: 'rejected', retry: false });
  net.on('POST', `${API}/sendMessage`, () => {
    throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ENOTFOUND' } });
  });
  await assert.rejects(t.send(chat, { key: 'k4', body: 'x' }), { code: 'network', retry: true });
  net.on('POST', `${API}/sendMessage`, status(429, { ok: false, parameters: { retry_after: 7 } }));
  await assert.rejects(t.send(chat, { key: 'k5', body: 'x' }), (e) => e.code === 'pace' && e.retryAt > Date.now() + 5000);

  net.on('POST', `${API}/getFile`, ok({ file_path: 'photos/file_1.jpg' }));
  net.on('GET', `api.telegram.org/file/bot${TOKEN}/photos/file_1.jpg`, () => new Response('jpeg bytes', { headers: { 'content-type': 'image/jpeg' } }));
  assert.equal((await t.media('big')).bytes.toString(), 'jpeg bytes');
  await assert.rejects(t.media('big', { maxBytes: 3 }), { code: 'too-big' });

  // Stopped while updates are on their way: nothing is confirmed, so Telegram gives them again.
  let release;
  net.on('POST', `${API}/getUpdates`, () => new Promise((r) => (release = () => r(ok([{ update_id: 20, message: { message_id: 9, date: 1_800_000_009, chat: { id: 7001, type: 'private' }, from: asha, text: 'late' } }])))));
  const u = await a.start(T.createTransport);
  const looking = a.pull();
  await new Promise((r) => setImmediate(r));
  await u.stop();
  release();
  await looking;
  assert.equal(a.state.get('offset'), '14');
  await t.stop();
  const again = await a.start(T.createTransport);

  // Another program reads the bot: the account asks for another token and polls no more.
  net.on('POST', `${API}/getUpdates`, status(409, { ok: false }));
  await a.pull();
  assert.deepEqual([again.status().state, a.events.at(-1).reason, a.polling()], ['ended', 'token', false]);
  await assert.rejects(again.send(chat, { key: 'k6', body: 'x' }), { code: 'not-linked' });
  await again.stop();
  a.close();
});

test('a post goes to the channel the account names', async () => {
  const a = account(tmp, 'telegram', { keys: { token: TOKEN } });
  await assert.rejects(publisher.publish(a.job()), /which channel/);
  a.state.set('channel', '@shopnews');
  net.on('POST', `${API}/sendMessage`, ok({ message_id: 9, chat: { id: -100777, username: 'shopnews' } }));
  assert.deepEqual(await publisher.publish(a.job()), { externalId: '-100777:9', url: 'https://t.me/shopnews/9' });
  net.on('POST', `${API}/sendMessage`, lost);
  await assert.rejects(publisher.publish(a.job()), { code: 'network' });
  a.close();
});
