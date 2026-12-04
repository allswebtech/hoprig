// LBL-45: Improve Tia called a key the Providers page marks as a plan a "subscription". It says "coding plan" now,
// the Providers page's word, in the picker, under it and in the weekly switch.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

const W = await import('../../web/tiaimprovewords.js');
const plan = { name: 'keyp', label: 'Key P', paid: false, billing: 'plan' };
const sub = { name: 'plana', label: 'Plan A', paid: false };
const paid = { name: 'keyk', label: 'Key K', paid: true };

test('LBL-45: a key marked as a plan is a coding plan in Improve Tia, never a subscription', () => {
  assert.equal(W.billWord(plan), 'coding plan');
  assert.equal(W.billWord(sub), 'subscription');
  assert.equal(W.billWord(paid), 'billed by use');
  assert.equal(W.freeLine(plan), 'On a coding plan the round uses that plan\'s limits, not money by use.');
  assert.equal(W.freeLine(sub), W.SUB_LINE);
  assert.match(W.weeklyWords(plan, { usd: 1 }, 6), /on Key P, within that plan's limits\./);
  assert.doesNotMatch(W.weeklyWords(plan, { usd: 1 }, 6), /subscription/);
  assert.match(W.weeklyWords(sub, { usd: 1 }, 6), /within that subscription's limits/);
  const page = fs.readFileSync(new URL('../../web/tiaimprove.js', import.meta.url), 'utf8');
  assert.ok(page.includes('billWord(p)') && page.includes('freeLine(p)'), 'the page uses these words');
  assert.ok(fs.readFileSync(new URL('../../src/assistant/improvefeature.mjs', import.meta.url), 'utf8').includes("...(p.billing === 'plan' ? { billing: 'plan' } : {})"), 'the list carries the mark');
});
