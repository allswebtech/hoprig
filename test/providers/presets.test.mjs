// The ready providers (src/providers/presets.json) and what reads them (presets.mjs): five rows as data, each marked
// as not yet proven live; the model is chosen from the provider's own list by the preference list, never fixed in code;
// how a key is billed comes from the row, and a row that leaves it to the person needs the person's word.
import assert from 'node:assert/strict';
import test from 'node:test';
import { billingFor, getPreset, pickModels, presets, publicPresets } from '../../src/providers/presets.mjs';

test('five rows, in the order the page shows them, the four direct ones with an https address', () => {
  assert.deepEqual(presets().map((p) => p.id), ['kimi', 'glm', 'deepseek', 'minimax', 'openai']);
  for (const p of presets().filter((x) => x.id !== 'openai')) {
    assert.match(p.address, /^https:\/\/[a-z0-9.-]+(\/[a-z0-9/-]*)?$/, p.id);
    assert.ok(['bearer', 'x'].includes(p.auth), `${p.id}: how the key is sent`);
    assert.ok(p.models.length > 0, `${p.id}: a model preference list`);
    assert.match(p.keyPage, /^https:\/\//, p.id);
  }
  assert.equal(getPreset('openai').via, 'gateway', 'OpenAI goes through the gateway: it has no address of its own');
  assert.equal(getPreset('openai').address, undefined);
});

test('every address and model name is marked as not proven live, until a person proves it with Test', () => {
  for (const p of presets()) assert.equal(p.provenLive, false, p.id);
});

test('billing: a plan, per use, or the person chooses (GLM and MiniMax)', () => {
  assert.equal(getPreset('kimi').billing, 'plan');
  assert.equal(getPreset('deepseek').billing, 'metered');
  assert.equal(getPreset('openai').billing, 'metered');
  assert.equal(getPreset('glm').billing, 'choose');
  assert.equal(getPreset('minimax').billing, 'choose');
});

test('billingFor: a fixed row ignores what is sent; a row that asks needs one of the two words', () => {
  assert.equal(billingFor(getPreset('deepseek'), 'plan'), 'metered', 'a page cannot turn a per-use row into a plan');
  assert.equal(billingFor(getPreset('kimi'), 'metered'), 'plan');
  assert.equal(billingFor(getPreset('glm'), 'plan'), 'plan');
  assert.equal(billingFor(getPreset('minimax'), 'metered'), 'metered');
  for (const bad of [undefined, '', 'free', 'Plan ', null, 3]) {
    assert.throws(() => billingFor(getPreset('glm'), bad), (e) => e.status === 400 && /coding plan or billed per use/i.test(e.message), String(bad));
  }
});

test('pickModels: the first preference that matches the provider list, else the row default; a small one the same way', () => {
  const p = { models: ['big-*', 'big-1'], smallModels: ['tiny-*'], address: 'https://x.example.com' };
  const list = [{ id: 'tiny-a' }, { id: 'big-2' }, { id: 'other' }];
  assert.deepEqual(pickModels(p, list), { model: 'big-2', smallModel: 'tiny-a' });
  // no list at all, or nothing matches: the first literal name of the preference list
  assert.deepEqual(pickModels(p, null), { model: 'big-1', smallModel: '' });
  assert.deepEqual(pickModels(p, [{ id: 'other' }]), { model: 'big-1', smallModel: '' });
  // a name that is not a safe model id never comes out
  assert.deepEqual(pickModels({ models: ['x'] }, [{ id: '-rm' }]).model, 'x');
});

test('the page gets the rows without anything that is only for the server, and the key is never part of a row', () => {
  const rows = publicPresets();
  assert.equal(rows.length, 5);
  for (const r of rows) {
    for (const k of Object.keys(r)) assert.ok(['address', 'billing', 'id', 'keyPage', 'label', 'provenLive', 'via', 'line'].includes(k), k);
    assert.ok(r.id && r.label);
    assert.ok(!JSON.stringify(r).match(/sk-|key=|token/i));
  }
});

test('hoprig add: the rows are numbered from 7, the four with an address become a provider file, OpenAI says where it is added', async () => {
  const { presetRows, presetProfile } = await import('../../src/providers/presets.mjs');
  assert.deepEqual(presetRows().map((r) => [r.n, r.preset.id]), [['7', 'kimi'], ['8', 'glm'], ['9', 'deepseek'], ['10', 'minimax'], ['11', 'openai']]);
  const made = presetProfile(getPreset('deepseek'), 'made-up-key-0123456789', 'metered');
  assert.deepEqual(made, {
    label: 'DeepSeek', billing: 'metered', models: '*=deepseek-chat',
    env: { ANTHROPIC_BASE_URL: 'https://api.deepseek.com/anthropic', ANTHROPIC_AUTH_TOKEN: 'made-up-key-0123456789', ANTHROPIC_MODEL: 'deepseek-chat' },
  });
  assert.throws(() => presetProfile(getPreset('glm'), 'made-up-key-0123456789', undefined), (e) => e.status === 400);
  assert.equal(presetProfile(getPreset('glm'), 'made-up-key-0123456789', 'plan').billing, 'plan');
  assert.throws(() => presetProfile(getPreset('openai'), 'made-up-key-0123456789', 'metered'), /gateway/);
});

test('hoprig add reads the rows and writes the BILLING line (the prompts are pinned by their source)', async () => {
  const { readFileSync } = await import('node:fs');
  const src = readFileSync(new URL('../../src/menu.mjs', import.meta.url), 'utf8');
  assert.match(src, /for \(const \{ n, preset \} of presetRows\(\)\) out\(/);
  assert.match(src, /writeProfile\(name, \{ label: label \|\| defaultLabel, prerun, models, billing, signin, env \}\)/);
  assert.match(src, /Is it a coding plan \(p\) or billed per use \(u\)\?/);
});
