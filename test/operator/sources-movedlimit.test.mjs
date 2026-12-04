// TIAACTS-3: a session moved to another provider still shows the old provider's limit line on its screen until it
// writes more. That line is no limit of the provider it is on now: no limit item until it meets one again. A limit
// the run record states, or one the new provider is marked at since the move, is still a limit. Made-up providers in a
// temporary home.
import assert from 'node:assert/strict';
import test from 'node:test';
import { sandbox } from '../server/helpers.mjs';

const box = sandbox('operator-movedlimit');
test.after(() => box.cleanup());

const P = await import('../../src/profiles.mjs');
const { saveConfig } = await import('../../src/config.mjs');
const { noteMove } = await import('../../src/movelog.mjs');
const { markLimited } = await import('../../src/autoswitch.mjs');
const { defaultSources } = await import('../../src/operator/sources.mjs');

const OLD_LINE = { text: 'Usage limit reached · set to continue automatically at 8:45pm', resets: '' };

test('TIAACTS-3: the old limit line on the screen after a move is no limit of the new provider', async () => {
  P.writeProfile('plana', { label: 'Plan A' });
  P.writeProfile('planb', { label: 'Plan B' });
  P.writeProfile('keyk', { label: 'Key K' });
  saveConfig({ projectsDir: box.home, autoSwitch: { enabled: false, order: ['plana', 'planb', 'keyk'] } });
  const now = Date.now();
  markLimited('plana', { until: now + 3600_000, text: "You've hit your 5-hour limit" }, now - 120_000);
  noteMove({ session: 'shop', from: 'plana', to: 'planb', at: now - 60_000 });
  const card = { name: 'shop', kind: 'claude', tool: 'claude', cwd: box.home, profile: { name: 'planb', label: 'Plan B' }, status: 'waiting', statusAt: now - 55_000, canSwitch: true, limit: OLD_LINE, limitAt: now - 50_000 };
  const profiles = [{ name: 'plana', label: 'Plan A' }, { name: 'planb', label: 'Plan B' }, { name: 'keyk', label: 'Key K' }];
  const ctx = { state: async () => ({ sessions: [card], profiles }), config: () => ({ projectsDir: box.home, server: {} }) };
  const src = defaultSources(ctx, { port: () => null });
  let [s] = await src.sources.sessions();
  assert.equal(s.provider, 'planb');
  assert.equal(s.limit, null, 'Plan A\'s old line is not a limit of Plan B');

  // The new provider meets a limit of its own after the move: that is a limit again.
  markLimited('planb', { until: now + 3600_000, text: "You've hit your 5-hour limit" }, now - 10_000);
  [s] = await src.sources.sessions();
  assert.ok(s.limit, 'Plan B marked at its limit since the move');
});

test('TIAACTS-3: a limit the run record states after a move stays a limit', async () => {
  const now = Date.now();
  noteMove({ session: 'shop2', from: 'plana', to: 'keyk', at: now - 60_000 });
  const card = { name: 'shop2', kind: 'claude', tool: 'claude', cwd: box.home, profile: { name: 'keyk', label: 'Key K' }, status: 'waiting', statusAt: now - 20_000, canSwitch: true, limit: OLD_LINE, runLimit: { at: now - 20_000, text: "You're out of usage credits" } };
  const ctx = { state: async () => ({ sessions: [card], profiles: [{ name: 'keyk', label: 'Key K' }] }), config: () => ({ projectsDir: box.home, server: {} }) };
  const [s] = await defaultSources(ctx, { port: () => null }).sources.sessions();
  assert.equal(s.limit?.source, 'hook');
});

test('TIAACTS-3: a screen limit line of a session that was never moved is still told', async () => {
  const now = Date.now();
  const card = { name: 'never', kind: 'claude', tool: 'claude', cwd: box.home, profile: { name: 'keyk', label: 'Key K' }, status: 'waiting', statusAt: now - 20_000, canSwitch: true, limit: OLD_LINE, limitAt: now - 20_000 };
  const ctx = { state: async () => ({ sessions: [card], profiles: [{ name: 'keyk', label: 'Key K' }] }), config: () => ({ projectsDir: box.home, server: {} }) };
  const [s] = await defaultSources(ctx, { port: () => null }).sources.sessions();
  assert.equal(s.limit?.source, 'screen');
});

test('TIAACTS-14: the limit menu of the screen is no quote of the limit: the provider\'s own limit line is told', async () => {
  const now = Date.now();
  markLimited('planb', { until: now + 3600_000, text: "You've hit your 5-hour limit · resets 3:04am (UTC)" }, now - 30_000);
  const card = { name: 'shop3', kind: 'claude', tool: 'claude', cwd: box.home, profile: { name: 'planb', label: 'Plan B' }, status: 'waiting', statusAt: now - 20_000, canSwitch: true, limit: { text: 'Stop and wait for limit to reset', resets: '' }, limitAt: now - 20_000 };
  saveConfig({ projectsDir: box.home, autoSwitch: { enabled: false, order: ['plana', 'planb', 'keyk'] }, assistant: { enabled: true }, operator: { acts: true, rules: { limit: true } } });
  const ctx = { state: async () => ({ sessions: [card], profiles: [{ name: 'planb', label: 'Plan B' }, { name: 'keyk', label: 'Key K' }] }), config: () => ({ projectsDir: box.home, server: {}, assistant: { enabled: true }, operator: { acts: true, rules: { limit: true } } }) };
  let [s] = await defaultSources(ctx, { port: () => null }).sources.sessions();
  assert.equal(s.limit.text, "You've hit your 5-hour limit · resets 3:04am (UTC)");
  assert.equal(s.limitRuleOn, true);
  P.writeProfile('keyk', { label: 'Key K' });
  const none = { ...card, name: 'shop4', profile: { name: 'keyk', label: 'Key K' } };
  [s] = await defaultSources({ ...ctx, state: async () => ({ sessions: [none], profiles: [{ name: 'keyk' }] }) }, { port: () => null }).sources.sessions();
  assert.equal(s.limit.text, '', 'no line of its own known: no menu option quoted');
});
