// The order Auto mode starts with (web/lib.js startOrder): Claude sign-ins, then keys on a plan, then gateways and other
// providers, then keys billed per use (only when allowed). A provider whose file says nothing about billing sits where
// it always did, among the gateways.
import assert from 'node:assert/strict';
import test from 'node:test';

const { startOrder, costWords } = await import('../../web/lib.js');

const accts = [
  { name: 'metered', kind: 'api', paid: true, billing: 'metered' },
  { name: 'gateway', kind: 'api', paid: false, billing: '' },
  { name: 'max', kind: 'subscription' },
  { name: 'plan', kind: 'api', paid: false, billing: 'plan' },
  { name: 'old', kind: 'api', paid: false },
  { name: 'login', kind: 'login' },
];

test('plan keys come after the sign-ins and before the gateways; per-use keys last, only when allowed', () => {
  assert.deepEqual(startOrder(accts), ['max', 'login', 'plan', 'gateway', 'old']);
  assert.deepEqual(startOrder(accts, true), ['max', 'login', 'plan', 'gateway', 'old', 'metered']);
});

test('a key billed per use by its BILLING line is paid in words as well', () => {
  assert.match(costWords({ kind: 'api', paid: true, billing: 'metered' }), /costs money per use/);
  assert.equal(costWords({ kind: 'api', paid: false, billing: 'plan' }), '');
});
