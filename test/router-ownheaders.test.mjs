// A provider's own extra headers (ANTHROPIC_CUSTOM_HEADERS in its file, which Claude Code sends with every request) go
// to that provider only (src/router.mjs): when the router sends a request elsewhere (Auto mode to the next provider, a
// helper to the helpers' provider), they stay behind, so a header that holds a key of one provider never reaches
// another. Stand-in endpoints that record what they were sent; made-up names only.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hoprig-router-ownheaders-'));
process.env.HOPRIG_CONFIG_DIR = path.join(tmp, 'config');
process.env.HOPRIG_STATE_DIR = path.join(tmp, 'state');
process.env.HOPRIG_PROFILES_DIR = path.join(tmp, 'profiles');
process.env.CLAUDE_CONFIG_DIR = path.join(tmp, 'claude');

function endpoint() {
  const seen = [];
  let status = 200;
  const server = http.createServer((req, res) => {
    req.resume();
    req.on('end', () => {
      seen.push(req.headers);
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(status === 200 ? '{"id":"msg_ok"}' : '{"type":"error","error":{"type":"overloaded_error","message":"try later"}}');
    });
  });
  return { server, seen, answer: (s) => { status = s; }, listen: () => new Promise((r) => server.listen(0, '127.0.0.1', () => r(server.address().port))) };
}
const shop = endpoint();
const other = endpoint();
const sPort = await shop.listen();
const oPort = await other.listen();

const P = await import('../src/profiles.mjs');
const A = await import('../src/autoswitch.mjs');
const R = await import('../src/router.mjs');

const KEYED = 'kv-' + 'made-up-value';
P.writeProfile('shop', { env: { ANTHROPIC_BASE_URL: `http://127.0.0.1:${sPort}`, ANTHROPIC_AUTH_TOKEN: 'shop-token', ANTHROPIC_CUSTOM_HEADERS: `x-shop-key: ${KEYED}` } });
P.writeProfile('other', { env: { ANTHROPIC_BASE_URL: `http://127.0.0.1:${oPort}`, ANTHROPIC_AUTH_TOKEN: 'other-token' } });

const router = R.createRouter({ key: 'k'.repeat(48), version: 'test' });
const rPort = await new Promise((r) => router.listen(0, '127.0.0.1', () => r(router.address().port)));
test.after(() => {
  router.close(); shop.server.close(); other.server.close();
  router.closeAllConnections(); shop.server.closeAllConnections(); other.server.closeAllConnections();
  fs.rmSync(tmp, { recursive: true, force: true });
});

// What Claude Code started on "shop" sends: the provider's own extra header, and one of the person's from elsewhere.
const ask = (address, model, extra = {}) => fetch(`http://127.0.0.1:${rPort}/${'k'.repeat(48)}${address}/v1/messages`, {
  method: 'POST',
  headers: { 'content-type': 'application/json', authorization: 'Bearer shop-token', 'x-shop-key': KEYED, 'x-trace': 'on', ...extra },
  body: JSON.stringify({ model, max_tokens: 5, messages: [{ role: 'user', content: 'hi' }] }),
}).then((r) => r.arrayBuffer());

test('Auto mode: the next provider gets no extra header of the first; the first still gets its own', async () => {
  A.setAutoSwitch({ enabled: true, order: ['shop', 'other'] });
  shop.answer(529);
  await ask('/as/shop', 'claude-opus-5-5');
  assert.equal(shop.seen.length, 1);
  assert.equal(other.seen.length, 1, 'the request went on to the next provider');
  assert.equal(shop.seen[0]['x-shop-key'], KEYED, 'the first provider gets its own header');
  assert.equal(other.seen[0]['x-shop-key'], undefined, 'the next provider gets none of the first one\'s');
  assert.equal(other.seen[0]['x-trace'], 'on', 'a header that is no provider\'s own is passed on as before');
  assert.equal(other.seen[0].authorization, 'Bearer other-token');
  shop.answer(200);
});

test('a helper on another provider gets no extra header of the chat\'s provider; the lead still gets it', async () => {
  shop.seen.length = 0;
  other.seen.length = 0;
  const id = 'a'.repeat(32);
  fs.mkdirSync(path.join(process.env.HOPRIG_STATE_DIR, 'routes'), { recursive: true });
  fs.writeFileSync(path.join(process.env.HOPRIG_STATE_DIR, 'routes', `${id}.json`), JSON.stringify({ v: 1, chat: 'c1', lead: 'shop', pinned: true, helpers: { provider: 'other', models: { 'claude-haiku-5-5': 'runner' } }, fall: [] }));
  await ask(`/via/${id}/as/shop`, 'claude-opus-5-5');
  await ask(`/via/${id}/as/shop`, 'claude-haiku-5-5', { 'x-claude-code-agent-id': 'agent-1' });
  assert.equal(shop.seen.length, 1, 'the lead went to the chat\'s provider');
  assert.equal(shop.seen[0]['x-shop-key'], KEYED);
  assert.equal(other.seen.length, 1, 'the helper went to the helpers\' provider');
  assert.equal(other.seen[0]['x-shop-key'], undefined);
  assert.equal(other.seen[0].authorization, 'Bearer other-token');
});

test('extra headers of Claude Code\'s own settings file stay with the identity too; a change of the file counts at once', async () => {
  shop.seen.length = 0;
  other.seen.length = 0;
  const dir = process.env.CLAUDE_CONFIG_DIR;
  fs.mkdirSync(dir, { recursive: true });
  const OWN = 'ov-' + 'made-up-value';
  fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ env: { ANTHROPIC_CUSTOM_HEADERS: `x-own-key: ${OWN}\nx-two: 2` } }));
  A.setAutoSwitch({ enabled: true, order: ['shop', 'other'] });
  shop.answer(529);
  await ask('/as/shop', 'claude-opus-5-5', { 'x-own-key': OWN, 'x-two': '2' });
  assert.equal(shop.seen[0]['x-own-key'], OWN, 'the identity gets the headers Claude Code sent');
  assert.equal(other.seen.length, 1);
  assert.equal(other.seen[0]['x-own-key'], undefined, 'the next provider gets none of the settings file\'s');
  assert.equal(other.seen[0]['x-two'], undefined);
  assert.equal(other.seen[0]['x-trace'], 'on');
  // The file without those headers: the header is no settings header any more, so it is passed on as before.
  fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ env: {} }));
  other.seen.length = 0;
  await ask('/as/shop', 'claude-opus-5-5', { 'x-own-key': OWN });
  assert.equal(other.seen[0]['x-own-key'], OWN);
  shop.answer(200);
  fs.rmSync(path.join(dir, 'settings.json'));
});
