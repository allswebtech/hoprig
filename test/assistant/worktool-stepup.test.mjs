// manage_work start of a task whose last run the owner sent back: her card offers one kind of the model table up and
// says so before his tap ("Last time Sonnet's run was sent back; this one runs on Opus"); never a lower model than the
// kind she names; a model or effort the owner named wins as for any start.
import assert from 'node:assert/strict';
import test from 'node:test';
import { AuditLog } from '../../src/assistant/audit.mjs';
import { CardStore } from '../../src/assistant/cards.mjs';
import { createAssistantCore } from '../../src/assistant/core.mjs';
import { JobStore } from '../../src/assistant/jobs.mjs';
import { Skills } from '../../src/assistant/skills.mjs';
import { choiceAfterBack } from '../../src/assistant/worktool.mjs';
import { AFTER_RUN } from '../../src/work/model.mjs';
import { workCardWords } from '../../web/tiaactivity.js';
import { FakeOps, baseState } from './fake-dashboard.mjs';

const FULL = ['claude-haiku-5-5', 'claude-sonnet-5-5', 'claude-opus-5-5'];
const TASK = 'fix-the-cart-total';

function setup({ models = FULL, last = { model: 'claude-sonnet-5-5', effort: 'low' }, sentBack = true } = {}) {
  const state = baseState();
  state.assistant = { ...state.assistant, enabled: true, level: 'work' };
  const x = state.work.items.find((i) => i.id === TASK);
  if (sentBack) x.work = { brief: `Fix the cart total${AFTER_RUN}The discount is still ignored.` };
  if (last) {
    state.work.runs.unshift({ ...state.work.runs[0], id: '20261118-090000-00000009', item: TASK, title: 'Fix the cart total', project: 'shop', state: 'done', ...last });
  }
  const ops = new FakeOps(state);
  const plan = ops.workPlan.bind(ops);
  ops.workPlan = async (a) => ({ ...(await plan(a)), models });
  const core = createAssistantCore({
    ops, now: Date.now, cards: new CardStore({ now: Date.now }), audit: new AuditLog({ file: null, now: Date.now }),
    jobs: new JobStore({ dir: null, now: Date.now }), skills: new Skills({ dirs: [] }),
  });
  const call = (args) => core.call('manage_work', args, { conversation: 'k1' });
  return { core, call };
}
const START = { action: 'start', task: TASK, brief: 'Make the cart total use the discount code. Done: the cart tests pass. Do not push.' };
const card = (core) => core.cards.pending().at(-1);

test('a sent-back run of Sonnet: the start runs on Opus, and the card says so before the tap', async () => {
  const { call, core } = setup();
  await call({ action: 'list' });
  const r = await call({ ...START, kind: 'mechanical' });
  assert.equal(r.isError, false, r.text);
  const lines = card(core).lines.join('\n');
  assert.ok(lines.includes('model: claude-opus-5-5; effort: medium'), lines);
  assert.ok(lines.includes('Last time Sonnet\'s run was sent back; this one runs on Opus'), lines);
  // The page's own words of the card (web/tiaactivity.js) carry the same sentence.
  const words = workCardWords(card(core).view, { action: 'start', account: 'sub' }, { provider: (n) => n, on: '' });
  assert.ok(words.notes.includes('Last time Sonnet\'s run was sent back; this one runs on Opus.'), words.notes.join('\n'));
});

test('a sent-back run of Opus at medium: Fable where the list has it, else Opus at high', async () => {
  for (const [models, want, said] of [
    [[...FULL, 'claude-fable-5'], 'model: claude-fable-5; effort: high', 'this one runs on Fable'],
    [FULL, 'model: claude-opus-5-5; effort: high', 'this one runs on Opus at high'],
  ]) {
    const { call, core } = setup({ models, last: { model: 'claude-opus-5-5', effort: 'medium' } });
    await call({ action: 'list' });
    const r = await call({ ...START, kind: 'code' });
    assert.equal(r.isError, false, r.text);
    const lines = card(core).lines.join('\n');
    assert.ok(lines.includes(want) && lines.includes(said), lines);
  }
});

test('never below the kind she names, and the owner\'s own model wins', async () => {
  // Her kind is above the step: hers stays.
  const a = setup({ models: [...FULL, 'claude-fable-5'], last: { model: 'claude-haiku-5-5', effort: 'low' } });
  await a.call({ action: 'list' });
  await a.call({ ...START, kind: 'unknown_cause' });
  assert.ok(card(a.core).lines.join('\n').includes('model: claude-fable-5; effort: high'));
  // He named the model: no step, no line.
  const b = setup();
  await b.call({ action: 'list' });
  await b.call({ ...START, kind: 'mechanical', model: 'claude-sonnet-5-5' });
  const lines = card(b.core).lines.join('\n');
  assert.ok(lines.includes('model: claude-sonnet-5-5; effort: low') && !lines.includes('Last time'), lines);
  // A task not sent back: as before.
  const c = setup({ sentBack: false });
  await c.call({ action: 'list' });
  await c.call({ ...START, kind: 'mechanical' });
  assert.ok(card(c.core).lines.join('\n').includes('model: claude-sonnet-5-5; effort: low'));
  assert.ok(!card(c.core).lines.join('\n').includes('Last time'));
});

test('choiceAfterBack: nothing higher is said as such; a run whose model names no family is not stepped; none recorded is said', () => {
  const pick = { model: 'claude-opus-5-5', effort: 'high' };
  const r = choiceAfterBack(pick, { model: 'claude-opus-5-5', effort: 'max' }, FULL);
  assert.deepEqual([r.model, r.effort], ['claude-opus-5-5', 'max']);
  assert.match(r.words, /nothing higher is served here, so this one runs on Opus at max again/);
  assert.equal(choiceAfterBack(pick, { model: 'my-own-model', effort: 'low' }, FULL), null);
  // No model recorded: from the kind's own tier, and the card says why there is no step.
  assert.deepEqual(choiceAfterBack(pick, { model: null, effort: null }, FULL), { model: 'claude-opus-5-5', effort: 'high', words: 'The last run\'s model is not known: this one runs on Opus at high' });
  assert.deepEqual(choiceAfterBack(pick, { model: null, effort: 'max' }, FULL), { model: 'claude-opus-5-5', effort: 'max', words: 'The last run\'s model is not known: this one runs on Opus at max' }, 'its recorded effort is kept');
});

test('a provider with nothing as high as the kind: the card says the lower model before the tap', async () => {
  const { call, core } = setup({ models: ['claude-haiku-5-5', 'claude-sonnet-5-5'], sentBack: false });
  await call({ action: 'list' });
  const r = await call({ ...START, kind: 'code' });
  assert.equal(r.isError, false, r.text);
  const lines = card(core).lines.join('\n');
  assert.ok(lines.includes('model: claude-sonnet-5-5; effort: medium') && lines.includes('Opus is not served here: this runs on Sonnet at medium'), lines);
  const words = workCardWords(card(core).view, { action: 'start', account: 'sub' }, { provider: (n) => n, on: '' });
  assert.ok(words.notes.includes('Opus is not served here: this runs on Sonnet at medium.'), words.notes.join('\n'));
});

test('a run sent back on a model this provider does not serve: the card says the lower one', () => {
  const r = choiceAfterBack({ model: 'claude-opus-5-5', effort: 'high' }, { model: 'claude-fable-5', effort: 'high' }, FULL);
  assert.equal(r.words, 'Last time Fable\'s run was sent back; Fable is not served here, so this one runs on Opus at xhigh');
});
