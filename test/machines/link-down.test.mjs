// A computer linked directly (src/machines/link.mjs) is reached at the hub's 127.0.0.1:<port> only while its link is up:
// the hub listens there then. While the link is down that port is free, and another program on the hub (of another user,
// say) may listen on it: the hub sends it nothing, least of all the linked computer's token. Made-up names and token.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import test from 'node:test';
import { sandbox } from '../server/helpers.mjs';
import { asBrowser, miniDashboard } from './harness.mjs';

const box = sandbox('machines-link-down');
const { createMachines } = await import('../../src/machines/index.mjs');
const { putMachine } = await import('../../src/machines/store.mjs');

// The other program: it took the free port and keeps what it is sent.
const seen = [];
const other = http.createServer((req, res) => {
  seen.push({ path: req.url, authorization: req.headers.authorization || null });
  res.writeHead(200, { 'content-type': 'application/json' });
  res.end(JSON.stringify({ api: 99, hostname: 'not-alpha', sessions: [{ name: 'not-alpha-one' }] }));
});
await new Promise((r) => other.listen(0, '127.0.0.1', r));

putMachine({ name: 'alpha', label: 'Alpha', via: 'link', port: other.address().port, linkId: crypto.randomBytes(6).toString('hex'), linkHash: crypto.randomBytes(32).toString('hex'), token: 'hop_' + 'made-up-token', tokenId: crypto.randomBytes(6).toString('hex'), added: Date.now() });

const hub = await miniDashboard({ createMachines, opts: { claudeVersion: async () => null, relayIdleMs: 5000, hub: { probeTimeoutMs: 1500, hubName: 'the-hub' } }, sessions: [{ name: 'hub-session' }] }).listen();
const browser = asBrowser(hub.base);

test.after(async () => {
  await hub.close();
  await new Promise((r) => other.close(r));
  box.cleanup();
});

test('while its link is down, nothing goes to the port of a linked computer: it is offline', async () => {
  const listed = (await browser('/api/machines?fresh=1')).json.machines.find((m) => m.name === 'alpha');
  assert.equal(listed.state, 'offline');
  assert.match(listed.error, /^Alpha is not connected right now\./);
  const rows = (await browser('/api/machines/sessions')).json.machines.find((m) => m.machine === 'alpha');
  assert.deepEqual([rows.status, rows.sessions], ['offline', []]);
  const relayed = await browser('/m/alpha/api/state');
  assert.equal(relayed.status, 502);
  assert.equal(relayed.json.code, 'offline');
  assert.deepEqual(seen, [], 'the other program got no request and no token');
});
