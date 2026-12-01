// The rules at work in the router (design E, E6): R1 moves the conversation at a turn start (the first request after a
// reply's end) when the provider in use is near its wall, never inside a loop of tool calls, and never back onto the
// provider it left at its wall; R2 takes it off a provider billed by use at a turn start; R5 waits for an exact reset
// within 3 minutes rather than start cold on a provider billed by use. Stand-in endpoints; labels Plan A, Plan B, Plan K.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hoprig-rules-router-'));
process.env.HOPRIG_CONFIG_DIR = path.join(tmp, 'config');
process.env.HOPRIG_STATE_DIR = path.join(tmp, 'state');
process.env.CLAUDE_CONFIG_DIR = path.join(tmp, 'claude');
delete process.env.HOPRIG_PROFILES_DIR;

function endpoint(headers = () => ({})) {
  const seen = [];
  const server = http.createServer((req, res) => {
    let b = '';
    req.on('data', (c) => (b += c));
    req.on('end', () => {
      seen.push(b);
      res.writeHead(200, { 'content-type': 'application/json', ...headers() });
      res.end(JSON.stringify({ type: 'message', usage: { input_tokens: 5, cache_read_input_tokens: 100, cache_creation_input_tokens: 0 } }));
    });
  });
  return { seen, server, listen: () => new Promise((r) => server.listen(0, '127.0.0.1', () => r(server.address().port))) };
}
let aUsed = 0.5;
const reset = () => String(Math.floor(Date.now() / 1000) + 3 * 3600);
const a = endpoint(() => ({ 'anthropic-ratelimit-unified-5h-utilization': String(aUsed), 'anthropic-ratelimit-unified-5h-reset': reset(), 'anthropic-ratelimit-unified-status': 'allowed' }));
const b = endpoint();
const k = endpoint();
const aPort = await a.listen();
const bPort = await b.listen();
const kPort = await k.listen();

const P = await import('../../src/profiles.mjs');
const A = await import('../../src/autoswitch.mjs');
const C = await import('../../src/config.mjs');
const R = await import('../../src/router.mjs');
const S = await import('../../src/routerstate.mjs');
P.writeProfile('plana', { label: 'Plan A', env: { ANTHROPIC_BASE_URL: `http://127.0.0.1:${aPort}/`, ANTHROPIC_AUTH_TOKEN: 'made-up-a' } });
P.writeProfile('planb', { label: 'Plan B', env: { ANTHROPIC_BASE_URL: `http://127.0.0.1:${bPort}/`, ANTHROPIC_AUTH_TOKEN: 'made-up-b' } });
P.writeProfile('plank', { label: 'Plan K', billing: 'metered', env: { ANTHROPIC_BASE_URL: `http://127.0.0.1:${kPort}/`, ANTHROPIC_AUTH_TOKEN: 'made-up-k' } });

const lines = [];
const key = 'r'.repeat(48);
const router = R.createRouter({ key, version: 'test', log: (l) => lines.push(l) });
const port = await new Promise((r) => router.listen(0, '127.0.0.1', () => r(router.address().port)));
test.after(() => {
  router.close(); router.closeAllConnections();
  for (const e of [a, b, k]) { e.server.close(); e.server.closeAllConnections(); }
  fs.rmSync(tmp, { recursive: true, force: true });
});

const user = (t) => ({ role: 'user', content: [{ type: 'text', text: t }] });
const loop = (t) => [user(t), { role: 'assistant', content: [{ type: 'tool_use', id: 't1', name: 'Read', input: {} }] }, { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: 'ok' }] }];
const ask = async (sid, messages, as = 'plana') => {
  const r = await fetch(`http://127.0.0.1:${port}/${key}/as/${as}/v1/messages`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-claude-code-session-id': sid },
    body: JSON.stringify({ model: 'claude-opus-5-5', messages }),
  });
  await r.text();
  return r.status;
};
const counts = () => [a.seen.length, b.seen.length, k.seen.length];
const reset0 = () => { for (const e of [a, b, k]) e.seen.length = 0; lines.length = 0; };

test('R1: near the wall, the next turn starts on the next provider; the tool loop before it stays; no way back onto the wall', async () => {
  A.setAutoSwitch({ enabled: true, order: ['plana', 'planb'], mode: 'order', payPerUse: false });
  reset0();
  const sid = '44444444-4444-4444-8444-444444444444';
  aUsed = 0.5;
  await ask(sid, [user('one')]);
  aUsed = 0.97; // 3% left after this answer
  await ask(sid, [user('two')]);
  await ask(sid, loop('two'));
  assert.deepEqual(counts(), [3, 0, 0], 'inside the turn nothing moves, at the wall or not');
  await ask(sid, [user('three')]);
  assert.deepEqual(counts(), [3, 1, 0], 'the next turn starts on Plan B');
  assert.ok(lines.some((l) => /wall ahead: Plan A had 3% of its 5-hour limit left/.test(l)), lines.join('\n'));
  await ask(sid, [user('four')]);
  assert.deepEqual(counts(), [3, 2, 0], 'My order would take the first back: not onto its wall');
  assert.ok(S.wallsNow().plana, 'the wall is kept until the window resets');
});

test('R2: Hoprig chooses; on a provider billed by use, the next turn goes back to a plan account with room', async () => {
  C.saveConfig({ autoSwitch: { ...C.loadConfig().autoSwitch, order: ['plank', 'planb'], mode: 'chooses', payPerUse: true } });
  reset0();
  const sid = '55555555-5555-4555-8555-555555555555';
  // Plan B is out at the start, so the conversation starts on the paid one.
  A.markLimited('planb', { until: Date.now() + 400, reason: 'rate_limit' });
  await ask(sid, [user('one')], 'plank');
  assert.deepEqual(counts(), [0, 0, 1]);
  await new Promise((r) => setTimeout(r, 500));
  await ask(sid, loop('one'), 'plank');
  assert.deepEqual(counts(), [0, 0, 2], 'inside the loop it stays on the paid one');
  await ask(sid, [user('two')], 'plank');
  assert.deepEqual(counts(), [0, 1, 2], 'the next turn goes to the plan account');
  assert.ok(lines.some((l) => /billed by use/.test(l)), lines.join('\n'));
});

test('R5: at a limit whose exact reset is under 3 minutes away, the router waits for it instead of starting cold on the paid one', async () => {
  C.saveConfig({ autoSwitch: { ...C.loadConfig().autoSwitch, order: ['planb', 'plank'], mode: 'order', payPerUse: true } });
  reset0();
  const sid = '66666666-6666-4666-8666-666666666666';
  await ask(sid, [user('one')], 'planb');
  A.markLimited('planb', { until: Date.now() + 1200, reason: 'rate_limit' });
  const t0 = Date.now();
  await ask(sid, [user('two')], 'planb');
  assert.deepEqual(counts(), [0, 2, 0], 'Plan B again, after its reset; Plan K never asked');
  assert.ok(Date.now() - t0 >= 1000, 'it waited');
  assert.ok(lines.some((l) => /Waiting 1 minute for Plan B to be free again: cheaper than starting cold on Plan K\./.test(l)), lines.join('\n'));
});
