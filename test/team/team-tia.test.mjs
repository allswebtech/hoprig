// Tia and the team (src/team): a task she gives to a person of the team, or to his role, would go to his chat, out of
// the computer. That is always the owner's card, also while she acts by herself, and after his yes the send still waits
// for his Send under Needs you (src/team/door.mjs). A task of his own or of the AI's is as before.
import assert from 'node:assert/strict';
import test from 'node:test';
import { AuditLog } from '../../src/assistant/audit.mjs';
import { CardStore } from '../../src/assistant/cards.mjs';
import { createAssistantCore } from '../../src/assistant/core.mjs';
import { JobStore } from '../../src/assistant/jobs.mjs';
import { Skills } from '../../src/assistant/skills.mjs';
import { FakeOps, baseState } from '../assistant/fake-dashboard.mjs';

function setup() {
  const state = baseState();
  state.assistant = { ...state.assistant, enabled: true, level: 'work', actAlone: true };
  state.work.people = [{ id: 'ravi', name: 'Ravi', role: 'developer' }];
  const ops = new FakeOps(state);
  const core = createAssistantCore({
    ops, now: Date.now, cards: new CardStore({ now: Date.now }), audit: new AuditLog({ file: null, now: Date.now }),
    jobs: new JobStore({ dir: null, now: Date.now }), skills: new Skills({ dirs: [] }),
  });
  return { ops, core, call: (args) => core.call('manage_work', args, { conversation: 't1' }) };
}
const staged = (r) => /Waiting for the owner's OK \(card c_/.test(r.text);
const writes = (ops) => ops.calls.map((c) => c.op);

test('a task for a role of the team is her card, also while she acts by herself; her own tasks are not', async () => {
  const { call, ops, core } = setup();
  const mine = await call({ action: 'add', title: 'Read the logs', by: 'ai' });
  assert.ok(!staged(mine), mine.text);
  assert.deepEqual(writes(ops), ['workAdd'], 'a task of the AI\'s runs alone, as before');
  // Her `by` is a role word (a person's id is not one of hers): Ravi is a developer.
  const r = await call({ action: 'add', title: 'Pay the new supplier', by: 'developer' });
  assert.ok(staged(r), r.text);
  assert.match(core.cards.pending().at(-1).lines.join('\n'), /Why a card: a task for Ravi goes to his Telegram chat/);
  const edit = await call({ action: 'edit', task: 'read-the-logs', by: 'developer' });
  assert.ok(staged(edit), edit.text);
  assert.deepEqual(writes(ops), ['workAdd'], 'nothing written before his yes');
});
