// The authority a hub hands out at /api/link/ca (src/machines/hubcert.mjs fetchHubAuthority), asked before this
// computer joins it: whatever the other side sends (too much, or a start of an answer and then nothing), the answer is
// null in time and no error is left for nobody to hear (that ends the process: the dashboard, or `hoprig join`).
// Made-up hub on 127.0.0.1 with a throwaway authority (certs.mjs).
// The same for this hub's own authority from Caddy's admin API (caddyRoot), which the public /api/link/ca asks: a
// made-up admin address on a port of the test's own, never Caddy's default.
import assert from 'node:assert/strict';
import http from 'node:http';
import https from 'node:https';
import test from 'node:test';
import { makeAuthority } from './certs.mjs';

const { caddyRoot, fetchHubAuthority } = await import('../../src/machines/hubcert.mjs');
const A = makeAuthority('Hub Alpha');

const uncaught = [];
const note = (e) => uncaught.push(e);
process.on('uncaughtException', note);
test.after(() => process.off('uncaughtException', note));

/** A made-up hub whose /api/link/ca answer is written by `answer(res)`. */
async function hub(answer) {
  const leaf = A.leaf('127.0.0.1');
  const s = https.createServer({ key: leaf.keyPem, cert: leaf.cert + A.inter.cert }, (req, res) => answer(res));
  await new Promise((r) => s.listen(0, '127.0.0.1', r));
  return { s, ep: { protocol: 'https:', hostname: '127.0.0.1', port: s.address().port, basePath: '' } };
}
const nap = (ms) => new Promise((r) => setTimeout(r, ms));
const within = (p, ms) => Promise.race([p, nap(ms).then(() => 'no answer')]);

test('an answer of more than 64 KiB is null, and nothing is left uncaught', async () => {
  const { s, ep } = await hub((res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ certificate: 'x'.repeat(200 * 1024) }));
  });
  try {
    assert.equal(await within(fetchHubAuthority(ep, { timeoutMs: 2000 }), 3000), null);
    await nap(200);
    assert.deepEqual(uncaught.map((e) => e.code || e.message), [], 'an uncaught error would end the process');
  } finally {
    s.closeAllConnections();
    s.close();
  }
});

test('an admin API that starts its answer and then stops: null after the wait, and nothing is left uncaught', async () => {
  const s = http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.write('{"root_certificate":');
  });
  await new Promise((r) => s.listen(0, '127.0.0.1', r));
  try {
    assert.equal(await within(caddyRoot({ admin: `http://127.0.0.1:${s.address().port}`, files: [], timeoutMs: 300 }), 3000), null);
    await nap(200);
    assert.deepEqual(uncaught.map((e) => e.code || e.message), [], 'an uncaught error would end the process');
  } finally {
    s.closeAllConnections();
    s.close();
  }
});

test('an answer that starts and then stops is null after the wait, and nothing is left uncaught', async () => {
  const { s, ep } = await hub((res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.write('{"certificate":');
  });
  try {
    assert.equal(await within(fetchHubAuthority(ep, { timeoutMs: 300 }), 3000), null);
    await nap(200);
    assert.deepEqual(uncaught.map((e) => e.code || e.message), [], 'an uncaught error would end the process');
  } finally {
    s.closeAllConnections();
    s.close();
  }
});
