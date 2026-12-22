// Meta's callback (src/desk/api/hook.mjs, route `hook` and `hook-handshake`): the GET handshake with the verify token,
// the signature on the raw body checked before anything is parsed, at most 3 MB (3 MB plus one byte refused), the
// answer 200 at once while the payload is handed on, and a retried duplicate dropped by the transport. A real http
// server on 127.0.0.1 (a free port from the system); the app secret is made up.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hd2h-')));
const home = path.join(tmp, 'h');
Object.assign(process.env, { HOME: home, USERPROFILE: home, HOPRIG_CONFIG_DIR: path.join(home, 'c'), HOPRIG_STATE_DIR: path.join(home, 's') });

const H = await import('../../../src/desk/api/hook.mjs');
const K = await import('../../../src/desk/api/keys.mjs');
const { apiTransport } = await import('../../../src/desk/api/transport.mjs');
const F = await import('./fixtures/meta.mjs');
const { fakeGraph } = await import('./fakegraph.mjs');

const NUMBER = 'n_api_hook1';
const received = [];
let slow = 0;
const target = {
  checkSignature: (raw, header) => H.signatureOk(raw, header, F.APP_SECRET),
  checkVerifyToken: (given) => H.sameText(given, F.VERIFY_TOKEN),
  receive: async (payload) => {
    if (slow) await new Promise((r) => setTimeout(r, slow));
    received.push(payload);
  },
};
let find = (n) => (n === NUMBER ? target : null);
const server = http.createServer((req, res) => {
  const m = /^\/hook\/whatsapp\/([^/?]+)/.exec(req.url);
  if (!m) return res.writeHead(404).end();
  H.handleHook(req, res, { number: decodeURIComponent(m[1]), find: (n) => find(n) });
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;
const g = await fakeGraph();
test.after(async () => {
  server.closeAllConnections?.();
  await new Promise((r) => server.close(r));
  await g.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});
const settle = () => new Promise((r) => setTimeout(r, 30));
const post = (raw, sig, { number = NUMBER, headers = {} } = {}) =>
  fetch(`${base}/hook/whatsapp/${number}`, { method: 'POST', body: raw, headers: { 'content-type': 'application/json', ...(sig === null ? {} : { 'x-hub-signature-256': sig ?? F.sign(raw) }), ...headers } });

test('hook: the handshake answers the challenge only for subscribe with the right verify token', async () => {
  const q = (mode, token, challenge = '1158201444') => `${base}/hook/whatsapp/${NUMBER}?hub.mode=${mode}&hub.verify_token=${encodeURIComponent(token)}&hub.challenge=${challenge}`;
  let r = await fetch(q('subscribe', F.VERIFY_TOKEN));
  assert.equal(r.status, 200);
  assert.equal(await r.text(), '1158201444');
  assert.match(r.headers.get('content-type'), /^text\/plain/);
  assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
  for (const [mode, token, ch] of [['subscribe', 'wrong'], ['unsubscribe', F.VERIFY_TOKEN], ['subscribe', ''], ['subscribe', F.VERIFY_TOKEN, '<script>']]) {
    r = await fetch(q(mode, token, ch));
    assert.equal(r.status, 403, `${mode} ${token} ${ch}`);
    assert.ok(!(await r.text()).includes('script'));
  }
  r = await fetch(`${base}/hook/whatsapp/n_api_nosuch?hub.mode=subscribe&hub.verify_token=${F.VERIFY_TOKEN}&hub.challenge=1`);
  assert.equal(r.status, 404);
});

test('hook: a signed body is answered 200 and handed on; a wrong, missing or reformatted signature is 401 and nothing is handed on', async () => {
  received.length = 0;
  const raw = JSON.stringify(F.inbound('text'));
  let r = await post(raw);
  assert.equal(r.status, 200);
  await settle();
  assert.equal(received.length, 1);
  assert.deepEqual(received[0], JSON.parse(raw));
  for (const sig of [null, 'sha256=' + '0'.repeat(64), F.sign(raw, 'another-' + 'secret'), F.sign(raw).replace('sha256=', 'sha1='), 'sha256=zz', F.sign(raw).toUpperCase()]) {
    r = await post(raw, sig);
    assert.equal(r.status, 401, String(sig));
  }
  // the signature is of the raw bytes: the same JSON with other spacing does not pass with it
  r = await post(JSON.stringify(JSON.parse(raw), null, 1), F.sign(raw));
  assert.equal(r.status, 401);
  await settle();
  assert.equal(received.length, 1);
});

test('hook: a signed body that is not JSON is 400; an unknown number is 404; another method is 405', async () => {
  received.length = 0;
  let r = await post('not json', F.sign('not json'));
  assert.equal(r.status, 400);
  r = await post('{}', F.sign('{}'), { number: 'n_api_nosuch' });
  assert.equal(r.status, 404);
  r = await fetch(`${base}/hook/whatsapp/${NUMBER}`, { method: 'PUT', body: '{}' });
  assert.equal(r.status, 405);
  await settle();
  assert.equal(received.length, 0);
});

// A sender on a plain socket: the status line it read and any error of its connection, as a sender on any system
// sees them. `late`: the body is written only after the answer has come, as a sender on macOS or Windows does (their
// socket buffers are small, so most of 3 MB is still unwritten when a server answers early); a server that closes
// then resets the connection, and the sender loses the 413 (fetch failed with EPIPE on GitHub's macOS and Windows
// runners). `chunked`: no Content-Length.
const rawPost = (body, { late = false, chunked = false, sig = F.sign(body) } = {}) =>
  new Promise((resolve) => {
    const sock = net.connect(server.address().port, '127.0.0.1');
    let got = '';
    let error = null;
    let sent = false;
    const head = [`POST /hook/whatsapp/${NUMBER} HTTP/1.1`, 'host: 127.0.0.1', 'content-type: application/json', `x-hub-signature-256: ${sig}`, chunked ? 'transfer-encoding: chunked' : `content-length: ${body.length}`, '', ''].join('\r\n');
    const send = () => {
      if (sent) return;
      sent = true;
      if (!chunked) return sock.end(body);
      for (let i = 0; i < body.length; i += 65536) {
        const part = body.subarray(i, i + 65536);
        sock.write(`${part.length.toString(16)}\r\n`);
        sock.write(part);
        sock.write('\r\n');
      }
      sock.end('0\r\n\r\n');
    };
    sock.on('data', (d) => {
      got += d.toString('latin1');
      if (late && /^HTTP\/1\.1 \d{3} /.test(got)) send();
    });
    sock.on('error', (e) => (error = e.code || String(e)));
    sock.on('close', () => resolve({ status: Number(/^HTTP\/1\.1 (\d{3}) /.exec(got)?.[1]) || null, error, sent }));
    sock.write(head);
    if (!late) send();
  });

test('hook: exactly 3 MB passes, 3 MB plus one byte is 413 before the signature is looked at', async () => {
  received.length = 0;
  assert.equal(H.HOOK_MAX, 3 * 1024 * 1024);
  const shell = JSON.stringify({ ...F.inbound('text'), pad: '' });
  const pad = 'x'.repeat(H.HOOK_MAX - Buffer.byteLength(shell));
  const exact = JSON.stringify({ ...F.inbound('text'), pad });
  assert.equal(Buffer.byteLength(exact), H.HOOK_MAX);
  const r = await post(exact);
  assert.equal(r.status, 200);
  const over = Buffer.from(JSON.stringify({ ...F.inbound('text'), pad: pad + 'x' }));
  assert.equal(over.length, H.HOOK_MAX + 1);
  // With a Content-Length (answered before a byte of the body is read) and without one (chunked: counted while it is
  // read); written at once, and written only after the 413 has come: the sender reads the 413, its writes all go
  // through (the rest of the body is read and thrown away) and the connection ends without a reset.
  for (const chunked of [false, true]) {
    for (const late of chunked ? [false] : [false, true]) {
      const got = await rawPost(over, { chunked, late });
      assert.deepEqual(got, { status: 413, error: null, sent: true }, `chunked ${chunked}, late ${late}`);
    }
  }
  // A wrong signature changes nothing: the size is refused before the signature is looked at.
  assert.deepEqual(await rawPost(over, { late: true, sig: 'sha256=' + '0'.repeat(64) }), { status: 413, error: null, sent: true });
  await settle();
  assert.equal(received.length, 1);
});

test('hook: a body that says it is longer than what is ever read after a 413 is answered 413 and cut at once', async () => {
  received.length = 0;
  const huge = Buffer.alloc(H.HOOK_DRAIN + 1, 120);
  const got = await rawPost(huge, { late: true, sig: 'sha256=' + '0'.repeat(64) });
  assert.equal(got.status, 413);
  assert.equal(got.sent, true);
  // Its writes end in a reset (Linux, macOS: ECONNRESET or EPIPE; Windows: also ECONNABORTED), after the 413 was read.
  assert.ok(['ECONNRESET', 'EPIPE', 'ECONNABORTED'].includes(got.error), String(got.error));
  await settle();
  assert.equal(received.length, 0);
});

test('hook: the answer does not wait for the payload to be stored', async () => {
  received.length = 0;
  slow = 1500;
  const t0 = Date.now();
  const r = await post(JSON.stringify(F.inbound('text')));
  assert.equal(r.status, 200);
  assert.ok(Date.now() - t0 < 1000, `took ${Date.now() - t0} ms`);
  slow = 0;
  await new Promise((r2) => setTimeout(r2, 1700));
  assert.equal(received.length, 1);
});

test('hook: with the API transport, a retried duplicate reaches the store once', async () => {
  K.writeApiKeys('n_api_hook2', { token: F.TOKEN, appSecret: F.APP_SECRET, verifyToken: F.VERIFY_TOKEN, phoneNumberId: F.PHONE_NUMBER_ID, businessId: F.WABA_ID, tokenEnds: null });
  const t = apiTransport({ number: 'n_api_hook2', base: g.base });
  const events = [];
  await t.start(async (ev) => void events.push(ev));
  find = (n) => (n === 'n_api_hook2' ? t.hook() : null);
  const raw = JSON.stringify(F.inbound('text', { id: 'wamid.DUP1' }));
  assert.equal((await post(raw, F.sign(raw), { number: 'n_api_hook2' })).status, 200);
  assert.equal((await post(raw, F.sign(raw), { number: 'n_api_hook2' })).status, 200);
  await settle();
  assert.deepEqual(events.filter((e) => e.type === 'message').map((e) => e.message.externalId), ['wamid.DUP1']);
  // the transport's own hook checks the secret and the verify token of its key file
  assert.equal(t.hook().checkSignature(Buffer.from(raw), F.sign(raw)), true);
  assert.equal(t.hook().checkSignature(Buffer.from(raw), F.sign(raw, 'x')), false);
  assert.equal(t.hook().checkVerifyToken(F.VERIFY_TOKEN), true);
  assert.equal(t.hook().checkVerifyToken('nope'), false);
  await t.stop();
  assert.equal(t.hook(), null);
  find = (n) => (n === NUMBER ? target : null);
});

test('hook: signatureOk is constant time on the hex and refuses every other form', () => {
  const raw = Buffer.from('{"a":1}');
  assert.equal(H.signatureOk(raw, F.sign(raw), F.APP_SECRET), true);
  for (const bad of [undefined, null, '', 'sha256=', F.sign(raw) + '0', F.sign(raw).slice(0, -1), ['x']]) assert.equal(H.signatureOk(raw, bad, F.APP_SECRET), false, String(bad));
  assert.equal(H.signatureOk(raw, F.sign(raw), ''), false);
});

test('hook: sameText takes only the very text; a prefix, a longer text, another text of the same length and a non-text are refused', () => {
  const want = K.makeVerifyToken();
  assert.equal(want.length, 43);
  assert.equal(H.sameText(want, want), true);
  const other = (want[0] === 'A' ? 'B' : 'A') + want.slice(1);
  for (const bad of [other, want.slice(0, -1), `${want}x`, `${want}\u0000`, '', undefined, null, ['x'], Buffer.from(want)]) assert.equal(H.sameText(bad, want), false, String(bad));
  assert.equal(H.sameText('', ''), false, 'an empty token is never one');
  assert.equal(H.sameText('ä', 'ä'), true, 'compared as bytes');
  assert.equal(H.sameText('ä', 'a'), false);
});
