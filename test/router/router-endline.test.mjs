// The router writes its log line when the answer ENDS (src/router.mjs handle): provider= is the time to the answer's
// headers, total= the time to its last byte, bytes= the body passed on, "cut" when Claude Code closed before the body
// ended and "broke" when the provider's connection did (Claude Code's answer is then cut too, never left open);
// exactly one line per request on every path. Before, the line came with the headers, so a gateway's
// keep-alive (headers and `event: ping` at 60 s, the answer after) made a long answer look like 60.0 s. The speed record
// takes the first chunk that is more than such a ping. Stand-in endpoints, made-up keys.
import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import { sandbox } from '../server/helpers.mjs';

const box = sandbox('router-endline');

// A stand-in gateway: headers at once, then each part after its wait; `hold` keeps the answer open after the parts,
// `breakAfter` breaks its connection that many ms after them.
let script = () => ({ status: 200, parts: [] });
const open = new Set();
const gw = http.createServer((req, res) => {
  req.resume();
  req.on('end', () => {
    const a = script();
    res.writeHead(a.status, { 'content-type': a.type || 'text/event-stream' });
    res.flushHeaders(); // the headers go now, not with the first part
    open.add(res);
    const parts = [...a.parts];
    const next = () => {
      if (res.destroyed) return;
      if (!parts.length) {
        if (Number.isFinite(a.breakAfter)) return setTimeout(() => req.socket.destroy(), a.breakAfter);
        return a.hold ? undefined : res.end();
      }
      const [wait, text] = parts.shift();
      setTimeout(() => {
        if (res.destroyed) return;
        res.write(text);
        next();
      }, wait);
    };
    next();
  });
});
const gPort = await new Promise((r) => gw.listen(0, '127.0.0.1', () => r(gw.address().port)));
// A port nobody answers on: listened on once, then closed.
const closed = http.createServer();
const downPort = await new Promise((r) => closed.listen(0, '127.0.0.1', () => r(closed.address().port)));
await new Promise((r) => closed.close(r));

const P = await import('../../src/profiles.mjs');
const A = await import('../../src/autoswitch.mjs');
const R = await import('../../src/router.mjs');
const S = await import('../../src/routerstate.mjs');
P.writeProfile('gw', { label: 'Gateway', env: { ANTHROPIC_BASE_URL: `http://127.0.0.1:${gPort}`, ANTHROPIC_AUTH_TOKEN: 'made-up-gw-0123456789' } });
P.writeProfile('down', { label: 'Down', env: { ANTHROPIC_BASE_URL: `http://127.0.0.1:${downPort}`, ANTHROPIC_AUTH_TOKEN: 'made-up-down-0123456789' } });
A.setAutoSwitch({ enabled: true, order: ['gw'] });

const key = 'k'.repeat(48);
const lines = [];
const router = R.createRouter({ key, version: 'test', log: (l) => lines.push(l) });
const rPort = await new Promise((r) => router.listen(0, '127.0.0.1', () => r(router.address().port)));
test.after(() => {
  for (const r of open) r.destroy();
  router.close(); gw.close(); router.closeAllConnections(); gw.closeAllConnections();
  box.cleanup();
});

const SID = '22222222-2222-4222-8222-222222222222';
const ask = (signal) => fetch(`http://127.0.0.1:${rPort}/${key}/v1/messages`, {
  method: 'POST',
  headers: { 'content-type': 'application/json', 'anthropic-version': '2023-06-01', 'x-claude-code-session-id': SID },
  body: JSON.stringify({ model: 'claude-sonnet-5-5', max_tokens: 5, stream: true, messages: [{ role: 'user', content: 'hi' }] }),
  signal,
});
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** The one line of the request just made: waits for it, then a little more, so a second one would be seen. */
async function oneLine() {
  for (let i = 0; i < 250 && !lines.length; i++) await sleep(20);
  await sleep(150);
  assert.equal(lines.length, 1, `one line per request: ${JSON.stringify(lines)}`);
  return lines.splice(0)[0];
}
const num = (line, name) => Number(new RegExp(` ${name}=(\\d+)`).exec(line)?.[1]);

const START = 'event: message_start\ndata: {"type":"message_start"}\n\n';
const STOP = 'event: message_stop\ndata: {"type":"message_stop"}\n\n';
const PING = 'event: ping\ndata: {"type": "ping"}\n\n';

test('headers at once, the body 300 ms later: provider= is the time to the headers, total= the time to the last byte', async () => {
  script = () => ({ status: 200, parts: [[300, START + STOP]] });
  const r = await ask();
  assert.equal(r.status, 200);
  assert.equal(await r.text(), START + STOP);
  const line = await oneLine();
  assert.match(line, /^\S+ router=\d+ms provider=\d+ms total=\d+ms bytes=\d+ 22222222 gw:200$/, line);
  assert.ok(num(line, 'provider') < 250, `provider= is the headers' time: ${line}`);
  assert.ok(num(line, 'total') >= 280 && num(line, 'total') < 10_000, `total= is the whole answer: ${line}`);
  assert.equal(num(line, 'bytes'), Buffer.byteLength(START + STOP));
});

test('a gateway\'s ping first, the answer 300 ms later: the line has the whole time, the speed record the answer\'s start', async () => {
  script = () => ({ status: 200, parts: [[0, PING], [300, START], [0, STOP]] });
  const r = await ask();
  assert.equal(await r.text(), PING + START + STOP);
  const line = await oneLine();
  assert.ok(num(line, 'provider') < 250, line);
  assert.ok(num(line, 'total') >= 280, line);
  assert.equal(num(line, 'bytes'), Buffer.byteLength(PING + START + STOP));
  await sleep(2300); // written with the router's flush, every two seconds
  const answers = S.routerSpeed().gw.answers;
  assert.equal(answers.length, 2);
  for (const a of answers) assert.ok(a.ms >= 280, `the first chunk that is more than a ping, after ${a.ms} ms`);
});

test('Claude Code closes in the middle of the body: one line, marked cut, with the bytes passed on so far', async () => {
  script = () => ({ status: 200, parts: [[0, START]], hold: true });
  const stop = new AbortController();
  const r = await ask(stop.signal);
  const reader = r.body.getReader();
  assert.match(new TextDecoder().decode((await reader.read()).value), /message_start/);
  await sleep(100);
  stop.abort();
  await reader.read().catch(() => {});
  const line = await oneLine();
  assert.match(line, /^\S+ router=\d+ms provider=\d+ms total=\d+ms bytes=\d+ cut 22222222 gw:200$/, line);
  assert.equal(num(line, 'bytes'), Buffer.byteLength(START));
  assert.ok(num(line, 'total') >= 90, line);
});

test('the provider breaks off in the middle of the body: Claude Code sees the cut at once, one line marked broke', async () => {
  script = () => ({ status: 200, parts: [[0, START]], breakAfter: 100 });
  const t0 = Date.now();
  const r = await ask();
  const reader = r.body.getReader();
  const read = (async () => {
    try {
      for (;;) if ((await reader.read()).done) return 'a clean end';
    } catch {
      return 'cut';
    }
  })();
  const how = await Promise.race([read, sleep(5000).then(() => 'still open')]);
  assert.equal(how, 'cut', 'not left open, and not ended as a whole answer');
  assert.ok(Date.now() - t0 < 3000, `seen within ${Date.now() - t0} ms`);
  const line = await oneLine();
  assert.match(line, /^\S+ router=\d+ms provider=\d+ms total=\d+ms bytes=\d+ broke 22222222 gw:200$/, line);
  assert.equal(num(line, 'bytes'), Buffer.byteLength(START));
});

test('the provider breaks off in a refusal the router reads: a 502 that says so, one line marked broke', async () => {
  script = () => ({ status: 429, type: 'application/json', parts: [[0, '{"type":"error","err']], breakAfter: 100 });
  const r = await ask();
  assert.equal(r.status, 502);
  assert.match((await r.json()).error.message, /^hoprig router: the provider's connection broke before its answer ended$/);
  const line = await oneLine();
  assert.match(line, / broke 22222222 -$/, line);
});

test('a 400, a provider that cannot be reached and a 429 each log exactly one line', async () => {
  const refusal = JSON.stringify({ type: 'error', error: { type: 'invalid_request_error', message: 'this request is refused here' } });
  script = () => ({ status: 400, type: 'application/json', parts: [[0, refusal]] });
  let r = await ask();
  assert.equal(r.status, 400);
  await r.text();
  let line = await oneLine();
  assert.match(line, / bytes=\d+ 22222222 gw:400$/, line);
  assert.equal(num(line, 'bytes'), Buffer.byteLength(refusal));

  A.setAutoSwitch({ order: ['down'] });
  r = await ask();
  assert.equal(r.status, 502);
  const words = await r.text();
  line = await oneLine();
  assert.match(line, / 22222222 down:ECONNREFUSED \(no account could answer\)$/, line);
  assert.equal(num(line, 'bytes'), Buffer.byteLength(words));
  A.setAutoSwitch({ order: ['gw'] });

  // Last: a short 429 pauses the provider for 30 s in this router.
  const busy = JSON.stringify({ type: 'error', error: { type: 'rate_limit_error', message: 'too many' } });
  script = () => ({ status: 429, type: 'application/json', parts: [[0, busy]] });
  r = await ask();
  assert.equal(r.status, 429);
  assert.equal(await r.text(), busy);
  line = await oneLine();
  assert.match(line, / bytes=\d+ 22222222 gw:429 \(no account could answer\)$/, line);
  assert.equal(num(line, 'bytes'), Buffer.byteLength(busy));
});
