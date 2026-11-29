// The scripted session and its replay, proven by a hand count for a short script, then on the two hours.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { orderPolicy, replay, sessionProviders, stickyPolicy, twoHourScript } from './script-session.mjs';

const ORDER = ['plan-a', 'plan-b', 'gateway-g'];
const short = (steps, events = [], ttl = '5m') => ({ prefix: { tools: 100, system: 50 }, ttl, steps, events });
/** A policy that answers from a list, one name per request (a refused request takes the next name). */
const listed = (names) => { let i = 0; return { name: 'listed', pick: () => names[i++] ?? null }; };

test('hand count, one provider: cold 160, warm 25 new, past a short life cold again; seconds from speed and cold tokens', () => {
  const script = short([
    { at: 0, turnStart: true, add: [['user', 10]] },
    { at: 60, turnStart: false, add: [['assistant', 20], ['user', 5]] },
    { at: 400, turnStart: true, add: [['assistant', 30], ['user', 5]] },
  ]);
  const r = replay(script, listed(['plan-a', 'plan-a', 'plan-a']), { specs: { 'plan-a': { kind: 'anthropic', speedMs: 1000 } } });
  // 160 written; 160 read + 25 written; the last 400 s after the first request, 340 s after the second: 100+50+10+20+5+30+5 = 220 written
  assert.deepEqual([r.requests, r.moves.length, r.limitHits], [3, 0, 0]);
  assert.equal(r.tokensWithoutCache, 160 + 25 + 220);
  assert.deepEqual({ read: r.perProvider['plan-a'].read, written: r.perProvider['plan-a'].written }, { read: 160, written: 405 });
  assert.equal(r.seconds.answering, 3 + (160 + 25 + 220) * 0.05 / 1000 * 1000 / 1000, 'three first bytes of one second and 0.05 ms per cold token');
  assert.equal(r.seconds.stopped, 0);
});

test('hand count, a move: the first request on another provider writes everything again, and the move is recorded with its tokens', () => {
  const script = short([
    { at: 0, turnStart: true, add: [['user', 10]] },
    { at: 30, turnStart: false, add: [['assistant', 20], ['user', 5]] },
    { at: 60, turnStart: false, add: [['assistant', 2], ['user', 3]] },
  ]);
  const r = replay(script, listed(['plan-a', 'plan-a', 'plan-b']), { specs: sessionProviders() });
  assert.deepEqual(r.moves, [{ at: 60, from: 'plan-a', to: 'plan-b', newTokens: 190, read: 0 }]);
  assert.equal(r.coldAtMoves, 190, '100 + 50 + 10 + 20 + 5 + 2 + 3 written on the new account');
  assert.equal(r.tokensWithoutCache, 160 + 25 + 190);
  assert.equal(r.perProvider['plan-b'].written, 190);
  // The same three requests that stay: the third reads 185 and writes 5.
  const stay = replay(script, listed(['plan-a', 'plan-a', 'plan-a']), { specs: sessionProviders() });
  assert.equal(stay.tokensWithoutCache, 160 + 25 + 5);
});

test('hand count, a limit: a refused request is tried on the next provider and counted; with all at their limit the replay waits for the reset', () => {
  const script = short([{ at: 100, turnStart: true, add: [['user', 10]] }], [{ at: 50, provider: 'plan-a', window: 'fiveHour', until: 500 }]);
  const specs = { 'plan-a': sessionProviders()['plan-a'], 'plan-b': sessionProviders()['plan-b'] };
  const r = replay(script, orderPolicy(['plan-a', 'plan-b']), { specs });
  assert.deepEqual([r.limitHits, r.requests, r.perProvider['plan-b'].written], [1, 2, 160]);
  const all = { ...specs, 'plan-b': { ...specs['plan-b'] } };
  const both = short([{ at: 100, turnStart: true, add: [['user', 10]] }], [{ at: 50, provider: 'plan-a', window: 'fiveHour', until: 500 }, { at: 60, provider: 'plan-b', window: 'fiveHour', until: 700 }]);
  const w = replay(both, orderPolicy(['plan-a', 'plan-b']), { specs: all });
  assert.equal(w.seconds.stopped, 400, 'from 100 s to the earlier reset at 500 s');
  assert.equal(w.perProvider['plan-a'].written, 160, 'it answered from the provider that reset first');
});

test('a natural wall: a small window is used up by the requests themselves and then refuses', () => {
  const script = short(Array.from({ length: 6 }, (_, i) => ({ at: i * 10, turnStart: i === 0, add: i === 0 ? [['user', 10]] : [['assistant', 5], ['user', 5]] })));
  const specs = { 'plan-a': { kind: 'anthropic', windows: { fiveHour: { capacity: 600 } } }, 'plan-b': { kind: 'anthropic' } };
  const r = replay(script, orderPolicy(['plan-a', 'plan-b']), { specs });
  assert.ok(r.limitHits >= 1 && r.moves.length >= 1, 'plan-a hits its wall in the middle and the work goes on plan-b');
  assert.equal(r.perProvider['plan-a'].served + r.perProvider['plan-b'].served, 6, 'every request was answered once');
});

test('the two hours: the same session replays the same numbers, every counter agrees, and sticking to a provider writes less than the order', () => {
  const script = twoHourScript();
  assert.ok(script.steps.length > 40 && script.steps.at(-1).at > 5400 && script.steps.at(-1).at <= 7200 + 400);
  const gaps = script.steps.slice(1).map((s, i) => s.at - script.steps[i].at);
  assert.ok(gaps.some((g) => g > 300) && gaps.some((g) => g < 300), 'pauses shorter and longer than a cache life');
  assert.ok(gaps.some((g) => g > 3600), 'and one longer than an hour');
  const o = replay(script, orderPolicy(ORDER));
  const o2 = replay(script, orderPolicy(ORDER));
  assert.deepEqual(o, o2, 'the same policy, the same numbers');
  const s = replay(script, stickyPolicy(ORDER));
  for (const r of [o, s]) {
    const sum = Object.values(r.perProvider).reduce((a, p) => a + p.newTokens, 0);
    assert.equal(r.tokensWithoutCache, sum, 'the replay and the stand-ins count the same tokens');
    assert.equal(r.requests - r.limitHits, script.steps.length);
    assert.ok(r.elapsed >= script.steps.at(-1).at, 'the clock ran to the last step');
  }
  assert.ok(o.moves.length >= 2, 'the order goes to plan-b at the limit and back to plan-a when it resets');
  assert.ok(s.moves.length < o.moves.length);
  assert.ok(s.coldAtMoves < o.coldAtMoves);
  assert.ok(s.tokensWithoutCache < o.tokensWithoutCache, 'the way back in the middle of a tool loop is a cold write of the whole conversation');
  assert.equal(o.limitHits >= 1 && s.limitHits >= 1, true, 'the limit in the middle is met by both');
});
