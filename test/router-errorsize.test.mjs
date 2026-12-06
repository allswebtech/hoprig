// A provider's refusal is read only for its words (src/router.mjs errorText): a compressed one is unpacked only up to a
// bound, so a small body that unpacks to gigabytes cannot fill the router's memory, and the refusal still reaches Claude
// Code as it came. A small compressed refusal is still read (its mend still works). A stand-in provider, made-up names.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { test } from 'node:test';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hoprig-router-errorsize-'));
process.env.HOPRIG_CONFIG_DIR = path.join(tmp, 'config');
process.env.HOPRIG_STATE_DIR = path.join(tmp, 'state');
process.env.CLAUDE_CONFIG_DIR = path.join(tmp, 'claude');
delete process.env.HOPRIG_PROFILES_DIR;

// What the router's unpacking made: the size of each result, or the code it stopped with.
const made = [];
for (const name of ['gunzipSync', 'brotliDecompressSync', 'inflateSync']) {
  const real = zlib[name];
  zlib[name] = (buf, opts) => {
    try {
      const out = real(buf, opts);
      made.push(out.length);
      return out;
    } catch (e) {
      made.push(e.code || 'error');
      throw e;
    }
  };
}

const BOUND = 1024 * 1024; // the router reads at most this much of a refusal
const BIG = Buffer.alloc(64 * 1024 * 1024, 0x20); // 64 MiB of spaces: a brotli body of about a hundred bytes
const pack = { gzip: (b) => zlib.gzipSync(b), br: (b) => zlib.brotliCompressSync(b), deflate: (b) => zlib.deflateSync(b) };

let answer = () => ({ status: 200, headers: {}, body: Buffer.from('{"id":"msg_ok"}') });
const seen = [];
const provider = http.createServer((req, res) => {
  seen.push(req.headers);
  req.resume();
  req.on('end', () => {
    const a = answer();
    res.writeHead(a.status, { 'content-type': 'application/json', 'content-length': String(a.body.length), ...a.headers });
    res.end(a.body);
  });
});
const pPort = await new Promise((r) => provider.listen(0, '127.0.0.1', () => r(provider.address().port)));

const P = await import('../src/profiles.mjs');
const A = await import('../src/autoswitch.mjs');
const R = await import('../src/router.mjs');

P.writeProfile('gw', { env: { ANTHROPIC_BASE_URL: `http://127.0.0.1:${pPort}`, ANTHROPIC_AUTH_TOKEN: 'gateway-token' } });
A.setAutoSwitch({ enabled: true, order: ['gw'] });

const KEY = 'q'.repeat(48);
const router = R.createRouter({ key: KEY, version: 'test' });
const rPort = await new Promise((r) => router.listen(0, '127.0.0.1', () => r(router.address().port)));
test.after(() => {
  router.close(); provider.close();
  router.closeAllConnections(); provider.closeAllConnections();
  fs.rmSync(tmp, { recursive: true, force: true });
});

// The answer's raw bytes (no fetch: it would unpack them itself).
const ask = (headers = {}) => new Promise((resolve, reject) => {
  const body = JSON.stringify({ model: 'claude-opus-5-5', max_tokens: 5, messages: [{ role: 'user', content: 'hi' }] });
  const req = http.request({ host: '127.0.0.1', port: rPort, method: 'POST', path: `/${KEY}/as/gw/v1/messages`, headers: { 'content-type': 'application/json', authorization: 'Bearer gateway-token', 'x-claude-code-session-id': '33333333-3333-4333-8333-333333333333', ...headers } }, (res) => {
    const chunks = [];
    res.on('data', (c) => chunks.push(c));
    res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, raw: Buffer.concat(chunks) }));
  });
  req.on('error', reject);
  req.end(body);
});

test('a compressed refusal that unpacks to 64 MiB is not unpacked past the bound, and reaches Claude Code as it came', async () => {
  for (const enc of ['br', 'gzip', 'deflate']) {
    made.length = 0;
    const packed = pack[enc](BIG);
    assert.ok(packed.length < BOUND, `${enc}: the packed body is small (${packed.length} bytes)`);
    answer = () => ({ status: 400, headers: { 'content-encoding': enc }, body: packed });
    const r = await ask();
    assert.equal(r.status, 400, enc);
    assert.equal(r.headers['content-encoding'], enc);
    assert.ok(r.raw.equals(packed), `${enc}: the refusal is passed on byte for byte`);
    assert.ok(made.length >= 1, `${enc}: the router read the refusal's words`);
    for (const m of made) assert.ok(m === 'ERR_BUFFER_TOO_LARGE' || (typeof m === 'number' && m <= BOUND), `${enc}: unpacked ${m} bytes, more than the bound of ${BOUND}`);
  }
});

test('a refusal larger than what the router reads of it still ends: its length says what is sent, nothing waits', async () => {
  const words = Buffer.from(JSON.stringify({ type: 'error', error: { type: 'invalid_request_error', message: `too much: ${'x'.repeat(2 * BOUND)}` } }));
  answer = () => ({ status: 400, headers: {}, body: words });
  const r = await Promise.race([ask(), new Promise((resolve) => setTimeout(() => resolve(null), 5000).unref())]);
  assert.ok(r, 'the answer ended within 5 seconds');
  assert.equal(r.status, 400);
  assert.equal(Number(r.headers['content-length']), r.raw.length, 'the length named is the length sent');
});

test('a small compressed refusal is still read: the beta it names is taken away and the request is sent once more', async () => {
  seen.length = 0;
  let n = 0;
  const words = Buffer.from(JSON.stringify({ type: 'error', error: { type: 'invalid_request_error', message: 'unsupported header anthropic-beta: made-up-beta-2026' } }));
  answer = () => (n++ === 0 ? { status: 400, headers: { 'content-encoding': 'gzip' }, body: zlib.gzipSync(words) } : { status: 200, headers: {}, body: Buffer.from('{"id":"msg_ok"}') });
  const r = await ask({ 'anthropic-beta': 'made-up-beta-2026' });
  assert.equal(r.status, 200);
  assert.equal(seen.length, 2, 'sent twice: as it came, then mended');
  assert.equal(seen[0]['anthropic-beta'], 'made-up-beta-2026');
  assert.equal(seen[1]['anthropic-beta'], undefined, 'the named beta went');
});
