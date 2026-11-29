// Auto that chooses, what a person sees (design E4): the mode (Hoprig chooses / My order), the one sentence that says why
// the provider in use was chosen, and the lines of `hoprig auto status`.
import assert from 'node:assert/strict';
import test from 'node:test';
import { sandbox } from '../server/helpers.mjs';

const NOW = Date.UTC(2026, 10, 29, 10, 0); // a Sunday
const utc = { fmtTime: (ms) => new Date(ms).toISOString().slice(11, 16), fmtDay: (ms) => ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][new Date(ms).getUTCDay()] };

async function setup(t) {
  const box = sandbox('automode');
  t.after(() => box.cleanup());
  const { writeProfile } = await import('../../src/profiles.mjs');
  const A = await import('../../src/autoswitch.mjs');
  writeProfile('plana', { label: 'Plan A', env: { CLAUDE_CODE_OAUTH_TOKEN: 'test-value' }, kind: 'subscription' });
  writeProfile('planb', { label: 'Plan B', env: { CLAUDE_CODE_OAUTH_TOKEN: 'test-value' }, kind: 'subscription' });
  writeProfile('keyk', { label: 'Key K', env: { ANTHROPIC_BASE_URL: 'https://api.example.com/anthropic', ANTHROPIC_AUTH_TOKEN: 'test-value' }, paid: true });
  return { A, box };
}

test('a new install starts on Hoprig chooses; an install with an order keeps My order until it is picked', async (t) => {
  const { A } = await setup(t);
  assert.equal(A.getAutoSwitch().mode, 'chooses', 'nothing saved: a new install');
  A.setAutoSwitch({ order: ['plana', 'planb'] });
  assert.equal(A.getAutoSwitch().mode, 'order', 'an order was saved before the mode was ever picked: his order is his word');
  A.setAutoSwitch({ mode: 'chooses' });
  assert.equal(A.getAutoSwitch().mode, 'chooses');
  assert.deepEqual(A.getAutoSwitch().order, ['plana', 'planb'], 'the order is still there (the pin and the tie-break)');
  A.setAutoSwitch({ mode: 'order' });
  assert.equal(A.getAutoSwitch().mode, 'order');
  assert.throws(() => A.setAutoSwitch({ mode: 'cheapest' }), /mode/);
});

test('the sentence names the provider with the most room, in the order for a tie, with local day words', async (t) => {
  const { A } = await setup(t);
  A.setAutoSwitch({ enabled: true, order: ['plana', 'planb'], mode: 'chooses' });
  const used = (five, week) => ({ at: NOW - 1000, fiveHour: { pct: 100 - five, resetsAt: NOW + 3600_000 }, week: { pct: 100 - week, resetsAt: NOW + 2 * 86400_000 } });
  const R = await import('../../src/routerstate.mjs');
  R.saveProfileUsage('plana', used(20, 60), NOW);
  R.saveProfileUsage('planb', used(80, 60), NOW);
  const why = A.autoWhy({ now: NOW, ...utc });
  assert.equal(why.mode, 'chooses');
  assert.equal(why.chosen, 'Plan B');
  assert.match(why.sentence, /^Plan B: 80% of the 5-hour limit left, week 60% left until Tue\.$/);
  A.setAutoSwitch({ mode: 'order' });
  const mine = A.autoWhy({ now: NOW, ...utc });
  assert.equal(mine.mode, 'order');
  assert.equal(mine.chosen, 'Plan A');
  assert.equal(mine.sentence, 'Plan A: first in your order.');
});

test('a provider at its limit is left out with its reason, and the sentence says it', async (t) => {
  const { A } = await setup(t);
  A.setAutoSwitch({ enabled: true, order: ['plana', 'planb'], mode: 'order' });
  A.markLimited('plana', { until: NOW + 4 * 3600_000 }, NOW);
  const why = A.autoWhy({ now: NOW, ...utc });
  assert.equal(why.chosen, 'Plan B');
  assert.equal(why.sentence, 'Plan B: next in your order; Plan A is at its limit until 14:00.');
  const left = Object.fromEntries(why.left_out.map((x) => [x.name, x.reason]));
  assert.equal(left['Plan A'], 'Plan A is at its limit until 14:00.');
  assert.equal(Object.keys(left).length, 1, 'only the one at its limit');
});

test('with every provider out the sentence says nothing can take the work, and no order gives no sentence', async (t) => {
  const { A } = await setup(t);
  assert.equal(A.autoWhy({ now: NOW, ...utc }).sentence, '', 'no order: nothing to say');
  A.setAutoSwitch({ enabled: true, order: ['plana'], mode: 'chooses' });
  A.markLimited('plana', { until: NOW + 3600_000 }, NOW);
  const why = A.autoWhy({ now: NOW, ...utc });
  assert.equal(why.chosen, null);
  assert.match(why.sentence, /^No provider can take this work now\./);
});

test('hoprig auto status says the mode, the sentence and each provider left out with its reason', async (t) => {
  const { A } = await setup(t);
  A.setAutoSwitch({ enabled: true, order: ['plana', 'planb'], mode: 'chooses' });
  A.markLimited('plana', { until: NOW + 4 * 3600_000 }, NOW);
  const lines = A.autoStatusLines({ now: NOW, ...utc });
  assert.equal(lines[0], 'Auto mode: on, Hoprig chooses');
  assert.ok(lines.includes('Now:       By your order: Plan B reports no limit figures.'), lines.join('\n'));
  assert.ok(lines.includes('Left out:  Plan A is at its limit until 14:00.'));
  A.setAutoSwitch({ mode: 'order' });
  assert.equal(A.autoStatusLines({ now: NOW, ...utc })[0], 'Auto mode: on, My order');
  A.setAutoSwitch({ enabled: false });
  assert.equal(A.autoStatusLines({ now: NOW, ...utc })[0], 'Auto mode: off');
});

test('My order: the sentence follows the limit marks only, as the router does, not the room figures', async (t) => {
  const { A } = await setup(t);
  A.setAutoSwitch({ enabled: true, order: ['plana', 'planb'], mode: 'order' });
  const R = await import('../../src/routerstate.mjs');
  const used = (left) => ({ at: NOW - 1000, fiveHour: { pct: 100 - left, resetsAt: NOW + 3600_000 } });
  R.saveProfileUsage('plana', used(7), NOW); // 93% used, under the room a new piece of work needs, but not at its limit
  R.saveProfileUsage('planb', used(90), NOW);
  const why = A.autoWhy({ now: NOW, ...utc });
  assert.equal(why.chosen, 'Plan A', 'the first of the order that is not at its limit');
  assert.equal(why.sentence, 'Plan A: first in your order.');
  assert.deepEqual(why.left_out, [], 'nothing is left out for its room');
  A.markLimited('plana', { until: NOW + 4 * 3600_000 }, NOW);
  const next = A.autoWhy({ now: NOW, ...utc });
  assert.equal(next.chosen, 'Plan B');
  assert.equal(next.sentence, 'Plan B: next in your order; Plan A is at its limit until 14:00.');
  assert.deepEqual(next.left_out.map((x) => x.name), ['Plan A']);
  A.markLimited('planb', { until: NOW + 5 * 3600_000 }, NOW);
  const none = A.autoWhy({ now: NOW, ...utc });
  assert.equal(none.chosen, null);
  assert.match(none.sentence, /^No provider can take this work now\./);
});

test('Hoprig chooses, every provider under the reserve: the sentence names what the router starts on, from the same decision', async (t) => {
  const { A } = await setup(t);
  A.setAutoSwitch({ enabled: true, order: ['plana', 'planb'], mode: 'chooses' });
  const R = await import('../../src/routerstate.mjs');
  const used = (left) => ({ at: NOW - 1000, fiveHour: { pct: 100 - left, resetsAt: NOW + 3600_000 } });
  R.saveProfileUsage('plana', used(3), NOW);
  R.saveProfileUsage('planb', used(4), NOW);
  const why = A.autoWhy({ now: NOW, ...utc });
  assert.equal(why.chosen, 'Plan A');
  assert.equal(why.sentence, 'Plan A: first in your order; every provider is nearly at its limit.');
  assert.ok(!/No provider can take/.test(why.sentence));
  assert.ok(A.autoStatusLines({ now: NOW, ...utc }).includes(`Now:       ${why.sentence}`));
  // The router's own start, fed the same facts, names the same provider.
  const { autoIdentityChosen } = await import('../../src/router.mjs');
  const { listProfiles } = await import('../../src/profiles.mjs');
  const profiles = listProfiles();
  const names = ['plana', 'planb'];
  assert.equal(autoIdentityChosen(names, profiles, {}, [], { mode: 'choose', now: NOW }).name, 'plana');
  // A first of the order that is not a subscription: the router starts on the first subscription, and so does the sentence.
  A.setAutoSwitch({ order: ['keyk', 'planb', 'plana'], payPerUse: true });
  const mixed = A.autoWhy({ now: NOW, ...utc });
  R.saveProfileUsage('keyk', used(3), NOW);
  const again = A.autoWhy({ now: NOW, ...utc });
  assert.equal(autoIdentityChosen(['keyk', 'planb', 'plana'], listProfiles(), {}, [], { mode: 'choose', now: NOW }).name, 'planb');
  assert.ok(mixed.sentence && again.sentence.startsWith('Plan B: first in your order; every provider is nearly'), again.sentence);
  // A provider at its limit keeps the old words: that one the router does not skip silently.
  A.markLimited('plana', { until: NOW + 3600_000 }, NOW);
  A.markLimited('planb', { until: NOW + 3600_000 }, NOW);
  assert.match(A.autoWhy({ now: NOW, ...utc }).sentence, /^No provider can take this work now\./);
});
