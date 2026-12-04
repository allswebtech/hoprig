// TIAACTS-18: the same paid start asked again right after the owner confirmed one started nothing (right), but the
// answer to Tia said "Started chat … on this under keyk": she was told she started a chat she did not start now.
import assert from 'node:assert/strict';
import test from 'node:test';
import { AuditLog } from '../../src/assistant/audit.mjs';
import { CardStore } from '../../src/assistant/cards.mjs';
import { createAssistantCore } from '../../src/assistant/core.mjs';
import { JobStore } from '../../src/assistant/jobs.mjs';
import { SpendLedger } from '../../src/assistant/spend.mjs';
import { FakeOps, baseState } from './fake-dashboard.mjs';

test('TIAACTS-18: a start the owner confirmed, asked again, is said as started already by his OK, and runs once', async () => {
  const clock = { t: new Date(2026, 10, 18, 19, 39).getTime() };
  const now = () => clock.t;
  const s = baseState();
  s.assistant = { enabled: true, actAlone: true, level: 'handsoff', accounts: ['sub', 'api'] };
  const ops = new FakeOps(s);
  const core = createAssistantCore({ ops, now, cards: new CardStore({ now }), audit: new AuditLog({ file: null, now }), jobs: new JobStore({ dir: null, now }), spend: new SpendLedger({ file: null, now }) });
  const args = { folder: '/home/owner/projects/api', account: 'api', message: 'fix it' };
  const call = () => core.call('start_chat', args, { conversation: 'c1' });
  const first = await call();
  assert.ok(first.card, first.text);
  assert.equal((await core.confirm(first.card.id)).ok, true);
  clock.t += 30_000;
  const again = await call();
  assert.ok(!again.card && !again.isError, again.text);
  assert.match(again.text, new RegExp(`^That chat was started already: the owner confirmed card ${first.card.id} at 19:39, and it started chat chat:[0-9a-f-]+ on `));
  assert.match(again.text, /Nothing was started now\./);
  assert.doesNotMatch(again.text, /^Started chat/);
  assert.equal(ops.calls.filter((c) => c.op === 'startChat').length, 1, 'once');
});
