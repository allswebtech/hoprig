import assert from 'node:assert/strict';
import test from 'node:test';
import { detectLimit } from '../../src/operator/detect/limit.mjs';
import { NOW, agentWeeklyLimit, ago, calm, session, sessionLimitNoNext } from './fixtures/cases.mjs';

test('an agent stopped by a weekly limit is one item that offers the next provider', () => {
  const [it, ...rest] = detectLimit(agentWeeklyLimit, { now: NOW });
  assert.equal(rest.length, 0);
  assert.equal(it.kind, 'limit');
  assert.equal(it.subject, 'session lane-build');
  assert.equal(it.recommended, 'switch');
  assert.ok(it.facts.some((f) => /agent a1b2c3 stopped at a usage limit 35 min ago/.test(f)), it.facts.join('|'));
  assert.match(it.why, /wait until 2026-03-12 09:00 UTC\.$/, 'the reset is said in the closing line');
  assert.deepEqual(it.target, { session: 'lane-build', to: 'plan-b', hook: false }, 'an agent\'s limit from no run record is not the hook\'s');
  assert.equal(it.since, new Date(NOW - 35 * 60_000).toISOString());
});

test('with no next provider the item offers only to look and to stop', () => {
  const [it] = detectLimit(sessionLimitNoNext, { now: NOW });
  assert.deepEqual(it.acts.map((a) => a.id), ['open', 'stop']);
  assert.equal(it.recommended, 'open');
  assert.equal(it.acts[0].href, '#/s/shop-fix');
});

test('nothing wrong gives nothing; a board without sessions (its source could not be read) gives nothing', () => {
  assert.deepEqual(detectLimit(calm, { now: NOW }), []);
  assert.deepEqual(detectLimit({ sessions: null }, { now: NOW }), []);
  assert.deepEqual(detectLimit({}, { now: NOW }), []);
});

test('the open act of a session says what it opens, as on every kind of item about a session', async () => {
  const { detectStuck } = await import('../../src/operator/detect/stuck.mjs');
  const { detectEnded } = await import('../../src/operator/detect/ended.mjs');
  const { session } = await import('./fixtures/cases.mjs');
  const items = [
    ...detectLimit({ sessions: [session({ name: 'a', limit: { at: ago(3) }, canSwitch: false })] }, { now: NOW }),
    ...detectStuck({ sessions: [session({ name: 'b', progressAt: ago(40) })] }, { now: NOW }),
    ...detectEnded({ sessions: [session({ name: 'c', state: 'ended', statusAt: ago(5) })] }, { now: NOW }),
  ];
  assert.equal(items.length, 3);
  for (const it of items) assert.equal(it.acts.find((x) => x.id === 'open').label, 'Open the session', it.kind);
});

test('a later stop at a limit is a new rev; only time going by is not', async () => {
  const { session } = await import('./fixtures/cases.mjs');
  const rev = (at, now = NOW) => detectLimit({ sessions: [session({ name: 'a', limit: { at, text: 'Usage limit reached' } })] }, { now })[0].rev;
  assert.notEqual(rev(ago(300)), rev(ago(2)));
  assert.equal(rev(ago(30)), rev(ago(30), NOW + 10 * 60_000));
});

test('TIAACTS-1: a chat at a limit with a free next provider says to move it from the chat, never that no provider can', () => {
  const chat = session({ name: 'chat:f64a3c97', chatId: 'f64a3c97-c564-44fb-bc95-0ab9257ef775', display: 'Chat one: hello', state: 'waiting', canSwitch: false, nextProvider: 'plan-b', nextProviderLabel: 'Plan B', limit: { at: ago(2), text: "You've hit your 5-hour limit · resets 2:57am (UTC)", resetsAt: '2026-03-10T15:00:00Z' } });
  const [it] = detectLimit({ sessions: [chat] }, { now: NOW });
  assert.doesNotMatch(it.why, /No other provider/);
  assert.equal(it.why, 'Plan B can go on with it now: open the chat and press Move to another provider, or wait until 15:00 UTC.');
  assert.ok(it.facts.includes('next provider in the order: Plan B'), it.facts.join('|'));
  assert.deepEqual(it.acts.map((a) => a.id), ['open']);
  assert.equal(it.recommended, 'open');
  assert.equal(it.target.to, null, 'no rule moves a chat from here');
});

test('TIAACTS-1: a chat with no next provider still says that none can take it', () => {
  const chat = session({ name: 'chat:aa', chatId: 'aa', state: 'waiting', canSwitch: false, nextProvider: null, limit: { at: ago(2), text: 'Usage limit reached', resetsAt: null } });
  const [it] = detectLimit({ sessions: [chat] }, { now: NOW });
  assert.equal(it.why, 'No other provider can take it over here; look at it.');
});

test('TIAACTS-14: a limit seen only on the screen, with the limit rule on, says the rule does not act on it', () => {
  const s = session({ name: 'shop-2', state: 'waiting', nextProviderLabel: 'Key K', nextProvider: 'keyk', limitRuleOn: true, limit: { at: ago(2), text: 'Usage limit reached · set to continue automatically at 8:45pm', resetsAt: null, source: 'screen' } });
  const [it] = detectLimit({ sessions: [s] }, { now: NOW });
  assert.ok(it.facts.includes("Tia's rule does not act on this: the limit shows only on the screen"), it.facts.join('|'));
  const [hook] = detectLimit({ sessions: [{ ...s, limit: { ...s.limit, source: 'hook' } }] }, { now: NOW });
  assert.ok(!hook.facts.some((f) => /does not act/.test(f)), 'a limit the run record states is one the rule acts on');
  const [off] = detectLimit({ sessions: [{ ...s, limitRuleOn: false }] }, { now: NOW });
  assert.ok(!off.facts.some((f) => /does not act/.test(f)), 'with the rule off nothing is said of it');
});

test('LOOK-TIAACTS-1-THRICE: the reset time is said once by Hoprig, in the closing line, beside the tool\'s own words', () => {
  const chat = session({ name: 'chat:f64a3c97', chatId: 'f64a3c97-c564-44fb-bc95-0ab9257ef775', state: 'waiting', canSwitch: false, nextProvider: 'plan-b', nextProviderLabel: 'Plan B', limit: { at: ago(2), text: "You've hit your 5-hour limit · resets 2:57am (UTC)", resetsAt: '2026-03-10T15:00:00Z' } });
  for (const s of [chat, { ...chat, chatId: null, name: 'shop-2', canSwitch: true }, { ...chat, nextProvider: null }]) {
    const [it] = detectLimit({ sessions: [s] }, { now: NOW });
    const ours = [...it.facts.filter((f) => !f.startsWith('it says: ')), it.why].join(' | ');
    assert.equal(ours.split('15:00 UTC').length - 1, 1, ours);
    assert.match(it.why, /wait until 15:00 UTC\.$/);
  }
});
