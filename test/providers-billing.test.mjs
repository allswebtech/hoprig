// The BILLING line of a provider file (plan | metered): it decides whether a key is billed per use, before the address
// rule. A file without it keeps the rule it had (an address that is not Anthropic's counts as not billed per use).
import assert from 'node:assert/strict';
import test from 'node:test';
import { sandbox } from './server/helpers.mjs';

const box = sandbox('providers-billing');
test.after(() => box.cleanup());

const P = await import('../src/profiles.mjs');
const key = 'made-up-key-for-a-test';
const via = (url) => ({ ANTHROPIC_BASE_URL: url, ANTHROPIC_AUTH_TOKEN: key });

test('without a BILLING line the rule is the old one', () => {
  assert.equal(P.isPayPerUse(via('https://api.example.com/anthropic')), false);
  assert.equal(P.isPayPerUse(via('https://api.anthropic.com')), true);
  assert.equal(P.isPayPerUse({ ANTHROPIC_API_KEY: key }), true);
});

test('metered makes a key on any address billed per use, plan makes it not', () => {
  assert.equal(P.isPayPerUse(via('https://api.example.com/anthropic'), 'metered'), true);
  assert.equal(P.isPayPerUse(via('https://api.anthropic.com'), 'plan'), false);
  // a word that is neither: ignored, the old rule decides
  assert.equal(P.isPayPerUse(via('https://api.example.com/anthropic'), 'whatever'), false);
  // raw lines of a file (a caller that parsed the file itself)
  assert.equal(P.isPayPerUse({ ...via('https://api.example.com/anthropic'), BILLING: 'metered' }), true);
  // no key, nothing to bill
  assert.equal(P.isPayPerUse({ ANTHROPIC_BASE_URL: 'https://api.example.com' }, 'metered'), false);
});

test('a provider file keeps its BILLING line through read, write and a rename', () => {
  const made = P.writeProfile('metered-one', { label: 'Metered', billing: 'metered', env: via('https://api.example.com/anthropic') });
  assert.equal(made.billing, 'metered');
  assert.equal(made.paid, true);
  assert.equal(P.publicProfile(made).paid, true);
  const again = P.writeProfile('metered-one', { ...P.metaOf(made), label: 'Renamed', env: made.env });
  assert.equal(again.billing, 'metered');
  assert.equal(again.paid, true);
  const plan = P.writeProfile('plan-one', { label: 'Plan', billing: 'plan', env: via('https://api.anthropic.com') });
  assert.equal(plan.paid, false);
  assert.equal(P.readProfile('plan-one').billing, 'plan');
  // a file from before this line: no billing, the old rule
  const old = P.writeProfile('old-one', { label: 'Old', env: via('https://api.example.com/anthropic') });
  assert.equal(old.billing, '');
  assert.equal(old.paid, false);
  // the value is one of two words, nothing else is written
  const bad = P.writeProfile('bad-one', { label: 'Bad', billing: 'free', env: via('https://api.example.com/anthropic') });
  assert.equal(bad.billing, '');
});
