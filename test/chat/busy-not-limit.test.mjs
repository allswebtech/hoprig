// A busy gateway is not a usage limit (src/providers/table.mjs busyText), in every place that decides "at its limit":
// the hook's run record (what a terminal session's launcher and Auto mode act on), a chat's turn end and its mark,
// the Operator's reading of a stop, Work's headless run, and an old mark already written. The busy words are the
// gateway's and Claude Code's own, both forms; a real usage limit stands beside them each time. Made-up names only.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { sandbox } from '../server/helpers.mjs';

const box = sandbox('busylimit');
test.after(() => box.cleanup());

const { Chat } = await import('../../src/chat/chat.mjs');
const { hear } = await import('../../src/chat/hear.mjs');
const { endedOnUsageLimit, limitMark } = await import('../../src/chat/providerlimit.mjs');
const { clearLimited, limitedProfiles, markLimited } = await import('../../src/autoswitch.mjs');
const { recordPatch } = await import('../../src/hookrecord.mjs');
const { classify } = await import('../../src/providers/table.mjs');
const { agentsOf } = await import('../../src/operator/sources.mjs');
const { readStream } = await import('../../src/work/alone.mjs');

const GATEWAY = "The gateway is busy: all 9 slots of combo 'claude-opus-5-5' are in use and 51 requests are waiting; waited 45 s; try again in 74 seconds";
const GATEWAY_PAUSED = "The gateway is busy: 4 of the 6 slots of combo 'claude-opus-5-5' it can use are in use and 2 are paused after a rate limit for 1 s more and 31 requests are waiting";
// What Claude Code printed when the turn ended on them.
const TOOL = (g) => `API Error: Server is temporarily limiting requests (not your usage limit) · ${g}`;
const BUSY = [TOOL(GATEWAY), TOOL(GATEWAY_PAUSED), GATEWAY_PAUSED];
const LIMIT = "You've hit your 5-hour limit · resets 5pm (UTC)";

const chat = () => new Chat({ id: crypto.randomUUID(), cwd: fs.realpathSync(fs.mkdtempSync(path.join(box.root, 'p-'))), profile: 'gw', command: { command: process.execPath, args: [] } });
const endTurn = (c, error) => {
  // Claude Code tries again first (its retry names only the kind), then the turn ends with its words.
  hear(c, { kind: 'status', state: 'retrying', retry: { attempt: 1, max: 10, delayMs: 500, error: 'rate_limit' } });
  const ev = { kind: 'turn-end', ok: false, subtype: 'success', error, costUsd: null, usage: null, durationMs: 5 };
  hear(c, ev);
  limitMark(c, ev, { auto: 'auto' });
  return c.events.findLast((e) => e.kind === 'turn-end');
};

test('a chat whose turn ends on a busy gateway is not at a limit: no limit card, no mark, nothing for Auto mode to move', () => {
  for (const text of BUSY) {
    clearLimited('gw');
    const c = chat();
    const end = endTurn(c, text);
    assert.equal(c.lastEnd, 'error', text);
    assert.equal(c.limit, null, `no limit card: ${text}`);
    assert.equal(end.limited, false);
    assert.equal(end.error, text, 'the tool\'s own words say what happened');
    assert.equal(endedOnUsageLimit(c), false, 'Auto mode owes no move');
    assert.equal(limitedProfiles().gw, undefined, 'the provider is not marked');
    c.close();
  }
  const c = chat();
  const end = endTurn(c, LIMIT);
  assert.equal(c.lastEnd, 'limit');
  assert.equal(end.limited, true);
  assert.equal(endedOnUsageLimit(c), true);
  assert.ok(limitedProfiles().gw, 'a real limit marks the provider');
  c.close();
  clearLimited('gw');
});

test('the hook\'s record of a terminal session: a busy refusal is a failure, not a limit', () => {
  for (const text of BUSY) {
    const p = recordPatch({ status: 'working' }, { hook_event_name: 'StopFailure', error: 'rate_limit', last_assistant_message: text }, 1000);
    assert.equal(p.limit, undefined, text);
    assert.equal(p.failure.error, 'rate_limit');
  }
  const p = recordPatch({ status: 'working' }, { hook_event_name: 'StopFailure', error: 'rate_limit', last_assistant_message: LIMIT }, 1000);
  assert.deepEqual(p.limit, { at: 1000, error: 'rate_limit', text: LIMIT });
});

test('the Operator reads a busy stop as no limit (no move offered); a real limit stays one', () => {
  for (const text of BUSY) {
    assert.notEqual(classify({ error: 'rate_limit', type: 'rate_limit_error', text }).reason, 'limit', text);
    assert.notEqual(classify({ error: 'rate_limit', status: 429, text }).reason, 'limit', text);
  }
  assert.equal(classify({ error: 'rate_limit', text: LIMIT }).reason, 'limit');
  const at = Date.now();
  const agents = agentsOf([{ id: 'a1', label: 'helper', at, error: 'rate_limit', text: BUSY[0] }, { id: 'a2', label: 'other', at, error: 'rate_limit', text: LIMIT }], at);
  assert.equal(agents.find((a) => a.id === 'a1').limit, null);
  assert.ok(agents.find((a) => a.id === 'a2').limit);
});

test('a headless Work run that ends on a busy gateway failed; it did not stop at a usage limit', () => {
  const end = (text) => readStream([JSON.stringify({ type: 'result', subtype: 'success', is_error: true, result: text })]).result;
  for (const text of BUSY) assert.equal(end(text).limit, false, text);
  assert.equal(end('Claude AI usage limit reached|1764950400').limit, true);
});

test('a mark an older version wrote for a busy refusal no longer counts; a real one does', () => {
  markLimited('gw', { until: Date.now() + 74_000, reason: 'rate_limit', text: TOOL(GATEWAY) });
  assert.equal(limitedProfiles().gw, undefined);
  markLimited('gw', { until: Date.now() + 74_000, reason: 'rate_limit', text: LIMIT });
  assert.ok(limitedProfiles().gw);
  clearLimited('gw');
});
