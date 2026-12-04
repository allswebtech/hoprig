// The router's notes of a session's helpers (src/routerstate.mjs helperNotes): who answered each helper, by the id
// Claude Code gives it (the same id as its record file subagents/agent-<id>.jsonl), and the move of the helpers when
// they did not run on their provider. What the chat's Who did what and its one line read (M5).
import assert from 'node:assert/strict';
import test from 'node:test';
import { sandbox } from '../server/helpers.mjs';

const box = sandbox('via-notes');
test.after(() => box.cleanup());
const S = await import('../../src/routerstate.mjs');
const SID = '11111111-2222-3333-4444-555555555555';

test('via-notes: the parts and the move of a session, or empty', () => {
  assert.deepEqual(S.helperNotes(SID), { parts: {}, helpers: null });
  S.saveRouterSessions({ [SID]: { profile: 'a', at: Date.now(), parts: { a845659fc57249597: 'b', bad: 7 }, helpers: { from: 'b', to: 'c', why: 'rate_limit', until: 5 } } });
  assert.deepEqual(S.helperNotes(SID), { parts: { a845659fc57249597: 'b' }, helpers: { from: 'b', to: 'c', why: 'rate_limit', until: 5 } });
  S.saveRouterSessions({ [SID]: { profile: 'a', at: Date.now(), helpers: { from: 'b', to: null, why: 'rate_limit', until: null } } });
  assert.deepEqual(S.helperNotes(SID).helpers, { from: 'b', to: null, why: 'rate_limit', until: null }, 'none could take them');
  assert.deepEqual(S.helperNotes('not-a-session'), { parts: {}, helpers: null });
});
