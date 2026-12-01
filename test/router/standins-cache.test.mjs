// The stand-ins' limit windows, speeds, limit headers and cache counters, proven by hand counts.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { clock, rig, standIn, text, tokensOf, SID } from './standins.mjs';

const MIN = 60 * 1000;
const marked = (n, ttl) => ({ type: 'text', text: text(n), cache_control: ttl ? { type: 'ephemeral', ttl } : { type: 'ephemeral' } });
/** tools 100, system 50, then the messages given as [role, tokens]; the last message carries the mark. */
function req(msgs, { model = 'claude-opus-5-5', ttl } = {}) {
  return {
    model, max_tokens: 8,
    tools: [{ name: 'read', description: text(100), input_schema: { type: 'object' } }],
    system: [{ type: 'text', text: text(50) }],
    messages: msgs.map(([role, n], i) => ({ role, content: [i === msgs.length - 1 ? marked(n, ttl) : { type: 'text', text: text(n) }] })),
  };
}

test('tokens are counted by one rule: ceil(length / 4), only strings, keys like type and cache_control count nothing', () => {
  assert.equal(tokensOf(text(7)), 7);
  assert.equal(tokensOf('abcde'), 2);
  assert.equal(tokensOf({ role: 'user', content: [marked(5), { type: 'tool_use', id: 'a', name: 'b', input: { q: 'abcd' } }] }), 6);
});

test('a prefix seen within the life of its marks is read, the rest is written: a hand count over four requests', () => {
  const clk = clock();
  const s = standIn('anthropic', { clock: clk });
  const r1 = s.serve(req([['user', 10]]));
  assert.deepEqual([r1.meta.read, r1.meta.written, r1.meta.uncached], [0, 160, 0], 'cold: 100 + 50 + 10 written');
  assert.deepEqual(r1.body.usage, { input_tokens: 0, cache_creation_input_tokens: 160, cache_read_input_tokens: 0, output_tokens: 20 });
  clk.advance(MIN);
  const r2 = s.serve(req([['user', 10], ['assistant', 20], ['user', 5]]));
  assert.deepEqual([r2.meta.read, r2.meta.written], [160, 25], 'warm: tools, system and the first message are read');
  clk.advance(4 * MIN + 59 * 1000);
  const r3 = s.serve(req([['user', 10], ['assistant', 20], ['user', 5], ['assistant', 30], ['user', 5]]));
  assert.deepEqual([r3.meta.read, r3.meta.written], [185, 35], '4 min 59 s after the last read: every read starts the clock again');
  clk.advance(5 * MIN + 1000);
  const r4 = s.serve(req([['user', 10], ['assistant', 20], ['user', 5], ['assistant', 30], ['user', 5], ['assistant', 3], ['user', 2]]));
  assert.deepEqual([r4.meta.read, r4.meta.written], [0, 225], 'past the life: all of it is written again');
  assert.deepEqual({ ...s.totals }, { requests: 4, served: 4, limited: 0, read: 345, written: 445, uncached: 0, newTokens: 445, output: 80, units: 445 * 1.25 + 345 * 0.1 + 80 * 5 });
});

test('a one hour mark keeps the cache for an hour, and the same request on another model or another account starts cold', () => {
  const clk = clock();
  const a = standIn('anthropic', { clock: clk });
  const b = standIn('anthropic', { clock: clk });
  a.serve(req([['user', 10]], { ttl: '1h' }));
  clk.advance(59 * MIN);
  assert.equal(a.serve(req([['user', 10]], { ttl: '1h' })).meta.read, 160);
  assert.equal(a.serve(req([['user', 10]], { ttl: '1h', model: 'claude-sonnet-5-5' })).meta.read, 0, 'the cache is per model');
  assert.equal(b.serve(req([['user', 10]], { ttl: '1h' })).meta.read, 0, 'and per account');
  clk.advance(61 * MIN);
  assert.equal(a.serve(req([['user', 10]], { ttl: '1h' })).meta.read, 0, 'past the hour');
  a.state.cacheLifeMs = 10 * 1000;
  a.serve(req([['user', 10]]));
  clk.advance(11 * 1000);
  assert.equal(a.serve(req([['user', 10]])).meta.read, 0, 'a test can shorten the life');
});

test('a part after the last mark is not cached: it is counted as plain input every time; no mark at all caches nothing', () => {
  const s = standIn('anthropic', { clock: clock() });
  const j = req([['user', 10], ['assistant', 4]]);
  j.messages[0] = { role: 'user', content: [marked(10)] }; // mark on the first message only, the last has none
  j.messages[1] = { role: 'assistant', content: [{ type: 'text', text: text(4) }] };
  j.system = [{ type: 'text', text: text(50) }];
  const a = s.serve(j).meta;
  assert.deepEqual([a.read, a.written, a.uncached], [0, 160, 4]);
  const b = s.serve(j).meta;
  assert.deepEqual([b.read, b.written, b.uncached], [160, 0, 4]);
  const none = s.serve({ model: 'm', messages: [{ role: 'user', content: text(9) }] }).meta;
  assert.deepEqual([none.read, none.written, none.uncached], [0, 0, 9]);
});

test('the report: anthropic kind reports three numbers, an address that speaks Claude API two, a gateway none; the totals are kept anyway', () => {
  const clk = clock();
  const an = standIn('anthropic', { clock: clk });
  const km = standIn('kimi', { clock: clk });
  const gw = standIn('gateway', { clock: clk });
  for (const s of [an, km, gw]) { s.serve(req([['user', 10]])); s.serve(req([['user', 10], ['assistant', 1]])); }
  assert.deepEqual(an.log.map((e) => e.read), [0, 160]);
  const second = (s) => s.serve(req([['user', 10]])).body.usage;
  assert.deepEqual(second(km), { input_tokens: 0, cache_read_input_tokens: 160, output_tokens: 20 });
  assert.equal(second(gw), undefined);
  assert.equal(gw.totals.read, 320, 'the gateway reports nothing but its counters know');
  assert.equal(an.totals.newTokens + an.totals.read, 160 + 161);
});

test('windows: percent per request, the headers usageFromHeaders reads, a refusal with the reset time, empty again after the reset', async () => {
  const { usageFromHeaders } = await import('../../src/routerstate.mjs');
  const clk = clock();
  const t0 = clk.now();
  const s = standIn('anthropic', { clock: clk, windows: { fiveHour: { capacity: 1000, resetsAt: t0 + 3600 * 1000 }, week: { capacity: 100000, resetsAt: t0 + 3 * 86400 * 1000 } } });
  const a = s.serve(req([['user', 10]])); // 160 written = 200 units + 20 output = 100 units -> 300 of 1000
  assert.equal(a.status, 200);
  const u = usageFromHeaders(a.headers, clk.now());
  assert.deepEqual([u.fiveHour.pct, u.week.pct, u.status], [30, 0, 'allowed']);
  assert.equal(u.fiveHour.resetsAt, t0 + 3600 * 1000);
  s.setRoom('fiveHour', 5);
  assert.equal(s.room('fiveHour'), 5);
  assert.equal(usageFromHeaders(s.serve(req([['user', 10]])).headers, clk.now()).status, 'allowed_warning');
  s.exhaust('fiveHour');
  const no = s.serve(req([['user', 10]]));
  assert.equal(no.status, 429);
  assert.equal(no.headers['anthropic-ratelimit-unified-status'], 'rejected');
  assert.equal(no.headers['retry-after'], '3600');
  assert.equal(no.headers['anthropic-ratelimit-unified-5h-reset'], String((t0 + 3600 * 1000) / 1000));
  assert.equal(s.totals.limited, 1);
  clk.advance(3600 * 1000);
  assert.equal(s.serve(req([['user', 10]])).status, 200, 'after the reset time it answers again');
  assert.equal(s.room('fiveHour') > 60, true);
});

test('windows of the other kinds: an address that speaks Claude API sends x-ratelimit tokens, a gateway only retry-after', () => {
  const clk = clock();
  const km = standIn('kimi', { clock: clk, windows: { fiveHour: { capacity: 600 } } });
  const ok = km.serve(req([['user', 10]]));
  assert.equal(ok.headers['x-ratelimit-limit-tokens'], '600');
  assert.equal(ok.headers['x-ratelimit-remaining-tokens'], '300');
  const gw = standIn('gateway', { clock: clk, windows: { fiveHour: { capacity: 100 } } });
  assert.deepEqual(Object.keys(gw.serve(req([['user', 10]])).headers), []);
  const no = gw.serve(req([['user', 10]]));
  assert.deepEqual([no.status, Object.keys(no.headers)], [429, ['retry-after']]);
});

test('speed: the first byte time and the time per token not read from the cache, for a test to read and for the server to wait', async () => {
  const clk = clock();
  const s = standIn('anthropic', { clock: clk, speedMs: 800, msPerNewToken: 2 });
  assert.equal(s.serve(req([['user', 10]])).meta.ms, 800 + 160 * 2);
  assert.equal(s.serve(req([['user', 10]])).meta.ms, 800, 'all read: only the first byte time');
  s.state.speedMs = 30;
  const t = Date.now();
  const r = await rig({ servers: { anthropic: s }, profiles: { sub: 'login' }, order: ['sub'], label: 'cachecount' });
  try {
    const out = await r.ask(req([['user', 10]]));
    assert.equal(out.status, 200);
    assert.ok(Date.now() - t >= 30, 'the server really waits its first byte time');
    assert.equal(out.json.usage.cache_read_input_tokens, 160, 'over the router, the counters and the report agree');
    assert.equal(s.totals.read, 160 + 160);
    assert.ok(SID);
  } finally { r.close(); }
});
