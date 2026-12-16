// The router chooses per request by the model the request names: a subscription at the limit of ONE model (Fable)
// still serves requests for another model (Opus, Haiku); a request for Fable goes on to the next provider of the
// order, as at any limit. Stand-in endpoints only; no real account is used.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hoprig-router-mlimit-'));
process.env.HOPRIG_CONFIG_DIR = path.join(tmp, 'config');
process.env.HOPRIG_STATE_DIR = path.join(tmp, 'state');
process.env.CLAUDE_CONFIG_DIR = path.join(tmp, 'claude');
delete process.env.HOPRIG_PROFILES_DIR;

function endpoint() {
  const seen = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      seen.push({ url: req.url, body });
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ id: 'msg', model: JSON.parse(body || '{}').model || '' }));
    });
  });
  return { server, seen, listen: () => new Promise((r) => server.listen(0, '127.0.0.1', () => r(server.address().port))) };
}
const anthropic = endpoint();
const gateway = endpoint();
const aPort = await anthropic.listen();
const gPort = await gateway.listen();
process.env.HOPRIG_ANTHROPIC_URL = `http://127.0.0.1:${aPort}`;

const P = await import('../src/profiles.mjs');
const A = await import('../src/autoswitch.mjs');
const R = await import('../src/router.mjs');

P.writeProfile('sub', { label: 'Stored login' });
P.writeProfile('api', { env: { ANTHROPIC_BASE_URL: `http://127.0.0.1:${gPort}/gw/`, ANTHROPIC_AUTH_TOKEN: 'gateway-token' } });
A.setAutoSwitch({ enabled: true, order: ['sub', 'api'] });

const router = R.createRouter({ key: 'k'.repeat(48), log: () => {}, version: 'test' });
const rPort = await new Promise((r) => router.listen(0, '127.0.0.1', () => r(router.address().port)));
const base = `http://127.0.0.1:${rPort}/${'k'.repeat(48)}`;
test.after(() => {
  router.close(); anthropic.server.close(); gateway.server.close();
  router.closeAllConnections(); anthropic.server.closeAllConnections(); gateway.server.closeAllConnections();
  fs.rmSync(tmp, { recursive: true, force: true });
});

const ask = (model, sid) => fetch(`${base}/v1/messages?beta=true`, {
  method: 'POST',
  headers: { 'content-type': 'application/json', authorization: 'Bearer sk-ant-oat01-login', 'anthropic-version': '2023-06-01', 'x-claude-code-session-id': sid },
  body: JSON.stringify({ model, max_tokens: 5, messages: [{ role: 'user', content: 'hi' }] }),
});
const FABLE = "You've hit your Fable limit · resets Dec 18, 4:30am (Asia/Kolkata). Switch to another model to continue.";

test('at the Fable limit only: Opus and Haiku requests stay on the subscription, a Fable request goes on to the next', async () => {
  A.markLimited('sub', { until: Date.now() + 40 * 3600_000, reason: 'chat', text: FABLE });
  for (const [model, sid, to] of [
    ['claude-opus-4-8', '22222222-2222-4222-8222-222222222222', 'anthropic'],
    ['claude-haiku-5-5', '33333333-3333-4333-8333-333333333333', 'anthropic'],
    ['claude-fable-5-2', '44444444-4444-4444-8444-444444444444', 'gateway'],
  ]) {
    anthropic.seen.length = 0;
    gateway.seen.length = 0;
    const r = await ask(model, sid);
    assert.equal(r.status, 200, model);
    assert.deepEqual([anthropic.seen.length, gateway.seen.length], to === 'anthropic' ? [1, 0] : [0, 1], `${model} goes to the ${to}`);
  }
  // A limit of the whole plan: every model goes on, as before.
  A.markLimited('sub', { until: Date.now() + 3600_000, reason: 'chat', text: "You've hit your weekly limit · resets 5pm" });
  anthropic.seen.length = 0;
  gateway.seen.length = 0;
  assert.equal((await ask('claude-opus-4-8', '55555555-5555-4555-8555-555555555555')).status, 200);
  assert.deepEqual([anthropic.seen.length, gateway.seen.length], [0, 1]);
});
