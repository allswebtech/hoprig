// TRouteAI's priority header (x-trouteai-priority): the person's own requests carry `interactive`, runs nobody waits
// on carry `background`, a helper's request carries none, and a provider that is not that gateway never gets it
// (src/addons/gatewaypriority.mjs priorityEnv, src/codetools/ownsettings.mjs withCustomHeader, src/router.mjs). Stand-in
// endpoints that record what they were sent; made-up names only.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hoprig-router-priority-'));
process.env.HOPRIG_CONFIG_DIR = path.join(tmp, 'config');
process.env.HOPRIG_STATE_DIR = path.join(tmp, 'state');
process.env.HOPRIG_PROFILES_DIR = path.join(tmp, 'profiles');
process.env.CLAUDE_CONFIG_DIR = path.join(tmp, 'claude');

function endpoint() {
  const seen = [];
  const server = http.createServer((req, res) => {
    req.resume();
    req.on('end', () => {
      seen.push(req.headers);
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end('{"id":"msg_ok"}');
    });
  });
  return { server, seen, listen: () => new Promise((r) => server.listen(0, '127.0.0.1', () => r(server.address().port))) };
}
const gateway = endpoint();
const other = endpoint();
const gPort = await gateway.listen();
const oPort = await other.listen();
// The gateway Hoprig sets up listens on this test's own port (its port in the settings), never its default.
fs.mkdirSync(process.env.HOPRIG_CONFIG_DIR, { recursive: true });
fs.writeFileSync(path.join(process.env.HOPRIG_CONFIG_DIR, 'config.json'), `${JSON.stringify({ addons: { trouteai: { port: gPort } } })}\n`);

const P = await import('../src/profiles.mjs');
const A = await import('../src/autoswitch.mjs');
const R = await import('../src/router.mjs');
const { priorityEnv, queuedGateway: trouteaiGateway } = await import('../src/addons/gatewaypriority.mjs');
const { withCustomHeader } = await import('../src/codetools/ownsettings.mjs');

P.writeProfile('gw', { env: { ANTHROPIC_BASE_URL: `http://127.0.0.1:${gPort}`, ANTHROPIC_AUTH_TOKEN: 'gateway-token' } });
P.writeProfile('other', { env: { ANTHROPIC_BASE_URL: `http://127.0.0.1:${oPort}`, ANTHROPIC_AUTH_TOKEN: 'other-token' } });

const router = R.createRouter({ key: 'k'.repeat(48), version: 'test' });
const rPort = await new Promise((r) => router.listen(0, '127.0.0.1', () => r(router.address().port)));
test.after(() => {
  router.close(); gateway.server.close(); other.server.close();
  router.closeAllConnections(); gateway.server.closeAllConnections(); other.server.closeAllConnections();
  fs.rmSync(tmp, { recursive: true, force: true });
});

const ask = (as, extra = {}) => fetch(`http://127.0.0.1:${rPort}/${'k'.repeat(48)}/as/${as}/v1/messages`, {
  method: 'POST',
  headers: { 'content-type': 'application/json', authorization: 'Bearer some-token', 'x-claude-code-session-id': '33333333-3333-4333-8333-333333333333', ...extra },
  body: JSON.stringify({ model: 'claude-opus-5-5', max_tokens: 5, messages: [{ role: 'user', content: 'hi' }] }),
}).then((r) => r.arrayBuffer());

test('the header is merged with the person\'s own extra headers, never in their place; his own line for it wins', () => {
  assert.equal(withCustomHeader('', 'x-trouteai-priority', 'interactive'), 'x-trouteai-priority: interactive');
  assert.equal(withCustomHeader('x-team: shop\nx-trace: on', 'x-trouteai-priority', 'background'), 'x-team: shop\nx-trace: on\nx-trouteai-priority: background');
  assert.equal(withCustomHeader('X-TRouteAI-Priority: normal', 'x-trouteai-priority', 'interactive'), 'X-TRouteAI-Priority: normal');
});

test('only a provider that is the TRouteAI gateway gets it in its environment (and Auto mode, which the router filters)', () => {
  assert.equal(trouteaiGateway(P.readProfile('gw')), true);
  assert.equal(trouteaiGateway(P.readProfile('other')), false);
  const base = { ANTHROPIC_CUSTOM_HEADERS: 'x-team: shop' };
  assert.equal(priorityEnv(base, 'gw', 'interactive').ANTHROPIC_CUSTOM_HEADERS, 'x-team: shop\nx-trouteai-priority: interactive');
  assert.equal(priorityEnv(base, 'gw', 'background').ANTHROPIC_CUSTOM_HEADERS, 'x-team: shop\nx-trouteai-priority: background');
  assert.equal(priorityEnv(base, 'other', 'interactive'), base, 'another provider: the environment as it is');
  assert.equal(priorityEnv({}, 'other', 'interactive').ANTHROPIC_CUSTOM_HEADERS, undefined);
  assert.equal(priorityEnv({}, 'auto', 'interactive').ANTHROPIC_CUSTOM_HEADERS, 'x-trouteai-priority: interactive');
  assert.equal(priorityEnv({}, { name: 'h', hub: true, env: { ANTHROPIC_BASE_URL: `http://127.0.0.1:${gPort}` } }, 'interactive').ANTHROPIC_CUSTOM_HEADERS, undefined, 'a hub\'s provider is not this gateway');
});

test('through the router: the lead\'s header reaches the gateway, a helper\'s request carries none, another provider gets none', async () => {
  A.setAutoSwitch({ enabled: true, order: ['gw'] });
  await ask('gw', { 'x-trouteai-priority': 'interactive' });
  await ask('gw', { 'x-trouteai-priority': 'background' });
  await ask('gw', { 'x-trouteai-priority': 'interactive', 'x-claude-code-agent-id': 'agent-1' });
  assert.deepEqual(gateway.seen.map((h) => h['x-trouteai-priority'] ?? null), ['interactive', 'background', null]);
  A.setAutoSwitch({ enabled: true, order: ['other'] });
  await ask('other', { 'x-trouteai-priority': 'interactive' });
  assert.equal(other.seen.length, 1);
  assert.equal(other.seen[0]['x-trouteai-priority'], undefined);
});

test('a chat with no helper route talks to the router under /lead/: the lead keeps the header, a helper of it carries none, nothing moves', async () => {
  gateway.seen.length = 0;
  other.seen.length = 0;
  A.setAutoSwitch({ enabled: true, order: ['other', 'gw'] }); // an order that would take it elsewhere: a lead of /lead/ is never moved
  const lead = (extra) => fetch(`http://127.0.0.1:${rPort}/${'k'.repeat(48)}/lead/gw/v1/messages`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Bearer gateway-token', 'x-claude-code-session-id': '44444444-4444-4444-8444-444444444444', 'x-trouteai-priority': 'interactive', ...extra },
    body: JSON.stringify({ model: 'claude-opus-5-5', max_tokens: 5, messages: [{ role: 'user', content: 'hi' }] }),
  });
  const a = await lead();
  assert.equal(a.status, 200);
  await a.arrayBuffer();
  await (await lead({ 'x-claude-code-agent-id': 'agent-2' })).arrayBuffer();
  assert.deepEqual(gateway.seen.map((h) => h['x-trouteai-priority'] ?? null), ['interactive', null]);
  assert.deepEqual(gateway.seen.map((h) => h.authorization), ['Bearer gateway-token', 'Bearer gateway-token'], 'its own sign-in, passed as it came');
  assert.equal(other.seen.length, 0, 'never moved to another provider');
  const gone = await fetch(`http://127.0.0.1:${rPort}/${'k'.repeat(48)}/lead/nobody/v1/messages`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
  assert.equal(gone.status, 503, 'a provider removed meanwhile: nothing is sent on');
  await gone.arrayBuffer();
});
