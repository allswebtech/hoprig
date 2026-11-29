// A conversation stays where it is inside a loop of tool calls: the router asks the conversation's record first. The
// order decides at a turn start (My order), choose() decides a start, a limit and a gone cache (Hoprig chooses).
// Stand-in endpoints only; no real account is used.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hoprig-router-sticky-'));
process.env.HOPRIG_CONFIG_DIR = path.join(tmp, 'config');
process.env.HOPRIG_STATE_DIR = path.join(tmp, 'state');
process.env.CLAUDE_CONFIG_DIR = path.join(tmp, 'claude');
delete process.env.HOPRIG_PROFILES_DIR;

function endpoint() {
  const seen = [];
  let script = () => ({ status: 200, body: { ok: true } });
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      seen.push({ url: req.url, headers: req.headers, body });
      const a = script();
      res.writeHead(a.status, { 'content-type': 'application/json', ...(a.headers || {}) });
      res.end(JSON.stringify(a.body ?? {}));
    });
  });
  return { server, seen, set: (fn) => (script = fn), listen: () => new Promise((r) => server.listen(0, '127.0.0.1', () => r(server.address().port))) };
}
const anthropic = endpoint();
const gateway = endpoint();
process.env.HOPRIG_ANTHROPIC_URL = `http://127.0.0.1:${await anthropic.listen()}`;
const gPort = await gateway.listen();

const P = await import('../src/profiles.mjs');
const A = await import('../src/autoswitch.mjs');
const C = await import('../src/config.mjs');
const R = await import('../src/router.mjs');

P.writeProfile('sub', { label: 'Plan A' });
P.writeProfile('api', { label: 'Plan B', env: { ANTHROPIC_BASE_URL: `http://127.0.0.1:${gPort}/gw/`, ANTHROPIC_AUTH_TOKEN: 'made-up-token' } });
A.setAutoSwitch({ enabled: true, order: ['sub', 'api'] });
const setMode = (mode) => C.saveConfig({ autoSwitch: { ...C.loadConfig().autoSwitch, mode } });

const router = R.createRouter({ key: 'k'.repeat(48), version: 'test' });
const rPort = await new Promise((r) => router.listen(0, '127.0.0.1', () => r(router.address().port)));
const base = `http://127.0.0.1:${rPort}/${'k'.repeat(48)}`;
test.after(() => {
  router.close(); anthropic.server.close(); gateway.server.close();
  router.closeAllConnections(); anthropic.server.closeAllConnections(); gateway.server.closeAllConnections();
  fs.rmSync(tmp, { recursive: true, force: true });
});

const sid = (n) => `${String(n).repeat(8)}-1111-4111-8111-111111111111`;
const text = (t) => ({ role: 'user', content: [{ type: 'text', text: t }] });
const loop = [text('fix it'), { role: 'assistant', content: [{ type: 'tool_use', id: 't1', name: 'Read', input: {} }] }, { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: 'ok' }] }];
const ask = (id, messages, extra = {}) => fetch(`${base}/v1/messages?beta=true`, {
  method: 'POST',
  headers: { 'content-type': 'application/json', authorization: 'Bearer made-up-login', 'anthropic-version': '2023-06-01', 'x-claude-code-session-id': id, ...(extra.headers || {}) },
  body: JSON.stringify({ model: extra.model || 'claude-opus-5-5', max_tokens: 5, messages }),
});
const where = () => [anthropic.seen.length, gateway.seen.length];
const clear = () => { anthropic.seen.length = 0; gateway.seen.length = 0; for (const n of ['sub', 'api']) A.clearLimited(n); };
const limit = () => ({ status: 429, headers: { 'anthropic-ratelimit-unified-status': 'rejected', 'anthropic-ratelimit-unified-reset': String(Math.floor(Date.now() / 1000) + 7200) }, body: { type: 'error', error: { type: 'rate_limit_error', message: 'limit' } } });
const good = () => ({ status: 200, body: { ok: true } });

test('My order: first provider first; at its limit the next; inside a loop it stays there; back to the first at the next turn start', async () => {
  clear(); setMode('order');
  const id = sid(1);
  anthropic.set(good); gateway.set(good);
  await ask(id, [text('hi')]);
  assert.deepEqual(where(), [1, 0], 'the first provider first');
  clear();
  anthropic.set(limit);
  await ask(id, [text('again')]);
  assert.deepEqual(where(), [1, 1], 'at its limit the same request goes on to the next');
  anthropic.seen.length = 0; gateway.seen.length = 0;
  A.clearLimited('sub'); anthropic.set(good);
  await ask(id, loop);
  await ask(id, [...loop, { role: 'assistant', content: [{ type: 'tool_use', id: 't2', name: 'Read', input: {} }] }, { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't2', content: 'ok' }] }]);
  assert.deepEqual(where(), [0, 2], 'the limit is over, but the loop of tool calls stays on the provider it is on');
  await ask(id, [...loop, text('next question')]);
  assert.deepEqual(where(), [1, 2], 'the next turn start goes back to the first');
});

test('My order: a conversation that never sent a tool result behaves as before; both providers at their limit: the next one answers', async () => {
  clear(); setMode('order');
  A.markLimited('sub', { until: Date.now() + 3600_000 });
  anthropic.set(good); gateway.set(good);
  await ask(sid(2), [text('hi')]);
  assert.deepEqual(where(), [0, 1]);
});

test('Hoprig chooses: a warm conversation that moved at a limit does not go back at the next turn start', async () => {
  clear(); setMode('chooses');
  const id = sid(3);
  anthropic.set(good); gateway.set(good);
  await ask(id, [text('hi')]);
  assert.deepEqual(where(), [1, 0], 'a start: the first of the order (no figures to compare)');
  clear();
  anthropic.set(limit);
  await ask(id, loop);
  assert.deepEqual(where(), [1, 1], 'a limit inside a loop: the move is allowed');
  anthropic.seen.length = 0; gateway.seen.length = 0;
  A.clearLimited('sub'); anthropic.set(good);
  await ask(id, [...loop, text('next question')]);
  assert.deepEqual(where(), [0, 1], 'warm: it stays, the cache is kept');
  setMode('order');
});

test('a helper of Claude Code on the same session id does not move the main loop, with or without an agent id', async () => {
  clear(); setMode('order');
  const id = sid(5);
  anthropic.set(limit); gateway.set(good);
  await ask(id, [text('hi')]);
  assert.deepEqual(where(), [1, 1], 'the main thread is on the second provider');
  anthropic.seen.length = 0; gateway.seen.length = 0;
  A.clearLimited('sub'); anthropic.set(good);
  await ask(id, loop);
  await ask(id, [text('a title for this chat')], { model: 'claude-haiku-5', headers: { 'x-claude-code-agent-id': 'helper-1' } });
  await ask(id, [text('a summary')], { model: 'claude-haiku-5' });
  assert.deepEqual(where(), [0, 3], 'both helpers follow the provider the conversation is on');
  await ask(id, [...loop, { role: 'assistant', content: [{ type: 'tool_use', id: 't2', name: 'Read', input: {} }] }, { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't2', content: 'ok' }] }]);
  assert.deepEqual(where(), [0, 4], 'the next tool result of the main loop is still on it');
  await ask(id, [...loop, text('next question')]);
  assert.deepEqual(where(), [1, 4], 'the main thread alone goes back to the first at a turn start');
  setMode('order');
});
