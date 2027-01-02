// Desk proves its own callback address (src/desk/api/selfcheck.mjs): Meta's callback is set once, and an address
// that stopped reaching Desk would lose Meta's messages in silence. Every 6 hours Desk calls its own hook through the
// public link with the handshake and expects its challenge back. Here the "public link" is a local server on
// 127.0.0.1 that answers with the real hook (a free port from the system).
import assert from 'node:assert/strict';
import http from 'node:http';
import { test } from 'node:test';

const S = await import('../../../src/desk/api/selfcheck.mjs');
const H = await import('../../../src/desk/api/hook.mjs');
const F = await import('./fixtures/meta.mjs');

const NUMBER = 'n_api_self1';
const target = { checkSignature: () => false, checkVerifyToken: (v) => H.sameText(v, F.VERIFY_TOKEN), receive: async () => {} };
let up = true;
const server = http.createServer((req, res) => {
  const m = /^\/hook\/whatsapp\/([^/?]+)/.exec(req.url);
  if (!up || !m) return res.writeHead(502).end('bad gateway');
  H.handleHook(req, res, { number: m[1], find: (n) => (n === NUMBER ? target : null) });
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const site = `http://127.0.0.1:${server.address().port}`;
test.after(() => new Promise((r) => {
  server.closeAllConnections?.();
  server.close(r);
}));

test('selfcheck: the callback address of a number on the Custom link; none on the temporary one unless asked for the live check', () => {
  assert.deepEqual(S.callbackFor({ url: 'https://shop-desk.example.com', kind: 'custom' }, NUMBER), { url: `https://shop-desk.example.com/hook/whatsapp/${NUMBER}`, kind: 'custom', why: null });
  assert.deepEqual(S.callbackFor({ url: 'https://shop-desk.example.com/', kind: 'custom' }, NUMBER).url, `https://shop-desk.example.com/hook/whatsapp/${NUMBER}`);
  const tmp = S.callbackFor({ url: 'https://random-words.trycloudflare.com', kind: 'temporary' }, NUMBER);
  assert.equal(tmp.url, null);
  assert.match(tmp.why, /Custom public link/);
  assert.equal(S.callbackFor({ url: 'https://random-words.trycloudflare.com', kind: 'temporary' }, NUMBER, { allowTemporary: true }).url, `https://random-words.trycloudflare.com/hook/whatsapp/${NUMBER}`);
  for (const a of [null, {}, { kind: 'none' }, { url: 'http://shop.example.com', kind: 'custom' }, { url: 'not a url', kind: 'custom' }, { url: 'https://u:p@x.example.com', kind: 'custom' }]) {
    assert.equal(S.callbackFor(a, NUMBER).url, null, JSON.stringify(a));
  }
  assert.throws(() => S.callbackFor({ url: 'https://x.example.com', kind: 'custom' }, '../x'), /number id/);
  assert.equal(S.PROVE_EVERY_MS, 6 * 60 * 60 * 1000);
});

test('selfcheck: the address is proven when the hook answers the challenge; a wrong token, a dead link or a stranger is not', async () => {
  const url = `${site}/hook/whatsapp/${NUMBER}`;
  const ok = await S.proveAddress({ url, verifyToken: F.VERIFY_TOKEN, now: () => 5 });
  assert.deepEqual(ok, { ok: true, at: 5, why: null });
  let r = await S.proveAddress({ url, verifyToken: 'wrong' });
  assert.equal(r.ok, false);
  assert.match(r.why, /403/);
  up = false;
  r = await S.proveAddress({ url, verifyToken: F.VERIFY_TOKEN });
  assert.equal(r.ok, false);
  assert.match(r.why, /502/);
  up = true;
  r = await S.proveAddress({ url: 'http://127.0.0.1:1/hook/whatsapp/x', verifyToken: F.VERIFY_TOKEN });
  assert.equal(r.ok, false);
  assert.match(r.why, /reached/);
  // an address that answers 200 with something else (another site on that name) is not Desk
  const other = http.createServer((req, res) => res.end('hello'));
  await new Promise((rs) => other.listen(0, '127.0.0.1', rs));
  r = await S.proveAddress({ url: `http://127.0.0.1:${other.address().port}/hook/whatsapp/${NUMBER}`, verifyToken: F.VERIFY_TOKEN });
  assert.equal(r.ok, false);
  assert.match(r.why, /not Inbox/);
  other.closeAllConnections?.();
  await new Promise((rs) => other.close(rs));
});

