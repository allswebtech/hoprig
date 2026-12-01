// The account an Auto session starts as, where Hoprig chooses: the choice with the real figures; with My order exactly
// the first subscription of the order that is free. Made-up providers only.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hoprig-router-identity-'));
process.env.HOPRIG_CONFIG_DIR = path.join(tmp, 'config');
process.env.HOPRIG_STATE_DIR = path.join(tmp, 'state');
process.env.CLAUDE_CONFIG_DIR = path.join(tmp, 'claude');
delete process.env.HOPRIG_PROFILES_DIR;
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

const P = await import('../src/profiles.mjs');
const A = await import('../src/autoswitch.mjs');
const C = await import('../src/config.mjs');
const R = await import('../src/router.mjs');
const S = await import('../src/routerstate.mjs');
const L = await import('../src/launch.mjs');
const { autoMode } = await import('../src/router/facts.mjs');

const tail = (n) => ['sk', 'ant', 'oat01', n].join('-'); // a made-up sign-in token, built so that no source line looks like a key
P.writeProfile('plan-a', { label: 'Plan A', env: { CLAUDE_CODE_OAUTH_TOKEN: tail('aaaaaaaaaaaaaaaaaaaa') } });
P.writeProfile('plan-b', { label: 'Plan B', env: { CLAUDE_CODE_OAUTH_TOKEN: tail('bbbbbbbbbbbbbbbbbbbb') } });
A.setAutoSwitch({ enabled: true, order: ['plan-a', 'plan-b'] });
const setMode = (mode) => C.saveConfig({ autoSwitch: { ...C.loadConfig().autoSwitch, mode } });
const seen = (name, five) => S.saveProfileUsage(name, { at: Date.now(), fiveHour: { pct: 100 - five, resetsAt: Date.now() + 3 * 3600_000 } });
const who = (o) => R.autoIdentityChosen(['plan-a', 'plan-b'], P.listProfiles(), A.limitedProfiles(), [], o)?.name;

test('My order: the first subscription of the order, whatever the figures say', () => {
  setMode('order');
  seen('plan-a', 15); seen('plan-b', 95);
  assert.equal(who(), 'plan-a');
});

test('Hoprig chooses: the plan with the most room; a tie goes to the order; no figures go to the order; a limit leaves a plan out', () => {
  setMode('chooses');
  seen('plan-a', 15); seen('plan-b', 95);
  assert.equal(who(), 'plan-b', '15% left against 95%: the room decides');
  seen('plan-a', 90); seen('plan-b', 95);
  assert.equal(who(), 'plan-a', 'within 10 points: his order');
  fs.rmSync(path.join(tmp, 'state', 'usage.json'), { force: true });
  assert.equal(who(), 'plan-a', 'no figures at all: his order');
  seen('plan-b', 95);
  A.markLimited('plan-a', { until: Date.now() + 3600_000 });
  assert.equal(who(), 'plan-b', 'the first is at its limit');
  A.clearLimited('plan-a');
});

test('the launcher: where Hoprig chooses a session never goes back to the first at a reply end, a limit still moves it', () => {
  setMode('order');
  seen('plan-a', 90); seen('plan-b', 95);
  A.markLimited('plan-a', { until: Date.now() + 3600_000 });
  assert.equal(L.autoMove('plan-b', 'return'), null, 'plan-a is at its limit: nothing to go back to');
  A.clearLimited('plan-a');
  assert.equal(L.autoMove('plan-b', 'return'), 'plan-a', 'My order: back to the first at a reply end');
  setMode('chooses');
  assert.equal(L.autoMove('plan-b', 'return'), null, 'Hoprig chooses: it stays');
  A.markLimited('plan-b', { until: Date.now() + 3600_000 });
  assert.equal(L.autoMove('plan-b', 'limit'), 'plan-a', 'at a limit it moves');
  A.clearLimited('plan-b');
  setMode('order');
});

test('the mode is the one the Providers page saves: chooses is Hoprig chooses; unset follows the order; no mode is My order with an order', () => {
  C.saveConfig({ autoSwitch: { enabled: true, order: ['plan-a', 'plan-b'], mode: 'chooses' } });
  assert.equal(autoMode(), 'choose');
  C.saveConfig({ autoSwitch: { enabled: true, order: ['plan-a', 'plan-b'], mode: 'order' } });
  assert.equal(autoMode(), 'order');
  C.saveConfig({ autoSwitch: { enabled: true, order: ['plan-a', 'plan-b'] } });
  assert.equal(autoMode(), 'order', 'a computer with an order and no mode keeps its order');
  C.saveConfig({ autoSwitch: { enabled: true, order: [] } });
  assert.equal(autoMode(), 'choose', 'no order and no mode: Hoprig chooses');
  C.saveConfig({ autoSwitch: { enabled: true, order: ['plan-a', 'plan-b'], mode: 'choose' } });
  assert.equal(autoMode(), 'order', 'the old spelling is no mode');
  setMode('order');
});

test('Hoprig chooses: a provider below the kind of work is no choice while a Claude plan is not at its limit', () => {
  P.writeProfile('plan-c', { label: 'Plan C', models: 'claude-opus*=claude-haiku-5', env: { ANTHROPIC_BASE_URL: 'http://127.0.0.1:9/gw/', ANTHROPIC_AUTH_TOKEN: 'made-up-token' } });
  try {
    seen('plan-a', 8); // 8% left: under the room a new piece of work needs
    const pick = (o) => R.autoIdentityChosen(['plan-a', 'plan-c'], P.listProfiles(), {}, [], { mode: 'choose', model: 'claude-opus-5-5', ...o })?.name;
    assert.equal(pick(), 'plan-a', 'no line says a lower model is used, and Plan A is not at its limit');
  } finally {
    P.deleteProfile('plan-c');
  }
});
