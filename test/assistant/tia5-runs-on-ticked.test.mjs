// TIA-5: "She never uses one that is not ticked" stays true for her own thinking too. A save that sets "Tia runs on"
// to a provider outside "Providers she may use" is refused in plain words; a choice saved before (or left behind when
// he unticks that provider) is not used: she runs as Automatic picks among the ticked ones, and the page shows
// Automatic, so its Save works.
import assert from 'node:assert/strict';
import test from 'node:test';
import * as tia from '../../src/assistant/tia.mjs';

const { resolveTia, savedTiaChoice } = tia;
const ticksHoldRunsOn = (...a) => {
  assert.equal(typeof tia.ticksHoldRunsOn, 'function', 'no check of "Tia runs on" against her ticks');
  return tia.ticksHoldRunsOn(...a);
};

const sub = { name: 'plana', label: 'Plan A', kind: 'subscription', tools: ['claude'] };
const key = { name: 'keyk', label: 'Key K', kind: 'api', paid: false, tools: ['claude'] };
const acc = { profiles: [sub, key], autoSwitch: { enabled: false, order: [] } };

test('TIA-5: a saved choice outside her ticks is not used; she runs on a ticked one', () => {
  const t = resolveTia({ accounts: ['plana'], runsOn: 'keyk' }, acc);
  assert.equal(t.runsOn, 'plana');
  assert.equal(savedTiaChoice({ accounts: ['plana'], runsOn: 'keyk' }, acc).runsOnSet, null);
  // Ticked: kept as he chose it.
  assert.equal(resolveTia({ accounts: ['plana', 'keyk'], runsOn: 'keyk' }, acc).runsOn, 'keyk');
  assert.equal(savedTiaChoice({ accounts: ['plana', 'keyk'], runsOn: 'keyk' }, acc).runsOnSet, 'keyk');
  // No ticks saved (the default list: his subscriptions and Auto mode): a key is not in it.
  assert.equal(resolveTia({ runsOn: 'keyk' }, acc).runsOn, 'plana');
});

test('TIA-5: a save of "Tia runs on" outside the ticks is refused with the way to tick it', () => {
  assert.match(ticksHoldRunsOn({ accounts: ['plana'], runsOn: 'keyk' }, acc) || '', /^Key K is not ticked under "Providers she may use": tick it there, or choose another provider for "Tia runs on"\.$/);
  // He unticks the provider she runs on, in the same Save: refused the same way.
  assert.match(ticksHoldRunsOn({ accounts: ['plana'], runsOn: 'keyk' }, acc) || '', /Key K/);
  assert.equal(ticksHoldRunsOn({ accounts: ['plana', 'keyk'], runsOn: 'keyk' }, acc), null);
  assert.equal(ticksHoldRunsOn({ accounts: ['plana'], runsOn: null }, acc), null, 'Automatic is always fine');
  // Auto mode is hers only when ticked too.
  const auto = { ...acc, autoSwitch: { enabled: true, order: ['plana'] } };
  assert.match(ticksHoldRunsOn({ accounts: ['plana'], runsOn: 'auto' }, auto) || '', /^Auto mode is not ticked/);
});
