// LBL-53: a provider whose gateway cannot answer it ("Needs an account in TRouteAI", "TRouteAI is not installed": the
// mark src/server/accounts.mjs gatewayNeeds reads) is passed over by Auto mode as by the default of a new session,
// while another provider of the order works. The mark is read in the dashboard; the launcher and the router are
// processes of their own, so they read what the dashboard noted last (src/defaultprovider.mjs noteGatewayNeeds).
// Made-up providers and stand-in endpoints only.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import http from 'node:http';
import test from 'node:test';
import { sandbox } from '../server/helpers.mjs';

const box = sandbox('lbl53-gwneeds');

function endpoint() {
  const seen = [];
  const server = http.createServer((req, res) => {
    req.resume();
    req.on('end', () => {
      seen.push(req.url);
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end('{"id":"msg_1"}');
    });
  });
  return { server, seen, listen: () => new Promise((r) => server.listen(0, '127.0.0.1', () => r(server.address().port))) };
}
const gwEnd = endpoint();
const freeEnd = endpoint();
const gwPort = await gwEnd.listen();
const freePort = await freeEnd.listen();

const P = await import('../../src/profiles.mjs');
const A = await import('../../src/autoswitch.mjs');
const C = await import('../../src/config.mjs');
const R = await import('../../src/router.mjs');
const D = await import('../../src/defaultprovider.mjs');

P.writeProfile('gw', { label: 'API via TRouteAI', env: { ANTHROPIC_BASE_URL: `http://127.0.0.1:${gwPort}`, ANTHROPIC_AUTH_TOKEN: 'made-up-gw-0123456789' } });
P.writeProfile('free', { label: 'Other API', env: { ANTHROPIC_BASE_URL: `http://127.0.0.1:${freePort}`, ANTHROPIC_AUTH_TOKEN: 'made-up-free-0123456789' } });
A.setAutoSwitch({ enabled: true, order: ['gw', 'free'] });
const setMode = (mode) => C.saveConfig({ autoSwitch: { ...C.loadConfig().autoSwitch, mode } });

const router = R.createRouter({ key: 'k'.repeat(48), version: 'test' });
const rPort = await new Promise((r) => router.listen(0, '127.0.0.1', () => r(router.address().port)));
test.after(() => {
  for (const s of [router, gwEnd.server, freeEnd.server]) { s.close(); s.closeAllConnections(); }
  box.cleanup();
});

const who = () => R.autoIdentityChosen(A.usableOrder(), P.listProfiles(), A.unavailableProfiles(), [])?.name;

// What a launcher started apart from the dashboard chooses: a process of its own, with the same folders.
const whoElsewhere = () => execFileSync(process.execPath, ['--input-type=module', '-e', `
  const P = await import(${JSON.stringify(new URL('../../src/profiles.mjs', import.meta.url).href)});
  const A = await import(${JSON.stringify(new URL('../../src/autoswitch.mjs', import.meta.url).href)});
  const R = await import(${JSON.stringify(new URL('../../src/router.mjs', import.meta.url).href)});
  process.stdout.write(String(R.autoIdentityChosen(A.usableOrder(), P.listProfiles(), A.unavailableProfiles(), [])?.name));
`], { env: process.env, encoding: 'utf8', timeout: 20_000 });

test('LBL-53: no mark, Auto runs on the first of the order', () => {
  D.noteGatewayNeeds({});
  for (const mode of ['order', 'chooses']) {
    setMode(mode);
    assert.equal(who(), 'gw', mode);
  }
});

test('LBL-53: a provider that needs an account in its gateway is passed over by Auto while another one works', () => {
  D.noteGatewayNeeds({ gw: 'account', free: null });
  for (const mode of ['order', 'chooses']) {
    setMode(mode);
    assert.equal(who(), 'free', mode);
  }
  D.noteGatewayNeeds({ gw: 'install' });
  assert.equal(who(), 'free', 'not installed: the same');
  A.setAutoSwitch({ order: ['gw'] });
  assert.equal(who(), 'gw', 'nothing else in the order: it stays');
  A.setAutoSwitch({ order: ['gw', 'free'] });
});

test('LBL-53: a launcher in a process of its own reads the mark the dashboard noted', () => {
  setMode('order');
  D.noteGatewayNeeds({ gw: 'account' });
  assert.equal(whoElsewhere(), 'free');
  D.noteGatewayNeeds({});
  assert.equal(whoElsewhere(), 'gw', 'an account turned on: the mark is gone there too');
});

test('LBL-53: the router passes a model request to the provider that works, not to the one without an account', async () => {
  setMode('order');
  D.noteGatewayNeeds({ gw: 'account' });
  gwEnd.seen.length = 0; freeEnd.seen.length = 0;
  const r = await fetch(`http://127.0.0.1:${rPort}/${'k'.repeat(48)}/v1/messages`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'anthropic-version': '2023-06-01' },
    body: JSON.stringify({ model: 'claude-sonnet-5-5', max_tokens: 5, messages: [{ role: 'user', content: 'hi' }] }),
  });
  assert.equal(r.status, 200);
  await r.arrayBuffer();
  assert.deepEqual([gwEnd.seen.length, freeEnd.seen.length], [0, 1]);
  D.noteGatewayNeeds({});
});
