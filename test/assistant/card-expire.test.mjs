// TIAACTS-20: a card left with no answer ran out in memory only: gone from the chat, "staged" in the audit for good,
// and Tia never told. Now its end is written at once, she is told, and the chat gets one line (feature.mjs onTick).
import assert from 'node:assert/strict';
import test from 'node:test';
import { AuditLog } from '../../src/assistant/audit.mjs';
import { CARD_TTL_MS, CardStore } from '../../src/assistant/cards.mjs';
import { createAssistantCore } from '../../src/assistant/core.mjs';
import { JobStore } from '../../src/assistant/jobs.mjs';
import { SpendLedger } from '../../src/assistant/spend.mjs';
import { FakeOps, baseState } from './fake-dashboard.mjs';

test('TIAACTS-20: a card that ran out is written expired at once, Tia is told, and it is said once', async () => {
  const clock = { t: new Date(2026, 10, 18, 12, 0).getTime() };
  const now = () => clock.t;
  const s = baseState();
  s.assistant = { enabled: true, actAlone: true, level: 'handsoff', accounts: ['sub', 'api'] };
  const audit = new AuditLog({ file: null, now });
  const core = createAssistantCore({ ops: new FakeOps(s), now, cards: new CardStore({ now }), audit, jobs: new JobStore({ dir: null, now }), spend: new SpendLedger({ file: null, now }) });
  const r = await core.call('start_chat', { folder: '/home/owner/projects/api', account: 'api', message: 'fix it' }, { conversation: 'c1' });
  assert.ok(r.card, r.text);
  assert.deepEqual(core.expireCards(), [], 'not yet');
  clock.t += CARD_TTL_MS;
  const ended = core.expireCards();
  assert.deepEqual(ended.map((e) => [e.card, e.conversation, e.tool]), [[r.card.id, 'c1', 'start_chat']]);
  assert.equal(audit.since(0).filter((e) => e.card === r.card.id && e.outcome === 'expired').length, 1, 'the audit says expired at once');
  const told = core.takeOutcomes('c1');
  assert.equal(told.length, 1);
  assert.match(told[0].text, /not answered in 10 minutes, so it ran out: nothing was done/);
  assert.deepEqual(core.expireCards(), [], 'once');
  assert.equal(audit.since(0).filter((e) => e.outcome === 'expired').length, 1);
});
