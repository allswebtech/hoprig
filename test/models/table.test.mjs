// The one table (src/models/kinds.json): Sonnet runs and records, Opus writes and reviews code, Fable thinks; Fable
// falls to Opus where the provider has none; a step up never goes down; the words the lead is given stay short.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { sandbox } from '../server/helpers.mjs';

const box = sandbox('table');
test.after(() => box.cleanup());
const { KINDS, TIERS, agentsFor, costLine, kindUp, leadWords, pickTiers } = await import('../../src/models/tiers.mjs');

const list = (...ids) => ({ models: ids.map((id) => ({ id, label: '' })) });

test('the table: runner on Sonnet at low, coder on Opus at medium, thinker on Fable at high; no dead setting', () => {
  assert.deepEqual(TIERS, ['fast', 'strong', 'strongest', 'top']);
  assert.deepEqual(KINDS.kinds.map((k) => [k.id, k.tier, k.effort]), [['runner', 'strong', 'low'], ['coder', 'strongest', 'medium'], ['thinker', 'top', 'high']]);
  assert.deepEqual(KINDS.names, { fast: 'Haiku', strong: 'Sonnet', strongest: 'Opus', top: 'Fable' });
  assert.ok(!('highest' in KINDS), 'nothing reads the highest effort: it is gone from the table');
});

test('Fable is picked as the top tier where the list has it, and Opus stays the strongest', () => {
  const t = pickTiers(list('claude-haiku-5-5', 'claude-sonnet-5-5', 'claude-opus-5-5', 'claude-fable-5'));
  assert.deepEqual([t.fast, t.strong, t.strongest, t.top, t.fell], ['claude-haiku-5-5', 'claude-sonnet-5-5', 'claude-opus-5-5', 'claude-fable-5', []]);
  const a = agentsFor(t);
  assert.deepEqual(Object.values(a).map((x) => [x.model, x.effort]), [['claude-sonnet-5-5', 'low'], ['claude-opus-5-5', 'medium'], ['claude-fable-5', 'high']]);
});

test('where the list has no Fable, top is the strongest model and the line says so in words', () => {
  const t = pickTiers(list('haiku', 'sonnet', 'opus'));
  assert.equal(t.top, 'opus');
  assert.deepEqual(t.fell, [{ tier: 'top', to: 'strongest' }]);
  assert.equal(costLine(t), 'Running and recording: Sonnet, low effort\nWriting and reviewing code: Opus, medium effort\nHard thinking: Opus, high effort (Fable is not served here)');
});

test('where the profile maps Fable to another model, top is that model even when Fable is listed', () => {
  const t = pickTiers(list('claude-sonnet-5-5', 'claude-opus-5-5', 'claude-fable-5'), { models: 'claude-fable-*=claude-opus-5-5', env: {} });
  assert.equal(t.top, 'claude-opus-5-5');
  assert.ok(t.fell.some((f) => f.tier === 'top' && f.to === 'strongest'));
  const other = pickTiers(list('claude-sonnet-5-5', 'claude-opus-5-5', 'claude-fable-5'), { models: 'claude-haiku-*=x-1', env: {} });
  assert.equal(other.top, 'claude-fable-5', 'a map of another family leaves Fable alone');
});

test('a list with Fable and no Opus: the coder goes up to Fable, never down', () => {
  const t = pickTiers(list('claude-sonnet-5-5', 'claude-fable-5'));
  assert.deepEqual([t.strongest, t.top], ['claude-fable-5', 'claude-fable-5']);
  assert.deepEqual(t.fell, [{ tier: 'fast', to: 'strong' }, { tier: 'strongest', to: 'top' }]);
});

test('the lead words: the three rules, no work text twice, no dead line, under 1,700 characters', () => {
  for (const ids of [['haiku', 'sonnet', 'opus'], ['claude-haiku-5-5', 'claude-sonnet-5-5', 'claude-opus-5-5', 'claude-fable-5']]) {
    const w = leadWords(pickTiers(list(...ids)));
    assert.ok(w.length <= 1700, `${w.length} characters`);
    assert.match(w, /fewer than about 5 tool calls: do it yourself only when its helper's model is not stronger than yours/);
    assert.match(w, /hoprig-runner \([^)]+\), hoprig-coder \([^)]+\), hoprig-thinker \([^)]+\)/, 'each helper\'s model is named once, for the comparison');
    assert.match(w, /Independent parts: hand them over in one message/);
    assert.match(w, /failed its check: give the retry to the next helper up \(hoprig-runner, hoprig-coder, hoprig-thinker\), never a lower one/);
    assert.doesNotMatch(w, /highest effort/);
    for (const k of KINDS.kinds) assert.ok(!w.includes(k.work), `${k.id}: the helper's own description carries its work`);
  }
});

test('kindUp: one kind up, never down; at the top the same model one effort higher', () => {
  const t = pickTiers(list('claude-sonnet-5-5', 'claude-opus-5-5', 'claude-fable-5'));
  assert.deepEqual(kindUp('runner', t), { id: 'coder', tier: 'strongest', model: 'claude-opus-5-5', effort: 'medium', stepped: 'kind' });
  assert.deepEqual(kindUp('coder', t), { id: 'thinker', tier: 'top', model: 'claude-fable-5', effort: 'high', stepped: 'kind' });
  assert.deepEqual(kindUp('thinker', t), { id: 'thinker', tier: 'top', model: 'claude-fable-5', effort: 'xhigh', stepped: 'effort' });
  assert.equal(kindUp('thinker', t, 'xhigh').effort, 'max');
  assert.equal(kindUp('thinker', t, 'max').stepped, null, 'nothing is higher: it says so');
  const noFable = pickTiers(list('sonnet', 'opus'));
  assert.deepEqual(kindUp('coder', noFable), { id: 'thinker', tier: 'top', model: 'opus', effort: 'high', stepped: 'kind' }, 'Opus at high is the next step where Fable is not served');
  const one = pickTiers(list('sonnet'));
  assert.deepEqual(kindUp('runner', one), { id: 'coder', tier: 'strongest', model: 'sonnet', effort: 'medium', stepped: 'kind' }, 'a one-model provider: the same model, the next kind\'s higher effort');
  assert.deepEqual(kindUp('thinker', one, 'max'), { id: 'thinker', tier: 'top', model: 'sonnet', effort: 'max', stepped: null });
  assert.equal(kindUp('nothing', t), null);
});

test('the rules template names the same split as the table', () => {
  const text = fs.readFileSync(new URL('../../templates/working-rules.md', import.meta.url), 'utf8');
  for (const k of KINDS.kinds) {
    const line = text.split('\n').find((l) => l.includes(`${KINDS.names[k.tier]}, ${k.effort} effort`));
    assert.ok(line, `${k.id}: a line names ${KINDS.names[k.tier]} at ${k.effort}`);
  }
  assert.doesNotMatch(text, /strongest model|strong model|fast model/, 'no old tier words');
});
