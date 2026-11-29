// Claude Code sends a heartbeat every 30 s while a tool runs, as a progress line for a made-up id
// "<tool id>-heartbeat-<n>" under the tool. It is the elapsed time of the real card, never a tool of its own:
// no nameless spinning row, nothing that stays in the live state until the turn ends.
import assert from 'node:assert/strict';
import test from 'node:test';
import { LiveBlocks } from '../../src/chat/streaming.mjs';
import { byClass } from './fakedom.mjs';
import * as P from './protocol.mjs';

test('the parser: a heartbeat is the progress of its parent tool, and a hook heartbeat is dropped', () => {
  const ev = P.parseLines([
    { type: 'tool_progress', tool_use_id: 'tool_a-heartbeat-2', tool_name: 'Bash', parent_tool_use_id: 'tool_a', elapsed_time_seconds: 60, heartbeat: true },
    { type: 'tool_progress', tool_use_id: 'tool_b-heartbeat-1', tool_name: 'Bash', parent_tool_use_id: 'tool_b', elapsed_time_seconds: 30 },
    { type: 'tool_progress', tool_use_id: 'hook-Stop-x1-heartbeat-1', tool_name: 'hook', parent_tool_use_id: 'x1', elapsed_time_seconds: 30, heartbeat: true },
  ]);
  assert.deepEqual(ev.map((e) => [e.kind, e.id, e.elapsedS]), [['tool-progress', 'tool_a', 60], ['tool-progress', 'tool_b', 30]]);
  assert.ok(ev.every((e) => !/heartbeat/.test(e.id)), 'no id of a heartbeat leaves the parser');
  assert.ok(ev.every((e) => e.agent === null), 'it is not the step of an agent');
});

test('the live state: a progress of a tool that never started makes no entry; one that runs only counts up', () => {
  const live = new LiveBlocks();
  live.add({ kind: 'tool-progress', id: 'ghost', elapsedS: 30, agent: null });
  assert.equal(live.size, 0);
  live.add({ kind: 'tool-start', id: 't1', name: 'Bash', title: 'sleep 100', toolKind: 'shell', agent: null });
  live.add({ kind: 'tool-progress', id: 't1', elapsedS: 60, agent: null });
  assert.equal(live.size, 1);
  assert.equal(live.get('tool:t1').elapsedS, 60);
});

test('the page: the state never draws a tool with no name', async () => {
  globalThis.window = globalThis.window || { addEventListener() {} };
  globalThis.requestAnimationFrame ||= () => 0;
  const { createTimeline } = await import('../../web/chat/timeline.js');
  const scroll = new (document.createElement('div').constructor)('div');
  Object.assign(scroll, { scrollHeight: 0, scrollTop: 0, clientHeight: 0 });
  const tl = createTimeline({ scroll, A: '/x', cwd: () => '/p', canRewind: () => false, who: () => 'Claude' });
  tl.liveState([{ kind: 'tool', id: 'x-heartbeat-1', agent: 'x', elapsedS: 30 }]);
  assert.equal(byClass(tl.el, 'chat-tool').length, 0);
  tl.liveState([{ kind: 'tool', id: 'y', name: 'Bash', title: 'sleep 9', toolKind: 'shell', agent: null }]);
  assert.equal(byClass(tl.el, 'chat-tool').length, 1);
});
