// The choice of Auto (src/router/choose.mjs): every filter, the room of the week, the score, ties to the order, no figures
// falls to the order, and the words of the sentence. All names are made up; nothing runs but the pure function.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { choose } from '../../src/router/choose.mjs';

const H = 3600 * 1000;
const D = 24 * H;
const NOW = Date.UTC(2026, 10, 24, 10, 0); // a Tuesday, 10:00 UTC
const ALL = { fast: 'haiku-x', strong: 'sonnet-x', strongest: 'opus-x' };
const win = (five, week, weekDays = 3) => ({
  fiveHour: { left: five, resetsAt: NOW + 2 * H },
  ...(week == null ? {} : { week: { left: week, resetsAt: NOW + weekDays * D } }),
});
const plan = (id, name, five, week, extra = {}) => ({ id, name, billing: 'plan', models: ALL, windows: win(five, week), ...extra });
const facts = (providers) => ({ now: NOW, providers });
const need = (extra = {}) => ({ tier: 'strongest', ...extra });
const ids = (r) => r.left.map((p) => p.id);
const why = (r, id) => r.filtered.find((f) => f.id === id);

test('the one with the most room wins, and the sentence says the room, the week and the speed', () => {
  const r = choose(
    facts([
      plan('a', 'Plan A', 20, 90, { speed: { medianFirstByteMs: 2100, samples: 5 } }),
      plan('b', 'Plan B', 62, 40, { speed: { medianFirstByteMs: 2100, samples: 5 } }),
    ]),
    need(),
  );
  assert.equal(r.chosen.id, 'b');
  assert.equal(r.how, 'score');
  assert.equal(r.chosen.model, 'opus-x');
  assert.equal(r.sentence, 'Plan B: 62% of the 5-hour limit left, week 40% left until Fri, answers in 2 s.');
});

test('the week counts by what expires first: 40% left with 2 days to go is full room, with 6 days about 47', () => {
  const two = choose(facts([plan('a', 'Plan A', 90, 40, { windows: win(90, 40, 2) })]), need());
  assert.equal(two.left[0].score, 90); // the 5-hour window (90) is the smaller of 90 and the week's 100
  const six = choose(facts([plan('a', 'Plan A', 90, 40, { windows: win(90, 40, 6) })]), need());
  assert.equal(Math.round(six.left[0].score), 47);
  const tight = choose(facts([plan('a', 'Plan A', 30, 40, { windows: win(30, 40, 2) })]), need());
  assert.equal(tight.left[0].score, 30);
});

test('slow now takes 20 away, warm adds 5, the score stays between 0 and 100', () => {
  const r = choose(
    facts([
      plan('slow', 'Plan A', 80, null, { speed: { medianFirstByteMs: 6000, samples: 3 } }),
      plan('warm', 'Plan B', 80, null, { warm: true }),
      plan('few', 'Plan C', 15, null, { speed: { medianFirstByteMs: 9000, samples: 2 } }),
    ]),
    need(),
  );
  const s = Object.fromEntries(r.left.map((p) => [p.id, p.score]));
  assert.equal(s.slow, 60);
  assert.equal(s.warm, 85);
  assert.equal(s.few, 15, 'fewer than 3 answers is not a speed');
  const top = choose(facts([plan('a', 'Plan A', 99, null, { warm: true })]), need());
  assert.equal(top.left[0].score, 100);
});

test('ties within 10 points go to the order of the person', () => {
  const r = choose(facts([plan('a', 'Plan A', 55, null), plan('b', 'Plan B', 62, null)]), need());
  assert.equal(r.chosen.id, 'a');
  const far = choose(facts([plan('a', 'Plan A', 40, null), plan('b', 'Plan B', 62, null)]), need());
  assert.equal(far.chosen.id, 'b');
});

test('no figures at all: the choice IS the order, and the sentence says so', () => {
  const bare = (id, name) => ({ id, name, billing: 'plan', models: ALL });
  const r = choose(facts([bare('t', 'Plan T'), bare('u', 'Plan U')]), need());
  assert.equal(r.chosen.id, 't');
  assert.equal(r.how, 'order');
  assert.equal(r.sentence, 'By your order: Plan T reports no limit figures.');
  assert.equal(r.left.every((p) => p.score === null), true);
});

test('a plan without figures beside one with figures: the order of the plan class decides', () => {
  const r = choose(facts([{ id: 't', name: 'Plan T', billing: 'plan', models: ALL }, plan('u', 'Plan U', 90, null)]), need());
  assert.equal(r.chosen.id, 't');
  assert.equal(r.how, 'order');
});

test('plans come before the rest, whatever the order says', () => {
  const key = { id: 'k', name: 'Key K', billing: 'use', models: ALL };
  const r = choose(facts([key, plan('a', 'Plan A', 12, null)]), need({ paidOn: true }));
  assert.equal(r.chosen.id, 'a');
  assert.deepEqual(ids(r), ['k', 'a']);
});

test('the rest class: his order decides, and the sentence names the plans at their limits', () => {
  const r = choose(
    facts([
      plan('a', 'Plan A', 0, null, { atLimit: true, limitUntil: NOW + 4 * H }),
      plan('b', 'Plan B', 0, null, { atLimit: true, limitUntil: NOW + 6.5 * H }),
      { id: 'g', name: 'Gateway G', billing: 'use', models: ALL },
      { id: 'k', name: 'Key K', billing: 'use', models: ALL },
    ]),
    need({ paidOn: true }),
  );
  assert.equal(r.chosen.id, 'g');
  assert.equal(r.how, 'order');
  assert.equal(r.sentence, 'Gateway G: next in your order; Plan A and Plan B are at their limits until 14:00 and 16:30.');
});

test('filter: at its limit, with the time it comes back', () => {
  const r = choose(facts([plan('a', 'Plan A', 50, null, { atLimit: true, limitUntil: NOW + 4 * H }), plan('b', 'Plan B', 10, null)]), need());
  assert.equal(r.chosen.id, 'b');
  assert.equal(why(r, 'a').code, 'limit');
  assert.equal(why(r, 'a').reason, 'Plan A is at its limit until 14:00.');
  assert.equal(why(r, 'a').until, NOW + 4 * H);
});

test('filter: a refused sign-in is never chosen, even when it is the only one', () => {
  const r = choose(facts([plan('a', 'Plan A', 99, null, { signInRefused: true }), plan('b', 'Plan B', 15, null)]), need());
  assert.equal(r.chosen.id, 'b');
  assert.equal(why(r, 'a').code, 'refused-signin');
  assert.match(why(r, 'a').reason, /sign-in was refused/);
  const alone = choose(facts([plan('a', 'Plan A', 99, null, { signInRefused: true })]), need());
  assert.equal(alone.chosen, null);
  assert.equal(alone.how, 'none');
});

test('filter: not signed in, and not serving Claude Code', () => {
  const r = choose(
    facts([plan('a', 'Plan A', 90, null, { signedIn: false }), plan('b', 'Plan B', 90, null, { servesClaudeCode: false }), plan('c', 'Plan C', 20, null)]),
    need(),
  );
  assert.equal(r.chosen.id, 'c');
  assert.equal(why(r, 'a').code, 'not-signed-in');
  assert.equal(why(r, 'b').code, 'no-claude-code');
});

test('filter: refusing now means 3 refusals in 5 minutes', () => {
  const r = choose(facts([plan('a', 'Plan A', 90, null, { refusals5m: 3 }), plan('b', 'Plan B', 20, null, { refusals5m: 2 })]), need());
  assert.equal(r.chosen.id, 'b');
  assert.equal(why(r, 'a').code, 'refusing');
});

test('filter: a provider billed for every use is never chosen with the switch off', () => {
  const key = { id: 'k', name: 'Key K', billing: 'use', models: ALL };
  const off = choose(facts([key]), need());
  assert.equal(off.chosen, null);
  assert.equal(why(off, 'k').code, 'paid-off');
  assert.equal(why(off, 'k').reason, 'Key K is billed for every use, and Also use pay-per-use providers is off.');
  assert.equal(choose(facts([key]), need({ paidOn: true })).chosen.id, 'k');
  assert.equal(choose(facts([key]), need({ paidOn: false })).chosen, null);
});

test('filter: a subscription sign-in is used by Claude Code itself and by nothing else', () => {
  const sub = plan('s', 'Plan S', 90, null, { subscription: true });
  assert.equal(choose(facts([sub]), need()).chosen.id, 's');
  const other = choose(facts([sub]), need({ byClaudeCode: false }));
  assert.equal(other.chosen, null);
  assert.equal(why(other, 's').code, 'subscription-only');
});

test('filter: no room is under the reserve, 10 percent by default, in the tightest window', () => {
  const r = choose(facts([plan('a', 'Plan A', 9, 80), plan('b', 'Plan B', 80, 8), plan('c', 'Plan C', 10, 10)]), need());
  assert.deepEqual(ids(r), ['c']);
  assert.equal(why(r, 'a').code, 'no-room');
  assert.equal(why(r, 'a').reason, 'Plan A has 9% of its 5-hour limit left, under the 10% a new piece of work needs.');
  assert.equal(why(r, 'b').reason, 'Plan B has 8% of its week left, under the 10% a new piece of work needs.');
  const more = choose(facts([plan('a', 'Plan A', 20, null)]), need({ reservePct: 25 }));
  assert.equal(more.chosen, null);
});

test('never a tier under the kind of work: another provider that serves it comes first', () => {
  const weak = plan('w', 'Plan W', 95, null, { models: { fast: 'h', strong: 's' } });
  const r = choose(facts([weak, plan('o', 'Plan O', 30, null)]), need({ tier: 'strongest' }));
  assert.equal(r.chosen.id, 'o');
  assert.equal(why(r, 'w').code, 'tier');
  assert.equal(why(r, 'w').reason, 'Plan W serves no model of Opus level.');
  assert.equal(r.lowerTier, false);
});

test('the model is the lowest the provider serves at the tier or above, never below', () => {
  const only = plan('a', 'Plan A', 50, null, { models: { strong: 's', strongest: 'o' } });
  assert.equal(choose(facts([only]), need({ tier: 'fast' })).chosen.model, 's');
  assert.equal(choose(facts([only]), need({ tier: 'strong' })).chosen.model, 's');
  assert.equal(choose(facts([only]), need({ tier: 'strongest' })).chosen.model, 'o');
  const noModels = choose(facts([{ id: 'x', name: 'Plan X', billing: 'plan' }]), need({ tier: 'fast' }));
  assert.equal(noModels.chosen, null);
});

test('another company is below every Claude tier: out for every need', () => {
  const kimi = { id: 'm', name: 'Plan M', company: 'kimi', billing: 'plan', models: {} };
  const r = choose(facts([kimi, plan('a', 'Plan A', 30, null)]), need({ tier: 'fast' }));
  assert.equal(r.chosen.id, 'a');
  assert.equal(why(r, 'm').code, 'tier');
});

test('every Claude provider at its limit: a lower one from the order is used, and the sentence says it', () => {
  const kimi = { id: 'm', name: 'Plan M', company: 'kimi', billing: 'plan', models: {} };
  const r = choose(
    facts([plan('a', 'Plan A', 0, null, { atLimit: true, limitUntil: NOW + 4 * H }), kimi]),
    need({ tier: 'strongest' }),
  );
  assert.equal(r.chosen.id, 'm');
  assert.equal(r.how, 'lower-tier');
  assert.equal(r.lowerTier, true);
  assert.equal(r.sentence, 'Every Claude provider is at its limit; carried on with Plan M, which is below Opus, because it is in your order.');
});

test('a lower one is NOT used while any Claude provider can take the work', () => {
  const kimi = { id: 'm', name: 'Plan M', company: 'kimi', billing: 'plan', models: {} };
  const r = choose(facts([kimi, plan('a', 'Plan A', 40, null)]), need());
  assert.equal(r.chosen.id, 'a');
  assert.equal(r.lowerTier, false);
});

test('the lower one still obeys every other filter: pay-per-use off, refused sign-in, no room', () => {
  const lim = plan('a', 'Plan A', 0, null, { atLimit: true });
  const paid = { id: 'm', name: 'Plan M', company: 'kimi', billing: 'use', models: {} };
  assert.equal(choose(facts([lim, paid]), need()).chosen, null);
  const refused = { id: 'm', name: 'Plan M', company: 'kimi', billing: 'plan', models: {}, signInRefused: true };
  assert.equal(choose(facts([lim, refused]), need()).chosen, null);
});

test('a running conversation: Staying on, with the warm cache', () => {
  const r = choose(
    facts([plan('a', 'Plan A', 31, null, { warm: true }), plan('b', 'Plan B', 90, null)]),
    need({ running: true, currentId: 'a' }),
  );
  assert.equal(r.chosen.id, 'a', 'a running conversation stays while its provider has room');
  assert.equal(r.how, 'stay');
  assert.equal(r.sentence, 'Staying on Plan A: cache warm, 31% of the 5-hour limit left.');
  const cold = choose(facts([plan('a', 'Plan A', 31, null)]), need({ running: true, currentId: 'a' }));
  assert.equal(cold.sentence, 'Staying on Plan A: 31% of the 5-hour limit left.');
});

test('nothing can take the work: no chosen provider and a sentence with the reasons', () => {
  const r = choose(facts([plan('a', 'Plan A', 0, null, { atLimit: true, limitUntil: NOW + 4 * H }), plan('b', 'Plan B', 50, null, { signInRefused: true })]), need());
  assert.equal(r.chosen, null);
  assert.equal(r.how, 'none');
  assert.equal(r.sentence, "No provider can take this work now. Plan A is at its limit until 14:00. Plan B's sign-in was refused.");
});

test('the facts are not changed and the same facts give the same answer', () => {
  const f = facts([plan('a', 'Plan A', 62, 40), plan('b', 'Plan B', 70, 40)]);
  const copy = JSON.stringify(f);
  const one = choose(f, need());
  assert.equal(JSON.stringify(f), copy);
  assert.deepEqual(choose(f, need()), one);
});

test('the caller can give its own time and day words', () => {
  const f = { ...facts([plan('a', 'Plan A', 62, 40)]), fmtDay: () => 'Mon' };
  assert.match(choose(f, need()).sentence, /until Mon/);
});

test('a running conversation leaves its provider only when that one is filtered out', () => {
  const r = choose(
    facts([plan('a', 'Plan A', 4, null), plan('b', 'Plan B', 90, null)]),
    need({ running: true, currentId: 'a' }),
  );
  assert.equal(r.chosen.id, 'b');
  assert.equal(r.how, 'score');
  assert.equal(why(r, 'a').code, 'no-room');
});

test('a conversation that is not running ignores currentId', () => {
  const r = choose(facts([plan('a', 'Plan A', 31, null), plan('b', 'Plan B', 90, null)]), need({ currentId: 'a' }));
  assert.equal(r.chosen.id, 'b');
});

test('a mixed plan class names the one without figures', () => {
  const r = choose(facts([plan('u', 'Plan U', 90, null), { id: 't', name: 'Plan T', billing: 'plan', models: ALL }]), need());
  assert.equal(r.chosen.id, 'u');
  assert.equal(r.sentence, 'Plan U: first in your order; Plan T reports no limit figures.');
});
