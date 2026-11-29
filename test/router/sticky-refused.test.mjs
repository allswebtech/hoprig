// His rule (first provider first; at its limit the next; back to the first when its limit is over, at the next turn
// start; both at their limit, the next) with a refused sign-in in the order: the refused provider is skipped like one at
// its limit, in the router's own choice (pickFor) fed by the list every chooser reads (unavailableProfiles).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hoprig-sticky-refused-'));
process.env.HOPRIG_CONFIG_DIR = path.join(tmp, 'config');
process.env.HOPRIG_STATE_DIR = path.join(tmp, 'state');
process.env.CLAUDE_CONFIG_DIR = path.join(tmp, 'claude');
delete process.env.HOPRIG_PROFILES_DIR;
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

const A = await import('../../src/autoswitch.mjs');
const S = await import('../../src/routerstate.mjs');
const R = await import('../../src/router.mjs');

const profiles = [{ name: 'plan-a', kind: 'login' }, { name: 'plan-b', kind: 'login' }, { name: 'gateway-g', kind: 'api' }];
const order = profiles.map((p) => p.name);
const at = (identity, current, turnStart) => R.pickFor(order, profiles, profiles.find((p) => p.name === identity), A.unavailableProfiles(), new Set(), {
  mode: 'order', current, turnStart, warm: true, choose: () => null,
});
const who = (c) => c.next?.name || c.handoff || null;

test('his rule with the second plan refused its sign-in: skipped like a limit, back to the first at a turn start', () => {
  S.noteRefused('plan-b', 'sign-in refused');
  assert.equal(A.unavailableProfiles()['plan-b'].reason, 'auth', 'a refused sign-in is in the list every chooser reads');
  assert.equal(A.limitedProfiles()['plan-b'], undefined, 'and is not a limit');
  assert.equal(who(at('plan-a', null, true)), 'plan-a', 'the first provider first');
  A.markLimited('plan-a', { until: Date.now() + 3600_000 });
  assert.equal(who(at('plan-a', 'plan-a', false)), 'gateway-g', 'at its limit the next: the refused plan is skipped');
  A.clearLimited('plan-a');
  assert.equal(who(at('plan-a', 'gateway-g', false)), 'gateway-g', 'inside a loop of tool calls nothing moves back');
  assert.equal(who(at('plan-a', 'gateway-g', true)), 'plan-a', 'back to the first at the next turn start');
});

test('his rule with the first plan refused and the second at its limit: the next one takes it', () => {
  S.clearRefused('plan-b');
  S.noteRefused('plan-a', 'sign-in refused');
  A.markLimited('plan-b', { until: Date.now() + 3600_000 });
  assert.equal(who(at('plan-a', null, true)), 'gateway-g', 'both out of reach: the next of the order');
  assert.equal(who(at('plan-b', 'gateway-g', true)), 'gateway-g');
});
