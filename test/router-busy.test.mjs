// A busy gateway's 429 through the router (src/router.mjs): the request may go to another provider, but no provider is
// marked at its limit, so the Providers page says nothing and Auto mode moves no session. A real usage limit beside
// it is still marked. A stand-in gateway, made-up names only.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hoprig-router-busy-'));
process.env.HOPRIG_CONFIG_DIR = path.join(tmp, 'config');
process.env.HOPRIG_STATE_DIR = path.join(tmp, 'state');
process.env.CLAUDE_CONFIG_DIR = path.join(tmp, 'claude');
delete process.env.HOPRIG_PROFILES_DIR;

// The gateway's own words (TRouteAI, a combo whose slots are all in use), both forms.
const BUSY = "The gateway is busy: all 9 slots of combo 'claude-opus-5-5' are in use and 51 requests are waiting; waited 45 s; try again in 74 seconds";
const BUSY_PAUSED = "The gateway is busy: 4 of the 6 slots of combo 'claude-opus-5-5' it can use are in use and 2 are paused after a rate limit for 1 s more and 31 requests are waiting";

let answer = () => ({ status: 200, headers: {}, body: { id: 'msg_ok' } });
const gateway = http.createServer((req, res) => {
  req.resume();
  req.on('end', () => {
    const a = answer();
    res.writeHead(a.status, { 'content-type': 'application/json', ...a.headers });
    res.end(JSON.stringify(a.body));
  });
});
const gPort = await new Promise((r) => gateway.listen(0, '127.0.0.1', () => r(gateway.address().port)));

const P = await import('../src/profiles.mjs');
const A = await import('../src/autoswitch.mjs');
const R = await import('../src/router.mjs');

P.writeProfile('gw', { env: { ANTHROPIC_BASE_URL: `http://127.0.0.1:${gPort}`, ANTHROPIC_AUTH_TOKEN: 'gateway-token' } });
A.setAutoSwitch({ enabled: true, order: ['gw'] });

const router = R.createRouter({ key: 'k'.repeat(48), version: 'test' });
const rPort = await new Promise((r) => router.listen(0, '127.0.0.1', () => r(router.address().port)));
test.after(() => {
  router.close(); gateway.close();
  router.closeAllConnections(); gateway.closeAllConnections();
  fs.rmSync(tmp, { recursive: true, force: true });
});

const ask = () => fetch(`http://127.0.0.1:${rPort}/${'k'.repeat(48)}/as/gw/v1/messages`, {
  method: 'POST',
  headers: { 'content-type': 'application/json', authorization: 'Bearer gateway-token', 'x-claude-code-session-id': '22222222-2222-4222-8222-222222222222' },
  body: JSON.stringify({ model: 'claude-opus-5-5', max_tokens: 5, messages: [{ role: 'user', content: 'hi' }] }),
});

test('a busy gateway\'s 429 reaches Claude Code as it is and marks no provider at its limit; a real limit does', async () => {
  for (const message of [BUSY, BUSY_PAUSED]) {
    A.clearLimited('gw');
    answer = () => ({ status: 429, headers: { 'retry-after': '74' }, body: { error: { message, type: 'rate_limit_error', code: 'gateway_busy' } } });
    const r = await ask();
    assert.equal(r.status, 429);
    assert.match((await r.json()).error.message, /^The gateway is busy/);
    assert.equal(A.limitedProfiles().gw, undefined, `busy is no limit: ${message}`);
  }
  // A usage limit beside it: the same status and wait, the provider's own words. Marked, as before.
  A.clearLimited('gw');
  answer = () => ({ status: 429, headers: { 'retry-after': '74' }, body: { type: 'error', error: { type: 'rate_limit_error', message: 'All accounts of this gateway have reached their usage limit' } } });
  const r = await ask();
  assert.equal(r.status, 429);
  await r.arrayBuffer();
  assert.equal(A.limitedProfiles().gw?.reason, 'rate_limit', 'a real limit is marked');
});
