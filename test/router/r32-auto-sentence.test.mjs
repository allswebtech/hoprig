// The sentence under Auto mode's choice says what really happens (walk of 2 Dec 2026, PROVIDERS-16 and PROVIDERS-15):
// where Hoprig chooses and its rule names nobody, the router and a start go by the order alone, and the sentence names
// that provider; a provider under the work's model is said in plain words.
import assert from 'node:assert/strict';
import test from 'node:test';
import { sandbox } from '../server/helpers.mjs';

const NOW = Date.UTC(2026, 10, 29, 10, 0);
const utc = { fmtTime: (ms) => new Date(ms).toISOString().slice(11, 16), fmtDay: () => 'Sun' };

async function setup(t) {
  const box = sandbox('r32autosentence');
  t.after(() => box.cleanup());
  const P = await import('../../src/profiles.mjs');
  const A = await import('../../src/autoswitch.mjs');
  const key = (name, label) => P.writeProfile(name, { label, models: '*=claude-sonnet-4-5', env: { ANTHROPIC_BASE_URL: 'http://127.0.0.1:9', ANTHROPIC_API_KEY: `made-up-${name}` } });
  key('keya', 'Key A');
  key('keyb', 'Key B');
  return { A, P };
}

test('PROVIDERS-16: Hoprig chooses, two keys that serve one Sonnet model: the sentence names the provider the work goes to', async (t) => {
  const { A, P } = await setup(t);
  A.setAutoSwitch({ enabled: true, order: ['keya', 'keyb'], mode: 'chooses' });
  const why = A.autoWhy({ now: NOW, ...utc });
  assert.equal(why.chosen, 'Key A', JSON.stringify(why));
  assert.doesNotMatch(why.sentence, /No provider can take this work/);
  assert.equal(why.sentence, 'Key A: first in your order. It has no model as strong as Opus, so work runs on a weaker model there.');
  assert.deepEqual(why.left_out, [], 'the provider that takes the work is not listed as left out');
  // The start itself, fed the same files, goes to the same provider.
  const { autoIdentityChosen } = await import('../../src/router.mjs');
  assert.equal(autoIdentityChosen(['keya', 'keyb'], P.listProfiles(), {}, [], { mode: 'choose', now: NOW }).name, 'keya');
  assert.ok(A.autoStatusLines({ now: NOW, ...utc }).includes(`Now:       ${why.sentence}`));
  assert.ok(!A.autoStatusLines({ now: NOW, ...utc }).some((l) => l.startsWith('Left out:')));
});

test('PROVIDERS-16: the first at its limit: the next one is named with the limit; all at their limit: nothing can take it', async (t) => {
  const { A } = await setup(t);
  A.setAutoSwitch({ enabled: true, order: ['keya', 'keyb'], mode: 'chooses' });
  A.markLimited('keya', { until: NOW + 4 * 3600_000 }, NOW);
  const next = A.autoWhy({ now: NOW, ...utc });
  assert.equal(next.chosen, 'Key B');
  assert.equal(next.sentence, 'Key B: next in your order; Key A is at its limit until 14:00. It has no model as strong as Opus, so work runs on a weaker model there.');
  assert.deepEqual(next.left_out, [{ name: 'Key A', reason: 'Key A is at its limit until 14:00.' }]);
  A.markLimited('keyb', { until: NOW + 5 * 3600_000 }, NOW);
  const none = A.autoWhy({ now: NOW, ...utc });
  assert.equal(none.chosen, null);
  assert.match(none.sentence, /^No provider can take this work now\./);
});

test('PROVIDERS-15: My order with a weaker provider first: what happens and what to do, in plain words', async (t) => {
  const { A } = await setup(t);
  A.setAutoSwitch({ enabled: true, order: ['keya', 'keyb'], mode: 'order' });
  const why = A.autoWhy({ now: NOW, ...utc });
  assert.equal(why.sentence, 'Key A: first in your order. It has no model as strong as Opus, so work runs on a weaker model there. To change that, move another provider to the top.');
  assert.doesNotMatch(why.sentence, /level|your word/);
  assert.equal(A.orderWordLine('Opus'), 'It has no model as strong as Opus, so work runs on a weaker model there. To change that, move another provider to the top.');
});

test('PROVIDERS-16: Hoprig chooses, the first of the order has little of its limit left: the sentence names the one the start takes', async (t) => {
  const { A, P } = await setup(t);
  const R = await import('../../src/routerstate.mjs');
  A.setAutoSwitch({ enabled: true, order: ['keyb', 'keya'], mode: 'chooses' });
  R.saveProfileUsage('keyb', { at: NOW, fiveHour: { pct: 70, resetsAt: NOW + 2 * 3600_000 } });
  R.saveProfileUsage('keya', { at: NOW, fiveHour: { pct: 10, resetsAt: NOW + 2 * 3600_000 } });
  const why = A.autoWhy({ now: NOW, ...utc });
  const { autoIdentityChosen } = await import('../../src/router.mjs');
  assert.equal(autoIdentityChosen(['keyb', 'keya'], P.listProfiles(), {}, [], { mode: 'choose', now: NOW }).name, 'keya', 'the start takes Key A');
  assert.equal(why.chosen, 'Key A');
  assert.equal(why.sentence, 'Key A: 90% of the 5-hour limit left. It has no model as strong as Opus, so work runs on a weaker model there.');
});

