// manage_work start: the kind of work picks its model from the one table (src/models/kinds.json), resolved on the
// provider's own list, so a list of full ids no longer refuses her start (it used to, for a bare alias).
import assert from 'node:assert/strict';
import test from 'node:test';
import { AuditLog } from '../../src/assistant/audit.mjs';
import { CardStore } from '../../src/assistant/cards.mjs';
import { createAssistantCore } from '../../src/assistant/core.mjs';
import { JobStore } from '../../src/assistant/jobs.mjs';
import { Skills } from '../../src/assistant/skills.mjs';
import { KIND_CHOICE } from '../../src/assistant/worktool.mjs';
import { KINDS } from '../../src/models/tiers.mjs';
import { FakeOps, baseState } from './fake-dashboard.mjs';

function setup(models) {
  const state = baseState();
  state.assistant = { ...state.assistant, enabled: true, level: 'work' };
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
const START = { action: 'start', task: 'fix-the-cart-total', brief: 'Make the cart total use the discount code. Done: the cart tests pass. Do not push.' };
const FULL = ['claude-haiku-5-5', 'claude-sonnet-5-5', 'claude-opus-5-5'];
const cardLines = (core) => core.cards.pending().at(-1).lines.join('\n');

test('a list of full ids: the kind still starts, on the id of its table tier', async () => {
  const { call, core } = setup(FULL);
  await call({ action: 'list' });
  for (const [kind, want] of [['mechanical', 'model: claude-sonnet-5-5; effort: low'], ['code', 'model: claude-opus-5-5; effort: medium'], ['unknown_cause', 'model: claude-opus-5-5; effort: high']]) {
    const r = await call({ ...START, kind });
    assert.equal(r.isError, false, `${kind}: ${r.text}`);
    assert.ok(cardLines(core).includes(want), `${kind}: ${cardLines(core)}`);
  }
});

test('hard thinking runs on Fable where the list has it', async () => {
  const { call, core } = setup([...FULL, 'claude-fable-5']);
  await call({ action: 'list' });
  await call({ ...START, kind: 'unknown_cause' });
  assert.ok(cardLines(core).includes('model: claude-fable-5; effort: high'), cardLines(core));
});

test('a bare family name the owner names is the provider\'s when the list has an id of that family', async () => {
  const { call, core } = setup(FULL);
  await call({ action: 'list' });
  const r = await call({ ...START, kind: 'code', model: 'opus' });
  assert.equal(r.isError, false, r.text);
  assert.ok(cardLines(core).includes('model: opus;'), cardLines(core));
  assert.match((await call({ ...START, kind: 'code', model: 'gpt-9' })).text, /has no model "gpt-9"/);
  assert.match((await call({ ...START, kind: 'code', model: 'fable' })).text, /has no model "fable"/, 'a family the list lacks is still refused');
});

test('her kinds are the table\'s kinds: the aliases are derived from it', () => {
  assert.deepEqual(Object.values(KIND_CHOICE).map((c) => c.effort), KINDS.kinds.map((k) => k.effort));
  assert.deepEqual(Object.values(KIND_CHOICE).map((c) => c.model), ['sonnet', 'opus', 'fable']);
});
