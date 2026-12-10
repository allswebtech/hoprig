// CHATPLUS-3: the short-title ask is small. Where the provider is reached with a key, the chat asks it itself
// (src/chat/shorttitle.mjs): the first message cut to 600 characters, the first 300 of the answer and a short
// instruction, to the provider's small model where it names one, at most 24 tokens back; once per conversation, never
// over a name the person gave. With a Claude plan's sign-in, Claude Code's own ask stays (test/chat/names.test.mjs).
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { sandbox } from '../server/helpers.mjs';

const FAKE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'fake-claude.mjs');
const box = sandbox('chatplus3');
test.after(() => box.cleanup());
const T = await import('../../src/chat/shorttitle.mjs');
const key = ['made', 'up', 'title', 'key', '0000'].join('-'); // a made-up key, two joined strings so no line looks like one

test('CHATPLUS-3 ask: the first message cut to 600, the answer to 300, a short instruction; under 1,100 characters', () => {
  const t = T.titleAskText('a'.repeat(5000), 'b'.repeat(5000));
  assert.equal((t.match(/a/g) || []).length >= 600 && t.includes('a'.repeat(600)) && !t.includes('a'.repeat(601)), true);
  assert.ok(t.includes('b'.repeat(300)) && !t.includes('b'.repeat(301)));
  assert.ok(t.length < 1100, String(t.length));
  assert.match(T.titleAskText('fix the cart', ''), /^Name this coding session in two to five words[^\n]*\n\nThe person wrote:\nfix the cart$/);
});

test('CHATPLUS-3 where: the small model the provider names, its key or bearer; none for a plan sign-in or no key', () => {
  const a = T.titleAskOf({ ANTHROPIC_BASE_URL: 'http://127.0.0.1:9/', ANTHROPIC_API_KEY: key, ANTHROPIC_DEFAULT_HAIKU_MODEL: 'small-one' }, 'big-one');
  assert.deepEqual(a, { url: 'http://127.0.0.1:9/v1/messages', headers: { 'anthropic-version': '2023-06-01', 'content-type': 'application/json', 'x-api-key': key }, model: 'small-one' });
  assert.equal(T.titleAskOf({ ANTHROPIC_AUTH_TOKEN: key }, 'big-one').headers.authorization, `Bearer ${key}`);
  assert.equal(T.titleAskOf({ ANTHROPIC_AUTH_TOKEN: key }, 'big-one').model, 'big-one', 'no small model named: the session\'s own');
  assert.equal(T.titleAskOf({ CLAUDE_CODE_OAUTH_TOKEN: key }, 'm'), null, 'a plan sign-in: Claude Code asks');
  assert.equal(T.titleAskOf({ ANTHROPIC_API_KEY: ['sk', 'ant', 'oat01', 'x'.repeat(20)].join('-') }, 'm'), null);
  assert.equal(T.titleAskOf({}, 'm'), null);
});

test('the title ask carries the provider\'s own extra headers as Claude Code does; never the gateway\'s priority, never over the key', async () => {
  const { PRIORITY_HEADER } = await import('../../src/addons/gatewaypriority.mjs');
  const env = { ANTHROPIC_BASE_URL: 'http://127.0.0.1:9', ANTHROPIC_AUTH_TOKEN: key, ANTHROPIC_CUSTOM_HEADERS: `x-team: shop\n${PRIORITY_HEADER}: interactive\nAuthorization: Bearer other\nbad name: x\nx-trace:on` };
  const a = T.titleAskOf(env, 'big-one');
  assert.equal(a.headers['x-team'], 'shop');
  assert.equal(a.headers['x-trace'], 'on');
  assert.equal(a.headers[PRIORITY_HEADER], undefined, 'a title ask is no chat turn: no queue priority');
  assert.equal(a.headers.authorization, `Bearer ${key}`, 'the provider\'s key wins');
  assert.equal(Object.keys(a.headers).some((k) => /\s/.test(k)), false, 'a line that is no header is left out');
  assert.equal(Object.keys(a.headers).filter((k) => k.toLowerCase() === 'authorization').length, 1);
});

test('CHATPLUS-3 answer: one line, no quotes or full stop; a refusal or no answer gives none', async () => {
  assert.equal(T.titleFrom('"Cart total rounding."\nmore'), 'Cart total rounding');
  const sent = [];
  const ok = await T.askShortTitle({ url: 'u', headers: {}, model: 'small-one' }, 'fix the cart', 'Done.', { fetch: async (u, o) => (sent.push(JSON.parse(o.body)), { ok: true, json: async () => ({ content: [{ type: 'text', text: 'Cart fix' }] }) }) });
  assert.equal(ok, 'Cart fix');
  assert.equal(sent[0].model, 'small-one');
  assert.equal(sent[0].max_tokens, 24);
  assert.equal(sent[0].system, undefined, 'no long instructions');
  assert.equal(await T.askShortTitle({ url: 'u', headers: {} }, 'x', '', { fetch: async () => ({ ok: false }) }), '');
  assert.equal(await T.askShortTitle({ url: 'u', headers: {} }, 'x', '', { fetch: async () => { throw new Error('down'); } }), '');
});

test('CHATPLUS-3 chat: after the first reply, one small ask to the provider; the title is set, not asked again, kept over a restart', { skip: process.platform === 'win32' && 'POSIX stand-in', timeout: 30_000 }, async (t) => {
  const asks = [];
  const srv = http.createServer((req, res) => {
    let b = '';
    req.on('data', (d) => (b += d)).on('end', () => {
      asks.push({ path: req.url, key: req.headers['x-api-key'], body: JSON.parse(b) });
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ content: [{ type: 'text', text: 'Coupon count' }] }));
    });
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  t.after(() => srv.close());
  const { Chat } = await import('../../src/chat/chat.mjs');
  const cwd = fs.realpathSync(fs.mkdtempSync(path.join(box.root, 'proj-')));
  const env = { ...process.env, ANTHROPIC_BASE_URL: `http://127.0.0.1:${srv.address().port}`, ANTHROPIC_API_KEY: key, ANTHROPIC_DEFAULT_HAIKU_MODEL: 'small-one' };
  const c = new Chat({ id: crypto.randomUUID(), cwd, profile: 'p', command: { command: process.execPath, args: [FAKE] }, resolveEnv: async () => env, titles: () => true });
  t.after(() => c.stopAndWait());
  let done = new Promise((r) => c.once('turn', r));
  await c.send('count the coupons');
  await done;
  c.askTitle(); // what hear.mjs does at a turn's good end (the turn event comes just before it)
  await c.titlePending;
  assert.equal(asks.length, 1);
  assert.equal(asks[0].path, '/v1/messages');
  assert.equal(asks[0].key, key);
  assert.equal(asks[0].body.model, 'small-one');
  assert.match(asks[0].body.messages[0].content, /The person wrote:\ncount the coupons\n\nThe first answer began:\necho: count the coupons$/);
  assert.equal(c.currentTitle(), 'Coupon count');
  assert.equal(c.record().titledFor, c.conversationId);
  done = new Promise((r) => c.once('turn', r));
  await c.send('and the gift cards');
  await done;
  c.askTitle();
  assert.equal(asks.length, 1, 'never twice');
  const again = new Chat({ ...c.record(), command: c.o.command, resolveEnv: async () => env, titles: () => true });
  assert.equal(again.titledFor, c.conversationId, 'kept over a restart');
});

test('a settings file that sets the address (Claude Code applies it after the start env): Claude Code asks the title itself', () => {
  const env = { ANTHROPIC_BASE_URL: 'http://127.0.0.1:9', ANTHROPIC_AUTH_TOKEN: key, CLAUDE_CONFIG_DIR: path.join(box.root, 'cc-own') };
  const cwd = path.join(box.root, 'proj-own');
  fs.mkdirSync(path.join(cwd, '.claude'), { recursive: true });
  fs.mkdirSync(env.CLAUDE_CONFIG_DIR, { recursive: true });
  assert.equal(T.titleAskFor(env, 'm', cwd).url, 'http://127.0.0.1:9/v1/messages', 'no settings address: the provider is asked');
  for (const f of [path.join(env.CLAUDE_CONFIG_DIR, 'settings.json'), path.join(cwd, '.claude', 'settings.json'), path.join(cwd, '.claude', 'settings.local.json')]) {
    fs.writeFileSync(f, JSON.stringify({ env: { ANTHROPIC_BASE_URL: 'http://127.0.0.1:8' } }));
    assert.equal(T.titleAskFor(env, 'm', cwd), null, f);
    fs.rmSync(f);
  }
});
