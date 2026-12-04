// TIAACTS-15: the $0.50 holds whose cost was not measured are named by what they were for. A day with one move of a
// session and two of Tia's decisions said "3 starts, moves or messages of sessions": acts that did not happen.
import assert from 'node:assert/strict';
import test from 'node:test';
import { SpendLedger, heldList } from '../../src/assistant/spend.mjs';

const day = () => {
  const l = new SpendLedger({ file: null });
  l.take(5, { id: 'decide-11aa22bb' });
  l.spent(0.000008, 'a decision of the Operator', 'decide-11aa22bb');
  l.take(5, { id: 'move-33cc44dd' });
  l.take(5, { id: 'decide-55ee66ff' });
  l.take(5, { id: 'decide-77aa88bb' });
  return l;
};

test('TIAACTS-15: the limit names one move and two decisions of Tia, never starts or messages', () => {
  const why = day().take(1.6);
  assert.equal(why, "today's daily limit for paid use of $1.60 has no room for another $0.50 ($1.50 of $1.60 used: $0.00 spent, and $1.50 counted for 1 move of a session and 2 decisions of Tia's on a provider billed by use whose cost Hoprig could not measure, $0.50 each until the day ends); raise the limit, or wait for tomorrow");
  assert.doesNotMatch(why, /starts|messages/);
});

test('TIAACTS-15: the list for Settings → Tia, and one hold has one figure', () => {
  const kinds = new Map();
  assert.equal(day().detail(null, kinds).unmeasured, 3);
  assert.equal(heldList(kinds, 3), "1 move of a session and 2 decisions of Tia's");
  const one = new SpendLedger({ file: null });
  one.take(5, { id: 'look-0a0b0c0d' });
  const k1 = new Map();
  one.detail(null, k1);
  assert.equal(heldList(k1, 1), "one look of Tia's");
  // Each kind the code writes, in its own words.
  const all = new SpendLedger({ file: null });
  for (const id of ['start-1', 'move-2', 'msg-3', 'type-4', 'mission-5', 'decide-6', 'look-7', 'turn-8', 'digest-9', 'part-10']) all.take(50, { id });
  all.tapped('start-c_card1');
  const ka = new Map();
  all.detail(null, ka);
  assert.equal(heldList(ka, 11), "2 starts of sessions, 1 move of a session, 2 messages into sessions, 1 move of a task, 1 decision of Tia's, 1 look of Tia's, 1 answer of Tia's in her chat, 1 digest Tia wrote and 1 part you said yes to");
  // Holds that say nothing of what they were for (older entries): the old words, as before.
  const old = new SpendLedger({ file: null });
  old.take(5);
  const ko = new Map();
  old.detail(null, ko);
  assert.equal(heldList(ko, 1), null);
});
