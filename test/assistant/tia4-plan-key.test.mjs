// TIA-4: one meaning of "billed by use" in all of Hoprig. The dashboard's list marks every provider `paid` by the one
// rule (profiles.mjs isPayPerUse: a BILLING line first, then the address). An API key whose file says BILLING=plan, or
// one through a gateway, is listed paid: false; Tia does not call it paid, hold her turns on it behind the daily limit
// for paid use, or give its cards a line about money. A provider listed without the mark (an older computer) keeps the
// old rule: an API key counts as paid, the safe side.
import assert from 'node:assert/strict';
import test from 'node:test';
import { isPaid, paidName } from '../../src/assistant/spend.mjs';
import { paidNotice } from '../../src/assistant/feature.mjs';
import { decideLevel } from '../../src/assistant/policy.mjs';
import { ACTS } from '../../src/assistant/hoprigact.mjs';

const plan = { name: 'keyk', label: 'Key K', kind: 'api', paid: false, tools: ['claude'] };
const metered = { name: 'meter', label: 'Metered key', kind: 'api', paid: true, tools: ['claude'] };
const older = { name: 'old', label: 'Older key', kind: 'api', tools: ['claude'] };

test('TIA-4: an API key the list marks as a plan is not billed by use; one marked paid, or not marked, is', () => {
  assert.equal(isPaid(plan), false);
  assert.equal(isPaid(metered), true);
  assert.equal(isPaid(older), true, 'no mark: the safe side');
  assert.equal(isPaid({ name: 'acct', kind: 'login', paid: true }), true);
  assert.equal(paidName('keyk', { profiles: [plan] }), false);
  assert.equal(paidName('auto', { profiles: [plan], autoSwitch: { enabled: true, order: ['keyk'], payPerUse: true } }), false);
});

test('TIA-4: a start on a plan key below Hands off is not held as paid; a metered key still is', () => {
  const tool = { name: 'start_session', level: 'L1' };
  const tia = { level: 'work', allowed: ['keyk', 'meter'] };
  const on = (p) => ({ account: { name: p.name, kind: p.kind, paid: paidName(p.name, { profiles: [p] }), allowed: true } });
  const d = decideLevel(tool, {}, on(plan), tia);
  assert.equal(d.level, 'L1', JSON.stringify(d));
  assert.equal(decideLevel(tool, {}, on(metered), tia).level, 'L2');
  assert.equal(decideLevel({ name: 'switch_account', level: 'L2' }, {}, { ...on(plan), mine: true }, tia).level, 'L1');
});

test('TIA-4: Auto mode with a plan key in its order names only the providers billed by use', () => {
  const accounts = { profiles: [plan, metered], autoSwitch: { enabled: true, order: ['keyk', 'meter'] } };
  const n = paidNotice('x', { cap: null, runsOn: 'auto' }, accounts);
  assert.match(n.text, /Metered key/);
  assert.doesNotMatch(n.text, /Key K/);
});

test('TIA-4: a card about a plan key in the order says nothing of money', async () => {
  const act = ACTS['auto-order'];
  assert.ok(act, 'the act that puts a provider in the order');
  const ops = { accounts: async () => ({ profiles: [plan, metered], autoSwitch: { order: ['meter'] } }) };
  const b = await act.before(ops, { item: 'keyk' });
  assert.equal(b.paid, false);
  assert.doesNotMatch(act.cardLines({ item: 'keyk' }, b).join(' '), /paid|cap/);
  assert.equal((await act.before(ops, { item: 'meter' })).paid, true);
});
