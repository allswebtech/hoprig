// "No, keep planning" on a plan's card (src/chat/asks.mjs answerAsk): the coding tool is told to change the plan with
// the note and present it again, not to wait; an OK refused elsewhere still says no. Both readers find the note.
import assert from 'node:assert/strict';
import test from 'node:test';
import { answerAsk } from '../../src/chat/asks.mjs';
import { refusedReason } from '../../src/chat/engines/opencode-events.mjs';
import { parseLine } from './protocol.mjs';

function chatWith(ask) {
  const sent = [];
  const chat = {
    pending: new Map([[ask.request, ask]]),
    session: { answer: (request, a) => sent.push(a) },
    engine: { label: 'Claude Code' },
    grants: new Set(),
    push() {},
    changed() {},
    emit() {},
  };
  return { chat, sent };
}
const resultOf = (message) => parseLine({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'p', is_error: true, content: message }] } });

test('CHATREST-4: keep planning with a note asks for a changed plan, and the note is read back', () => {
  const { chat, sent } = chatWith({ request: 'r1', type: 'plan', tool: 'ExitPlanMode', full: { plan: '1. a\n2. b' } });
  answerAsk(chat, 'r1', { allow: false, message: 'Leave out step 2, no new test file.' });
  assert.equal(sent[0].allow, false);
  assert.equal(sent[0].message, 'The user wants to keep planning: Leave out step 2, no new test file. Change the plan and present it again.');
  assert.doesNotMatch(sent[0].message, /wait for the user/);
  assert.deepEqual(resultOf(sent[0].message).map((e) => [e.ok, e.denied, e.text]), [[false, true, 'Leave out step 2, no new test file']]);
  assert.equal(refusedReason(sent[0].message), 'Leave out step 2, no new test file');
});

test('CHATREST-4: keep planning with no note still asks for a changed plan; another no stays a no', () => {
  const plan = chatWith({ request: 'r2', type: 'plan', tool: 'ExitPlanMode', full: {} });
  answerAsk(plan.chat, 'r2', { allow: false });
  assert.equal(plan.sent[0].message, 'The user wants to keep planning. Change the plan and present it again.');
  assert.deepEqual(resultOf(plan.sent[0].message).map((e) => [e.denied, e.text]), [[true, '']]);
  const tool = chatWith({ request: 'r3', type: 'tool', tool: 'Write', full: {} });
  answerAsk(tool.chat, 'r3', { allow: false, message: 'use notes.txt instead' });
  assert.match(tool.sent[0].message, /^The user said no to this Write call in the dashboard: use notes\.txt instead\. Do not do it another way/);
});
