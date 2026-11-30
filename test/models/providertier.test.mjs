// The tier a provider really serves for a kind of work (design E, E7): the model it would send for the kind's model, by
// its own map (MODELS) and its last "Check this provider" (a name it refused is not served), and for a model of another
// company the tier of src/models/othertiers.json; a model not in that file is below every Claude tier.
import assert from 'node:assert/strict';
import test from 'node:test';
import { OTHER_TIERS, otherTierOf, servedTier } from '../../src/models/tiers.mjs';

const prof = (models = '') => ({ name: 'p', kind: 'api', models, env: {} });

test('a Claude model by its family; the map of the provider decides what it really sends', () => {
  assert.deepEqual(servedTier('claude-fable-5', prof()), { tier: 'top', model: 'claude-fable-5' });
  assert.deepEqual(servedTier('claude-fable-5', prof('claude-fable-*=claude-opus-5-5')), { tier: 'strongest', model: 'claude-opus-5-5' }, 'Fable mapped to Opus serves Opus');
  assert.deepEqual(servedTier('opus', prof()), { tier: 'strongest', model: 'opus' });
});

test('a model of another company: its tier from the file, else below every Claude tier (null)', () => {
  const table = { models: [{ match: 'kimi-k9*', tier: 'strong', source: 'test' }] };
  assert.equal(otherTierOf('kimi-k9-preview', table), 'strong');
  assert.equal(otherTierOf('glm-9', table), null);
  assert.deepEqual(servedTier('claude-sonnet-5-5', prof('claude-*=kimi-k9-preview'), { other: table }), { tier: 'strong', model: 'kimi-k9-preview' });
  assert.equal(servedTier('claude-opus-5-5', prof('claude-*=glm-9'), { other: table }), null);
});

test('the shipped file: every entry names a match, a known tier and its source; it may be empty (nothing claimed is taken as fact)', () => {
  assert.ok(Array.isArray(OTHER_TIERS.models));
  assert.match(OTHER_TIERS.about, /company/);
  for (const m of OTHER_TIERS.models) {
    assert.equal(typeof m.match, 'string');
    assert.ok(['fast', 'strong', 'strongest', 'top'].includes(m.tier), m.match);
    assert.ok(m.source, m.match);
  }
});

test('the last check: a name the endpoint refused is not served; served or not told keeps the tier', () => {
  const refused = { rows: [{ asks: 'claude-opus-5-5', also: ['claude-opus-5-5', 'opus'], sends: 'claude-opus-5-5', verdict: 'refused' }] };
  assert.equal(servedTier('claude-opus-5-5', prof(), { check: refused }), null);
  assert.equal(servedTier('opus', prof(), { check: refused }), null, 'by the names it also stands for');
  const served = { rows: [{ asks: 'claude-opus-5-5', also: ['claude-opus-5-5'], sends: 'claude-opus-5-5', verdict: 'served' }] };
  assert.equal(servedTier('claude-opus-5-5', prof(), { check: served }).tier, 'strongest');
  const untold = { rows: [{ asks: 'claude-opus-5-5', also: [], sends: 'claude-opus-5-5', verdict: 'untold' }] };
  assert.equal(servedTier('claude-opus-5-5', prof(), { check: untold }).tier, 'strongest');
});
