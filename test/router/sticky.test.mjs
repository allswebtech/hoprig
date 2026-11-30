// A conversation that stays (E2-sticky): the record, the turn start, and the choice used at the points S and L. Pure, and
// then on the scripted session of the stand-ins against the policy of today (the order, per request).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createConversations, decide, isTurnStart, isWarm, markLifeMs, recordOf } from '../../src/router/sticky.mjs';
import { chooses, orderStays } from './sticky-policy.mjs';
import { orderPolicy, replay, sessionProviders, twoHourScript } from './script-session.mjs';

const user = (t) => ({ role: 'user', content: [{ type: 'text', text: t }] });
const result = (id) => ({ role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: 'ok' }] });
const asks = { role: 'assistant', content: [{ type: 'tool_use', id: 't1', name: 'Read', input: {} }] };

test('the life of the marks is read from the request: five minutes, or one hour when a mark says ttl 1h', () => {
  assert.equal(markLifeMs({ messages: [user('hi')] }), 5 * 60_000);
  assert.equal(markLifeMs({ system: [{ type: 'text', text: 'x', cache_control: { type: 'ephemeral' } }] }), 5 * 60_000);
  assert.equal(markLifeMs({ system: [{ type: 'text', text: 'x', cache_control: { type: 'ephemeral', ttl: '1h' } }] }), 60 * 60_000);
  assert.equal(markLifeMs({ messages: [{ role: 'user', content: [{ type: 'text', text: 'x', cache_control: { type: 'ephemeral', ttl: '1h' } }] }] }), 60 * 60_000);
  assert.equal(markLifeMs(null), 5 * 60_000);
});

test('a request starts a turn when its last message is the person\'s text, never when it ends with a tool result', () => {
  assert.equal(isTurnStart({ messages: [user('hi')] }), true);
  assert.equal(isTurnStart({ messages: [user('hi'), asks, result('t1')] }), false);
  assert.equal(isTurnStart({ messages: [user('hi'), asks] }), false);
  assert.equal(isTurnStart({ messages: [{ role: 'user', content: 'plain text' }] }), true);
  assert.equal(isTurnStart({ messages: [] }), false);
  assert.equal(isTurnStart({}), false);
});

test('the record: warm within the life counted from the start of the last request; the map keeps the newest', () => {
  const rec = recordOf({ provider: 'plan-a', model: 'm', startedAt: 1000, lifeMs: 300_000 });
  assert.equal(isWarm(rec, 1000 + 300_000), true);
  assert.equal(isWarm(rec, 1000 + 300_001), false);
  assert.equal(isWarm(null, 5), false);
  const map = createConversations(2);
  map.note('a', rec); map.note('b', rec); map.note('c', rec);
  assert.deepEqual([map.get('a'), map.get('c') === rec], [null, true]);
});

test('My order: inside a loop a free first provider does not take the conversation back; at a turn start it does; a limit moves on', () => {
  const order = ['one', 'two', 'three'];
  const d = (o) => decide({ mode: 'order', order, ...o }).to;
  assert.equal(d({ current: 'two', turnStart: false }), 'two', 'one is free again, the loop stays on two');
  assert.equal(d({ current: 'two', turnStart: true }), 'one', 'back to the first at the next turn start');
  assert.equal(d({ current: 'two', turnStart: false, refused: new Set(['two']) }), 'one', 'a limit inside a loop: the first that can');
  assert.equal(d({ current: null, turnStart: true }), 'one', 'a conversation that starts: the first');
  assert.equal(d({ current: 'one', turnStart: true, refused: new Set(['one']) }), 'two');
  assert.equal(d({ current: 'one', turnStart: true, refused: new Set(['one', 'two']) }), 'three', 'both at their limit: the next');
  assert.equal(d({ current: 'one', turnStart: true, refused: new Set(order) }), null);
});

test('Hoprig chooses: a warm conversation stays, the start and a limit take choose(), a gone cache takes it again but a tie keeps the provider', () => {
  const calls = [];
  const verdict = (id, scores) => (running) => { calls.push(running); return { chosen: { id }, how: running && id === 'two' ? 'stay' : 'score', left: Object.entries(scores).map(([k, v]) => ({ id: k, score: v })) }; };
  const order = ['one', 'two'];
  const base = { mode: 'choose', order };
  assert.deepEqual(decide({ ...base, current: 'two', turnStart: false, choose: verdict('one', {}) }), { to: 'two', rule: 'stay' });
  assert.equal(calls.length, 0, 'inside a loop choose is not even asked');
  assert.deepEqual(decide({ ...base, current: 'two', turnStart: true, warm: true, choose: verdict('two', { one: 90, two: 40 }) }), { to: 'two', rule: 'stay' });
  assert.deepEqual(decide({ ...base, current: null, turnStart: true, choose: verdict('one', { one: 90, two: 40 }) }), { to: 'one', rule: 'S' });
  assert.deepEqual(decide({ ...base, current: 'two', turnStart: false, refused: new Set(['two']), choose: verdict('one', { one: 90 }) }), { to: 'one', rule: 'L' });
  assert.deepEqual(decide({ ...base, current: 'two', turnStart: true, warm: false, choose: verdict('one', { one: 90, two: 75 }) }), { to: 'two', rule: 'stay' }, 'a tie within 20 points keeps it');
  assert.deepEqual(decide({ ...base, current: 'two', turnStart: true, warm: false, choose: verdict('one', { one: 95, two: 40 }) }), { to: 'one', rule: 'C' });
  const none = () => ({ chosen: null, how: 'none', left: [] });
  assert.equal(decide({ ...base, current: null, turnStart: true, choose: none }).to, 'one', 'nothing chosen: his order');
});

// ---- the owner's own rule, on the replay ----
const run = (script, policy, specs) => replay(script, policy, { specs: specs || sessionProviders() });
const where = (r) => r.perProvider;

test('his rule: the first provider first; at its limit the next; back to the first when its limit is over, at the next turn start; both at a limit, the next', () => {
  const ORDER = ['plan-a', 'plan-b', 'gateway-g'];
  const step = (at, turnStart, add = [['assistant', 10], ['user', 10]]) => ({ at, turnStart, add });
  const script = {
    prefix: { tools: 100, system: 50 }, ttl: '5m',
    steps: [
      step(0, true, [['user', 10]]), step(20, false), step(40, false), // plan-a, then its limit comes in the loop
      step(60, false), step(80, false), step(100, true), step(120, false), // the limit is over at 90: the loop stays, the next turn goes back
      step(140, true), step(160, false),
    ],
    events: [{ at: 30, provider: 'plan-a', window: 'fiveHour', until: 90 }],
  };
  const r = run(script, orderStays(ORDER));
  assert.deepEqual(r.moves.map((m) => [m.at, m.from, m.to]), [[40, 'plan-a', 'plan-b'], [100, 'plan-b', 'plan-a']], 'to the next at the limit; back at the first turn start after it');
  assert.equal(where(r)['plan-a'].served, 2 + 4, 'plan-a: the first two requests and the four from the turn start on');
  // Both plans at their limit: the next of the order, the gateway.
  const both = { ...script, events: [{ at: 30, provider: 'plan-a', window: 'fiveHour', until: 500 }, { at: 30, provider: 'plan-b', window: 'fiveHour', until: 500 }] };
  const g = run(both, orderStays(ORDER));
  assert.ok(g.perProvider['gateway-g'].served >= 7, 'the gateway took the work');
  assert.equal(g.seconds.stopped, 0, 'it did not stop');
});

// ---- the numbers of the lane: the two hours, today's policy against the sticky ones ----
test('the two hours: no move inside a loop, moves fewer or equal, fewer tokens read without the cache', () => {
  const script = twoHourScript();
  const inLoop = new Set(script.steps.filter((s) => !s.turnStart).map((s) => s.at));
  const today = run(script, orderPolicy(['plan-a', 'plan-b', 'gateway-g']));
  const mine = run(script, orderStays(['plan-a', 'plan-b', 'gateway-g']));
  const chosen = run(script, chooses(['plan-a', 'plan-b', 'gateway-g']));
  const midLoopMoves = (r) => r.moves.filter((m) => inLoop.has(m.at)).length;
  for (const r of [mine, chosen]) {
    assert.ok(r.moves.length <= today.moves.length, `${r.policy}: moves ${r.moves.length} against ${today.moves.length}`);
    assert.ok(r.tokensWithoutCache <= today.tokensWithoutCache, `${r.policy}: tokens ${r.tokensWithoutCache} against ${today.tokensWithoutCache}`);
    assert.equal(r.seconds.stopped, 0);
  }
  // Only a limit moves a conversation inside a loop: the one limit of the script.
  assert.equal(midLoopMoves(today), 2, "today also moves back inside a loop");
  assert.deepEqual([midLoopMoves(mine), midLoopMoves(chosen)], [1, 1], 'the single move inside a loop is the limit itself');
  assert.ok(chosen.tokensWithoutCache < today.tokensWithoutCache, 'choosing keeps the cache: strictly fewer');
});

test('a lower tier: a running conversation stays; a start or a limit takes it from the order, marked lower with its line (E7)', () => {
  const lower = () => ({ chosen: { id: 'two' }, how: 'lower-tier', lowerTier: true, sentence: 'carried on with Two, because it is in your order.', left: [{ id: 'two', score: 90 }] });
  const base = { mode: 'choose', order: ['one', 'two'], choose: lower };
  assert.deepEqual(decide({ ...base, current: 'one', turnStart: true, warm: true }), { to: 'one', rule: 'stay' });
  assert.deepEqual(decide({ ...base, current: 'one', turnStart: true, warm: false }), { to: 'one', rule: 'stay' });
  assert.deepEqual(decide({ ...base, current: null, turnStart: true }), { to: 'two', rule: 'S', lower: true, sentence: 'carried on with Two, because it is in your order.' }, 'a start: the lower one of the order, said');
  assert.deepEqual(decide({ ...base, current: 'one', turnStart: false, refused: new Set(['one']) }), { to: 'two', rule: 'L', lower: true, sentence: 'carried on with Two, because it is in your order.' }, 'a limit: the same');
});
