// The mission tool server (src/mission/toolserver.mjs) waits for the dashboard's answer longer than the dashboard may
// take: the box's own check (CHECK_MS) and then a whole run (RUN_MS = GATE_MS). A shorter wait told the session
// "Nothing ran" while its tests still ran and were counted.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

const { CHECK_MS, GATE_MS } = await import('../../src/mission/gate.mjs');
const { RUN_MS } = await import('../../src/mission/boxtool.mjs');

test('the tool server waits longer than a box check and a whole run together', () => {
  const text = fs.readFileSync(new URL('../../src/mission/toolserver.mjs', import.meta.url), 'utf8');
  const m = /^const CALL_MS = (\d+) \* 60_000;$/m.exec(text);
  assert.ok(m, 'CALL_MS is a plain number of minutes');
  const callMs = Number(m[1]) * 60_000;
  assert.equal(RUN_MS, GATE_MS);
  assert.ok(callMs >= CHECK_MS + RUN_MS + 60_000, `CALL_MS ${callMs} against ${CHECK_MS} + ${RUN_MS} + one minute`);
  // The wait is the fetch's own limit, not another number.
  assert.match(text, /AbortSignal\.timeout\(CALL_MS\)/);
});
