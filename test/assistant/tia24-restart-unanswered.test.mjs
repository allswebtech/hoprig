// TIA-24: her cards are kept in memory, so a restart of the dashboard ends every card still waiting for his OK. At the
// next start, each card the record leaves at "Asked for your OK" gets its end: "Not answered: the dashboard restarted",
// or "Expired" when its ten minutes had run out before the restart. Once: a second start adds nothing.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import * as auditMod from '../../src/assistant/audit.mjs';
import { CARD_TTL_MS } from '../../src/assistant/cards.mjs';
import '../chat/fakedom.mjs';

globalThis.location ||= { hash: '#/tia', pathname: '/', protocol: 'http:', hostname: 'localhost', origin: 'http://localhost', href: '' };
globalThis.localStorage ||= { getItem: () => null, setItem() {}, removeItem() {} };
globalThis.matchMedia ||= () => ({ matches: false, addEventListener() {} });
const { activityRows } = await import('../../web/tiaactivity.js');

const MIN = 60_000;

test('TIA-24: a card left waiting by the last run ends in Activity at the next start', () => {
  assert.equal(typeof auditMod.endLeftCards, 'function', 'nothing ends the cards a restart dropped');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hop-left-'));
  try {
    const start = Date.now();
    let t = start - 30 * MIN;
    const audit = new auditMod.AuditLog({ file: path.join(dir, 'audit.jsonl'), now: () => t });
    audit.append({ actor: 'assistant', conversation: 'c1', tool: 'manage_automation', level: 'L2', input: { action: 'add_schedule', time: '09:30' }, outcome: 'staged', card: 'c_000000000001' });
    audit.append({ actor: 'assistant', conversation: 'c1', tool: 'stop_session', level: 'L2', input: {}, outcome: 'staged', card: 'c_000000000002' });
    audit.append({ actor: 'owner', conversation: 'c1', tool: 'stop_session', level: 'L2', input: {}, outcome: 'confirmed', card: 'c_000000000002' });
    t = start - 3 * MIN;
    audit.append({ actor: 'assistant', conversation: 'c1', tool: 'start_session', level: 'L2', input: {}, outcome: 'staged', card: 'c_000000000003' });
    t = start + 1000;
    assert.equal(auditMod.endLeftCards(audit, start), 2);
    const ends = audit.recent(20).filter((e) => e.outcome === 'unanswered' || e.outcome === 'expired');
    assert.deepEqual(ends.map((e) => [e.card, e.outcome, e.actor, e.tool]), [['c_000000000001', 'expired', 'owner', 'manage_automation'], ['c_000000000003', 'unanswered', 'owner', 'start_session']]);
    assert.equal(auditMod.endLeftCards(audit, start), 0, 'a second start adds nothing');
    // A card of this run (made after the start) is still waiting: not ended.
    audit.append({ actor: 'assistant', conversation: 'c2', tool: 'start_session', level: 'L2', input: {}, outcome: 'staged', card: 'c_000000000004' });
    assert.equal(auditMod.endLeftCards(audit, start), 0);
    // Activity: the row of the card ends with the words.
    const rows = activityRows(audit.recent(20).reverse());
    const row = rows.find((r) => r.e.card === 'c_000000000003');
    assert.deepEqual(row.steps, ['Asked for your OK', 'Not answered: the dashboard restarted']);
    assert.deepEqual(rows.find((r) => r.e.card === 'c_000000000001').steps, ['Asked for your OK', 'Expired']);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  assert.equal(CARD_TTL_MS, 10 * MIN);
});
