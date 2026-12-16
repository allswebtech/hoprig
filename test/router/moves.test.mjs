// E5, what a move costs: the numbers of the first two answers after a move (message_start: input, cache read, cache
// write), the gateway's own cache header, one line per move in moves.jsonl, and the words of `hoprig auto status`, the
// Providers page and Home's weekly line. A provider that says nothing is "not reported", never a made-up 0.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import zlib from 'node:zlib';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hoprig-moves-'));
process.env.HOPRIG_CONFIG_DIR = path.join(tmp, 'config');
process.env.HOPRIG_STATE_DIR = path.join(tmp, 'state');
process.env.CLAUDE_CONFIG_DIR = path.join(tmp, 'claude');
delete process.env.HOPRIG_PROFILES_DIR;

const M = await import('../../src/router/moves.mjs');

const sse = (usage, extra = '') => [
  'event: message_start\n',
  `data: ${JSON.stringify({ type: 'message_start', message: { id: 'msg_1', type: 'message', role: 'assistant', content: [], usage } })}\n\n`,
  'event: content_block_start\ndata: {"type":"content_block_start","index":0}\n\n',
  extra,
];

test('the tap reads the numbers of message_start, also when the event is cut over two chunks; numbers only', () => {
  let got = null;
  const tap = M.usageTap('text/event-stream; charset=utf-8', (u) => (got = u));
  const all = sse({ input_tokens: 120, cache_read_input_tokens: 9000, cache_creation_input_tokens: 300, output_tokens: 1 }).join('');
  const cut = all.indexOf('cache_read');
  tap.write(Buffer.from(all.slice(0, cut)));
  assert.equal(got, null, 'not before the event is whole');
  tap.write(Buffer.from(all.slice(cut)));
  tap.end();
  assert.deepEqual(got, { input: 120, cacheRead: 9000, cacheWrite: 300 });
});

test('a provider that leaves the cache fields out: they are null (not reported), never 0', () => {
  let got = null;
  const tap = M.usageTap('text/event-stream', (u) => (got = u));
  for (const c of sse({ input_tokens: 5000, output_tokens: 1 })) tap.write(Buffer.from(c));
  tap.end();
  assert.deepEqual(got, { input: 5000, cacheRead: null, cacheWrite: null });
  let none = 'unset';
  const t2 = M.usageTap('text/event-stream', (u) => (none = u));
  t2.write(Buffer.from('event: ping\ndata: {"type":"ping"}\n\n'));
  t2.end();
  assert.equal(none, null, 'no message_start at all: told as nothing');
});

test('an answer that is not streamed: the usage of its body', () => {
  let got = null;
  const tap = M.usageTap('application/json', (u) => (got = u));
  tap.write(Buffer.from(JSON.stringify({ type: 'message', usage: { input_tokens: 7, cache_read_input_tokens: 0, cache_creation_input_tokens: 70 } })));
  tap.end();
  assert.deepEqual(got, { input: 7, cacheRead: 0, cacheWrite: 70 });
});

test('placeholder zeros in message_start are not a figure: null, or the numbers of a later message_delta; a real 0 stays', () => {
  const zero = { input_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, output_tokens: 1 };
  let got = 'unset';
  const tap = M.usageTap('text/event-stream', (u) => (got = u));
  for (const c of sse(zero)) tap.write(Buffer.from(c));
  assert.equal(got, 'unset', 'not taken: a message_delta may still say the real numbers');
  tap.end();
  assert.equal(got, null, 'nothing real seen before the end: not reported');
  let late = null;
  const t2 = M.usageTap('text/event-stream', (u) => (late = u));
  const delta = `event: message_delta\ndata: ${JSON.stringify({ type: 'message_delta', delta: {}, usage: { input_tokens: 4100, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, output_tokens: 9 } })}\n\n`;
  for (const c of sse(zero, delta)) t2.write(Buffer.from(c));
  assert.deepEqual(late, { input: 4100, cacheRead: 0, cacheWrite: 0 }, 'the real numbers of the delta');
  assert.equal(M.usageNumbers(zero), null);
  assert.deepEqual(M.usageNumbers({ input_tokens: 12, cache_read_input_tokens: 0 }), { input: 12, cacheRead: 0, cacheWrite: null }, 'a real 0 beside a real figure stays');
  const fmt = () => '12:40';
  const kept = rec({ fromLeft: 4, window: null, second: null, first: { input: 0, cacheRead: 0, cacheWrite: 0, ms: 4000, medianMs: null, gateway: null } });
  assert.equal(M.moveText(kept, { fmtTime: fmt }), '12:40 Plan A -> Plan B, wall ahead (4% left), cache not reported, first answer 4 s', 'no "0 tokens sent"');
  const real = rec({ fromLeft: 4, window: null, second: null, first: { input: 12, cacheRead: 0, cacheWrite: null, ms: 4000, medianMs: null, gateway: null } });
  assert.equal(M.moveText(real, { fmtTime: fmt }), '12:40 Plan A -> Plan B, wall ahead (4% left), 12 tokens sent, cache not reported, first answer 4 s');
});

// Anthropic answers `content-encoding: br` when Claude Code accepts it: before 0.4.37 every such answer read as
// "not reported" (seen on 15 Dec 2026: all lines of a subscription and of a Claude API key).
const PACK = { gzip: zlib.gzipSync, deflate: zlib.deflateSync, br: zlib.brotliCompressSync, ...(zlib.zstdCompressSync ? { zstd: zlib.zstdCompressSync } : {}) };
// A tap and the promise of its one answer (an unpacker answers on a later turn of the event loop).
const tapped = (contentType, enc) => {
  let calls = 0;
  let first = 0;
  let tap;
  const answer = new Promise((resolve) => {
    tap = M.usageTap(contentType, (u) => { calls++; resolve(u); }, () => first++, enc);
  });
  return { tap, answer, calls: () => calls, first: () => first };
};
test('a packed answer (gzip, deflate, br) is unpacked on the side, also when cut in small chunks; a stream and a JSON body', async () => {
  for (const [enc, pack] of Object.entries(PACK)) {
    const s1 = tapped('text/event-stream', enc);
    const body = pack(Buffer.from(sse({ input_tokens: 12, cache_read_input_tokens: 34_000, cache_creation_input_tokens: 56 }).join('')));
    for (let i = 0; i < body.length; i += 7) s1.tap.write(body.subarray(i, i + 7));
    s1.tap.end();
    assert.deepEqual(await s1.answer, { input: 12, cacheRead: 34_000, cacheWrite: 56 }, enc);
    assert.equal(s1.first(), 1, 'the first byte is timed once');
    const s2 = tapped('application/json', ` ${enc.toUpperCase()} `);
    s2.tap.write(pack(Buffer.from(JSON.stringify({ type: 'message', usage: { input_tokens: 9, cache_read_input_tokens: 0, cache_creation_input_tokens: 90 } }))));
    s2.tap.end();
    assert.deepEqual(await s2.answer, { input: 9, cacheRead: 0, cacheWrite: 90 }, `${enc} JSON`);
  }
});

test('a packed answer the tap cannot read: not reported, once; a broken one too; a huge one stops at the cap', async () => {
  const odd = tapped('text/event-stream', 'compress');
  odd.tap.write(Buffer.from('xx'));
  odd.tap.write(Buffer.from('yy'));
  odd.tap.end();
  assert.equal(await odd.answer, null);
  assert.equal(odd.calls(), 1, 'done once');
  assert.equal(odd.first(), 1, 'the first byte is still timed once');
  for (const name of ['constructor', '__proto__', 'toString', 'gzip, br']) { // names of every object, and two encodings at once
    const t = tapped('text/event-stream', name);
    t.tap.write(Buffer.from('x'));
    t.tap.end();
    assert.equal(await t.answer, null, name);
  }
  const broken = tapped('text/event-stream', 'gzip');
  broken.tap.write(Buffer.from('not gzip at all'));
  broken.tap.end();
  assert.equal(await broken.answer, null, 'a body that does not unpack: not reported');
  const huge = tapped('text/event-stream', 'gzip');
  huge.tap.write(zlib.gzipSync(Buffer.alloc(8 << 20, 0x20))); // 8 MB of spaces in a few KB, no message_start
  huge.tap.end();
  assert.equal(await huge.answer, null);
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(huge.calls(), 1);
});

test('the gateway header is kept as a short plain word, nothing else of it', () => {
  assert.equal(M.gatewayCache({ 'x-trouteai-prompt-cache': 'HIT' }), 'hit');
  assert.equal(M.gatewayCache({ 'x-trouteai-cache-hit': 'true' }), 'true');
  assert.equal(M.gatewayCache({ 'x-trouteai-prompt-cache': 'a"<script>' + 'x'.repeat(80) }), null);
  assert.equal(M.gatewayCache({}), null);
});

const AT = Date.UTC(2026, 10, 30, 12, 40);
const rec = (o = {}) => ({
  v: 1, at: new Date(AT).toISOString(), conv: 'abcd1234', from: 'Plan A', to: 'Plan B', rule: 'W', size: 182_000, fromLeft: 4,
  first: { input: 2000, cacheRead: 0, cacheWrite: 180_000, ms: 9000, medianMs: 2000, gateway: null },
  second: { input: 2000, cacheRead: 180_000, cacheWrite: 5500 },
  window: { name: 'fiveHour', before: 60, after: 57 },
  ...o,
});

test('the status line of one move says rule, tokens without cache, first answer, cache share and the limit it cost', () => {
  const fmt = (ms) => `${String(new Date(ms).getUTCHours()).padStart(2, '0')}:${String(new Date(ms).getUTCMinutes()).padStart(2, '0')}`;
  assert.equal(M.moveText(rec(), { fmtTime: fmt }),
    '12:40 Plan A -> Plan B, wall ahead (4% left), 182k tokens without cache, first answer 9 s, then 96% from cache, cost 3% of Plan B\'s 5-hour limit');
  assert.equal(M.moveText(rec({ rule: 'L', fromLeft: null, window: null, second: null }), { fmtTime: fmt }),
    '12:40 Plan A -> Plan B, limit, 182k tokens without cache, first answer 9 s');
});

test('a provider that reports no cache numbers, or only zeros: "cache not reported", never "0% from cache"', () => {
  const fmt = () => '12:40';
  const silent = rec({ rule: 'L', fromLeft: null, window: null, first: { input: 182_000, cacheRead: null, cacheWrite: null, ms: 3000, medianMs: null, gateway: null }, second: { input: 500, cacheRead: null, cacheWrite: null } });
  assert.equal(M.moveText(silent, { fmtTime: fmt }), '12:40 Plan A -> Plan B, limit, 182k tokens sent, cache not reported, first answer 3 s');
  const zeros = rec({ rule: 'L', fromLeft: null, window: null, first: { input: 182_000, cacheRead: 0, cacheWrite: 0, ms: 3000, medianMs: null, gateway: null }, second: { input: 400, cacheRead: 0, cacheWrite: 0 } });
  assert.match(M.moveText(zeros, { fmtTime: fmt }), /cache not reported/);
  assert.doesNotMatch(M.moveText(zeros, { fmtTime: fmt }), /0% from cache/);
  const none = rec({ rule: 'L', fromLeft: null, window: null, size: null, first: null, second: null });
  assert.equal(M.moveText(none, { fmtTime: fmt }), '12:40 Plan A -> Plan B, limit, no answer measured yet');
  const gw = rec({ rule: 'L', fromLeft: null, window: null, first: { input: 182_000, cacheRead: null, cacheWrite: null, ms: 3000, medianMs: null, gateway: 'miss' }, second: null });
  assert.match(M.moveText(gw, { fmtTime: fmt }), /gateway cache: miss/);
});

test('the week: how many moves and how many tokens they sent without cache, and the moves by reason', () => {
  const now = AT + 3600_000;
  const list = [rec(), rec({ rule: 'L' }), rec({ at: new Date(AT - 9 * 86_400_000).toISOString() })];
  const w = M.weekMoves(list, now);
  assert.equal(w.text, '2 moves, 364k tokens without cache');
  assert.deepEqual(w.byRule, [{ rule: 'W', label: 'wall ahead', n: 1 }, { rule: 'L', label: 'limit', n: 1 }]);
  assert.equal(M.weekMoves([], now), null);
  const silent = [rec({ first: { input: 9, cacheRead: null, cacheWrite: null, ms: 1, medianMs: null, gateway: null }, second: null })];
  assert.equal(M.weekMoves(silent, now).text, '1 move, cache not reported');
});

test('moves.jsonl: one line per move appended in the state folder, read back newest last; a broken line is passed over', () => {
  M.keepMove(rec());
  fs.appendFileSync(path.join(process.env.HOPRIG_STATE_DIR, 'moves.jsonl'), 'not json\n');
  M.keepMove(rec({ rule: 'L' }));
  const all = M.readMoves();
  assert.equal(all.length, 2);
  assert.equal(all[1].rule, 'L');
  const lines = M.recentMoveLines({ now: AT + 60_000, fmtTime: () => '12:40' });
  assert.equal(lines.length, 2);
  assert.match(lines[0], /^12:40 Plan A -> Plan B, limit/, 'newest first');
  assert.match(M.recentMoveLines({ now: AT + 60_000, fmtTime: () => '12:40', arrow: ' to ' })[0], /Plan A to Plan B/);
  assert.equal(M.recentMoveLines({ now: AT + 2 * 86_400_000 }).length, 0, 'only the last day');
});

// ---- the router: the record of a real move, through stand-in endpoints ----

function streamer(name, usage, headers = {}) {
  const seen = [];
  const server = http.createServer((req, res) => {
    let b = '';
    req.on('data', (c) => (b += c));
    req.on('end', () => {
      seen.push(b);
      const u = typeof usage === 'function' ? usage(seen.length) : usage;
      res.writeHead(200, { 'content-type': 'text/event-stream', ...headers });
      const parts = sse(u, 'event: message_stop\ndata: {"type":"message_stop"}\n\n');
      if (headers['content-encoding'] === 'br') { // packed as Anthropic packs it, sent in two pieces
        const all = zlib.brotliCompressSync(Buffer.from(parts.join('')));
        res.write(all.subarray(0, 5));
        res.end(all.subarray(5));
        return;
      }
      for (const c of parts) res.write(c);
      res.end();
    });
  });
  return { name, seen, server, listen: () => new Promise((r) => server.listen(0, '127.0.0.1', () => r(server.address().port))) };
}

test('the router records a move: from, to, rule, the size before it, the first two answers on the new provider, the gateway header', async () => {
  const a = streamer('a', { input_tokens: 10, cache_read_input_tokens: 50_000, cache_creation_input_tokens: 100 });
  const b = streamer('b', (n) => (n === 1 ? { input_tokens: 400, cache_read_input_tokens: 0, cache_creation_input_tokens: 50_000 } : { input_tokens: 300, cache_read_input_tokens: 50_000, cache_creation_input_tokens: 200 }), { 'x-trouteai-prompt-cache': 'miss', 'content-encoding': 'br' });
  const aPort = await a.listen();
  const bPort = await b.listen();
  const P = await import('../../src/profiles.mjs');
  const A = await import('../../src/autoswitch.mjs');
  const R = await import('../../src/router.mjs');
  P.writeProfile('plana', { label: 'Plan A', env: { ANTHROPIC_BASE_URL: `http://127.0.0.1:${aPort}/`, ANTHROPIC_AUTH_TOKEN: 'made-up-a' } });
  P.writeProfile('planb', { label: 'Plan B', env: { ANTHROPIC_BASE_URL: `http://127.0.0.1:${bPort}/`, ANTHROPIC_AUTH_TOKEN: 'made-up-b' } });
  A.setAutoSwitch({ enabled: true, order: ['plana', 'planb'], mode: 'order' });
  fs.rmSync(path.join(process.env.HOPRIG_STATE_DIR, 'moves.jsonl'), { force: true });
  const lines = [];
  const key = 'm'.repeat(48);
  const router = R.createRouter({ key, version: 'test', log: (l) => lines.push(l) });
  const port = await new Promise((r) => router.listen(0, '127.0.0.1', () => r(router.address().port)));
  const sid = '33333333-3333-4333-8333-333333333333';
  const ask = async (tail) => {
    const r = await fetch(`http://127.0.0.1:${port}/${key}/as/plana/v1/messages`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-claude-code-session-id': sid },
      body: JSON.stringify({ model: 'claude-opus-5-5', stream: true, messages: [{ role: 'user', content: [{ type: 'text', text: tail }] }] }),
    });
    const text = await r.text(); // unpacked by fetch: the router passes the packed answer on as it came
    assert.match(text, /message_stop/);
    return r.status;
  };
  try {
    assert.equal(await ask('one'), 200);
    A.markLimited('plana', { until: Date.now() + 3600_000, reason: 'rate_limit' });
    assert.equal(await ask('two'), 200);
    assert.equal(await ask('three'), 200);
    await new Promise((r) => setTimeout(r, 50));
    const moves = M.readMoves();
    assert.equal(moves.length, 1, JSON.stringify(moves));
    const m = moves[0];
    assert.equal(m.from, 'Plan A');
    assert.equal(m.to, 'Plan B');
    assert.equal(m.rule, 'L');
    assert.equal(m.conv, sid.slice(0, 8));
    assert.equal(m.size, 50_110, 'the size of the conversation before the move, from its last answer');
    assert.deepEqual({ input: m.first.input, cacheRead: m.first.cacheRead, cacheWrite: m.first.cacheWrite, gateway: m.first.gateway }, { input: 400, cacheRead: 0, cacheWrite: 50_000, gateway: 'miss' });
    assert.ok(Number.isFinite(m.first.ms));
    assert.deepEqual(m.second, { input: 300, cacheRead: 50_000, cacheWrite: 200 });
    assert.ok(lines.some((l) => /cache Plan B: 400 sent, 0 from cache, 50000 written \(gateway: miss\)/.test(l)), lines.join('\n'));
    assert.ok(!JSON.stringify(m).includes('one'), 'no text of the conversation is kept');
  } finally {
    router.close(); router.closeAllConnections(); a.server.close(); b.server.close();
  }
});

test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

test('hoprig auto status: one "Moved:" line per move of the last day', () => {
  const lines = M.moveStatusLines({ now: AT + 60_000, fmtTime: () => '12:40', list: [rec()] });
  assert.deepEqual(lines, ['Moved:     12:40 Plan A -> Plan B, wall ahead (4% left), 182k tokens without cache, first answer 9 s, then 96% from cache, cost 3% of Plan B\'s 5-hour limit']);
  assert.deepEqual(M.moveStatusLines({ now: AT + 60_000, list: [] }), []);
});
