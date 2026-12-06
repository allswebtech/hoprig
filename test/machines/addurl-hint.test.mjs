// A computer added by its address over plain http gets the hint that the token travels in the clear
// (src/machines/hub.mjs addByUrl). Only a loopback address is left without it: a host NAME that starts with 127. or with
// localhost is a name in the DNS like any other. The made-up names are answered by a stand-in name lookup with this
// computer's 127.0.0.1, where a stand-in dashboard of the test's own answers; no name goes to a real DNS server.
import assert from 'node:assert/strict';
import dns from 'node:dns';
import http from 'node:http';
import test from 'node:test';
import { sandbox } from '../server/helpers.mjs';

const box = sandbox('machines-addurl-hint');
const { createHub } = await import('../../src/machines/hub.mjs');

const realLookup = dns.lookup;
const STAND_IN = new Set(['127.example.com', '127.0.0.1.example.com', 'localhost.example.com', 'localhost']);
dns.lookup = function lookup(host, opts, cb) {
  if (!STAND_IN.has(host)) return realLookup.apply(this, arguments);
  const done = typeof opts === 'function' ? opts : cb;
  if (opts && typeof opts === 'object' && opts.all) return process.nextTick(done, null, [{ address: '127.0.0.1', family: 4 }]);
  return process.nextTick(done, null, '127.0.0.1', 4);
};

// The other dashboard: it pairs with any code and says who it is.
const other = http.createServer((req, res) => {
  req.resume();
  const send = (body) => {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify(body));
  };
  if (req.url === '/api/pair/claim') return send({ hoprig: 'pair', token: 'hop_' + 'made-up-token', tokenId: 'abcdefabcdef', hostname: 'alpha', platform: 'linux', version: '0.0.0' });
  if (req.url === '/api/machine') return send({ api: 1, hostname: 'alpha', platform: 'linux', version: '0.0.0' });
  return send({ revoked: true });
});
await new Promise((r) => other.listen(0, '127.0.0.1', r));
const { port } = other.address();
const hub = createHub({ hubName: 'the-hub', probeTimeoutMs: 1500 });

test.after(async () => {
  dns.lookup = realLookup;
  hub.close();
  await new Promise((r) => other.close(r));
  box.cleanup();
});

const hintOf = async (url) => {
  const r = await hub.addByUrl({ url, code: 'K7QM-4XP2' });
  await hub.remove(r.machine.name);
  return r.hint;
};

test('plain http to a host name that starts with 127. or localhost gets the hint; a loopback address does not', async () => {
  for (const host of ['127.example.com', '127.0.0.1.example.com', 'localhost.example.com']) {
    assert.match(String(await hintOf(`http://${host}:${port}`)), /^This address is not encrypted: the token travels in the clear\./, host);
  }
  for (const host of ['127.0.0.1', 'localhost']) {
    assert.equal(await hintOf(`http://${host}:${port}`), null, host);
  }
});
