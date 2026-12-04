// What the router costs a chat whose helpers run on another provider (src/router.mjs, the /via/ path): a request of its
// lead pinned on a named provider (no x-claude-code-agent-id) is passed on without its body being parsed; only a
// helper's request, which carries the agent id, is read for its model name. tools/router-cost-run.mjs measures it.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import test from 'node:test';
import { sandbox } from '../server/helpers.mjs';

const box = sandbox('via-cost');
const { writeProfile } = await import('../../src/profiles.mjs');
const { createRouter } = await import('../../src/router.mjs');

// A stand-in that never parses what it gets: it counts the bytes and names who sent it.
const seen = [];
const standin = http.createServer((req, res) => {
  let n = 0;
  req.on('data', (c) => { n += c.length; });
  req.on('end', () => {
    seen.push({ bytes: n, key: String(req.headers['x-api-key'] || '').slice(0, 8), agent: req.headers['x-claude-code-agent-id'] || '' });
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    res.end('event: message_start\ndata: {"type":"message_start"}\n\nevent: message_stop\ndata: {"type":"message_stop"}\n\n');
  });
});
await new Promise((r) => standin.listen(0, '127.0.0.1', r));
const sUrl = `http://127.0.0.1:${standin.address().port}`;
const keyA = 'standin-' + 'a-key-0123456789';
const keyB = 'standin-' + 'b-key-0123456789';
writeProfile('a', { label: 'Lead', env: { ANTHROPIC_BASE_URL: sUrl, ANTHROPIC_API_KEY: keyA } });
writeProfile('b', { label: 'Helpers', env: { ANTHROPIC_BASE_URL: sUrl, ANTHROPIC_API_KEY: keyB } });
const HELPER = 'kr/claude-sonnet-4.5';
const id = crypto.randomBytes(16).toString('hex');
fs.mkdirSync(path.join(box.state, 'routes'), { recursive: true });
fs.writeFileSync(path.join(box.state, 'routes', `${id}.json`), JSON.stringify({ v: 1, chat: 'c1', lead: 'a', pinned: true, helpers: { provider: 'b', models: { [HELPER]: 'coder' } }, fall: [] }));

const routerKey = 'k'.repeat(48);
const router = createRouter({ key: routerKey, version: 'test' });
await new Promise((r) => router.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${router.address().port}/${routerKey}/via/${id}/as/a`;
test.after(() => {
  router.close();
  router.closeAllConnections?.();
  standin.close();
  standin.closeAllConnections?.();
  box.cleanup();
});

// A long chat's body: about 300 kB of turns.
const bodyOf = (model) => JSON.stringify({ model, stream: true, max_tokens: 10, messages: Array.from({ length: 150 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', content: [{ type: 'text', text: `${'word '.repeat(400)}${i}` }] })) });
/** The parses of a whole body (a string as long as it) while `fn` runs. */
async function parsesOf(size, fn) {
  const real = JSON.parse;
  let n = 0;
  JSON.parse = function (s, ...rest) {
    if (typeof s === 'string' && s.length >= size) n++;
    return real.call(this, s, ...rest);
  };
  try {
    await fn();
  } finally {
    JSON.parse = real;
  }
  return n;
}
const ask = async (body, agent) => {
  const r = await fetch(`${base}/v1/messages`, { method: 'POST', body, headers: { 'content-type': 'application/json', 'x-api-key': keyA, 'anthropic-version': '2023-06-01', 'x-claude-code-session-id': crypto.randomUUID(), ...(agent ? { 'x-claude-code-agent-id': agent } : {}) } });
  await r.text();
  return r.status;
};

test('z2-1: a pinned lead request is passed on whole and its body is never parsed', async () => {
  seen.length = 0;
  const body = bodyOf('claude-sonnet-5-5');
  const n = await parsesOf(body.length, async () => {
    assert.equal(await ask(body), 200);
    assert.equal(await ask(body), 200);
  });
  assert.equal(n, 0, 'parses of the lead body');
  assert.deepEqual(seen, [{ bytes: Buffer.byteLength(body), key: keyA.slice(0, 8), agent: '' }, { bytes: Buffer.byteLength(body), key: keyA.slice(0, 8), agent: '' }]);
});

test('z2-1: a helper request is still read for its model name and goes to the helpers provider', async () => {
  seen.length = 0;
  const body = bodyOf(HELPER);
  const n = await parsesOf(body.length, async () => assert.equal(await ask(body, 'a845659fc57249597'), 200));
  assert.ok(n >= 1, 'the helper body is read');
  assert.deepEqual(seen, [{ bytes: Buffer.byteLength(body), key: keyB.slice(0, 8), agent: 'a845659fc57249597' }]);
});
