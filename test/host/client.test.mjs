// The HTTPS line to a panel: only https, a trusted certificate or the pinned one, nothing sent before the certificate
// is judged, timeouts and plain errors that say the next step (src/host/client.mjs).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import test from 'node:test';
import { HostError, get, normalPin, parseAddress, readCertificate } from '../../src/host/client.mjs';
import { TOKEN, startPanel } from './fakepanel.mjs';

const AUTH = `cpanel bob:${TOKEN}`;

test('an address is read as the browser shows it; only https, no user name in it', () => {
  assert.deepEqual(parseAddress('Example.COM'), { host: 'example.com', port: null });
  assert.deepEqual(parseAddress('example.com:2083'), { host: 'example.com', port: 2083 });
  assert.deepEqual(parseAddress('https://cp.example.com:2083/cpsess0000000000/frontend/jupiter/index.html'), { host: 'cp.example.com', port: 2083 });
  assert.deepEqual(parseAddress('[::1]:2087'), { host: '::1', port: 2087 });
  assert.throws(() => parseAddress('http://example.com:2082'), (e) => e instanceof HostError && /HTTPS only/.test(e.message));
  assert.throws(() => parseAddress('https://bob:pw@example.com'), /without a user name or password/);
  for (const bad of ['', 'exa mple.com', 'ex_ample.com', '-x.com', 'a..b']) assert.throws(() => parseAddress(bad), HostError, bad);
});

test('a fingerprint is taken in any spelling, and only a whole SHA-256 one', () => {
  const hex = 'ab'.repeat(32);
  const want = 'AB:'.repeat(31) + 'AB';
  assert.equal(normalPin(hex), want);
  assert.equal(normalPin(`sha256/${want.toLowerCase()}`), want);
  assert.equal(normalPin('ab:cd'), null);
});

test('a trusted certificate is used; a self-signed one is refused before anything is sent, and named by its fingerprint', async () => {
  const good = await startPanel({ trusted: true });
  const self = await startPanel();
  try {
    const r = await get({ host: '127.0.0.1', port: good.port }, '/execute/SSH/get_shell', { auth: AUTH, ca: good.ca });
    assert.equal(r.status, 200);
    assert.equal(JSON.parse(r.body).status, 1);
    await assert.rejects(get({ host: '127.0.0.1', port: self.port }, '/execute/SSH/get_shell', { auth: AUTH }), (e) => {
      assert.equal(e.code, 'certificate');
      assert.match(e.message, /self-signed/);
      assert.match(e.message, /nothing was sent/);
      assert.equal(e.details.fingerprint, self.fingerprint);
      assert.ok(!e.message.includes(TOKEN));
      return true;
    });
    assert.equal(self.requests.length, 0, 'the token never reached the untrusted panel');
    const c = await readCertificate({ host: '127.0.0.1', port: self.port });
    assert.equal(c.trusted, false);
    assert.equal(c.fingerprint, self.fingerprint);
    assert.match(c.why, /self-signed/);
    assert.equal((await readCertificate({ host: '127.0.0.1', port: good.port }, { ca: good.ca })).trusted, true);
  } finally {
    await good.close();
    await self.close();
  }
});

test('the pinned fingerprint lets a self-signed panel in; another one is refused and nothing is sent', async () => {
  const self = await startPanel();
  try {
    const r = await get({ host: '127.0.0.1', port: self.port, pin: self.fingerprint }, '/execute/SSH/get_shell', { auth: AUTH });
    assert.equal(r.status, 200);
    const before = self.requests.length;
    const other = 'AB:'.repeat(31) + 'AB';
    await assert.rejects(get({ host: '127.0.0.1', port: self.port, pin: other }, '/execute/SSH/get_shell', { auth: AUTH }), (e) => e.code === 'certificate-changed' && /not the one you confirmed/.test(e.message));
    assert.equal(self.requests.length, before);
  } finally {
    await self.close();
  }
});

test('a port with nothing on it, a port that is not HTTPS and a silent one each say the next step', async () => {
  const free = await new Promise((r) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); }); });
  await assert.rejects(get({ host: '127.0.0.1', port: free }, '/'), (e) => e.code === 'refused' && /2083 and WHM on 2087/.test(e.message));
  const plain = net.createServer((s) => s.end('HTTP/1.1 400 Bad Request\r\n\r\n')).listen(0, '127.0.0.1');
  const silent = net.createServer(() => {}).listen(0, '127.0.0.1');
  await Promise.all([new Promise((r) => plain.once('listening', r)), new Promise((r) => silent.once('listening', r))]);
  try {
    await assert.rejects(get({ host: '127.0.0.1', port: plain.address().port }, '/'), (e) => ['not-https', 'line'].includes(e.code) && /HTTPS|broke/.test(e.message));
    await assert.rejects(get({ host: '127.0.0.1', port: silent.address().port }, '/', { timeoutMs: 300 }), (e) => e.code === 'timeout' && /no answer/.test(e.message));
  } finally {
    plain.close();
    silent.close();
  }
});

test('an answer larger than the limit is not read', async () => {
  const p = await startPanel({ trusted: true });
  try {
    await assert.rejects(get({ host: '127.0.0.1', port: p.port }, '/execute/Variables/get_user_information', { auth: AUTH, ca: p.ca, maxBytes: 100 }), (e) => e.code === 'too-large');
  } finally {
    await p.close();
  }
});

test('a trusted certificate made for another name is not trusted for this address, and says which name it is for', async () => {
  const p = await startPanel({ trusted: true, dns: ['server.example.net'], ips: [] });
  try {
    await assert.rejects(get({ host: '127.0.0.1', port: p.port }, '/', { auth: AUTH, ca: p.ca }), (e) => e.code === 'certificate' && /made for server\.example\.net, not for 127\.0\.0\.1/.test(e.message));
    assert.equal(p.requests.length, 0);
  } finally {
    await p.close();
  }
});

test('a request keeps the system\'s check on: a pinned panel is trusted as exactly its own certificate; only the read of a fingerprint, which sends nothing, turns it off', () => {
  const src = fs.readFileSync(new URL('../../src/host/client.mjs', import.meta.url), 'utf8');
  const off = [...src.matchAll(/rejectUnauthorized: false/g)];
  assert.equal(off.length, 1, 'one place turns the check off');
  const peek = src.slice(src.indexOf('function peekCertificate('), src.indexOf('\n}\n', src.indexOf('function peekCertificate(')));
  assert.ok(peek.includes('rejectUnauthorized: false'), 'and that place is the read of the certificate');
  assert.doesNotMatch(peek, /\.write\(|https\.request/, 'which writes nothing');
  assert.match(src, /rejectUnauthorized: true, ca: \[pem\], allowPartialTrustChain: true, checkServerIdentity/);
});

test('a pinned panel whose certificate comes from an authority nobody trusts is let in by its pin; a pin of another certificate is not', async () => {
  const p = await startPanel({ trusted: true });
  try {
    await assert.rejects(get({ host: '127.0.0.1', port: p.port }, '/execute/SSH/get_shell', { auth: AUTH }), (e) => e.code === 'certificate' && e.details.fingerprint === p.fingerprint);
    const r = await get({ host: '127.0.0.1', port: p.port, pin: p.fingerprint }, '/execute/SSH/get_shell', { auth: AUTH });
    assert.equal(r.status, 200);
    const n = p.requests.length;
    const again = await get({ host: '127.0.0.1', port: p.port, pin: p.fingerprint }, '/execute/SSH/get_shell', { auth: AUTH });
    assert.equal(again.status, 200, 'a second request on the same pin');
    assert.equal(p.requests.length, n + 1);
  } finally {
    await p.close();
  }
});
