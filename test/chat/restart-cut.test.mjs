// A turn the dashboard's restart cut (src/chat/restart.mjs restartCut, said by feature.mjs resumeCut): its calls read as
// ended by the restart, never "stopped by you", and the transcript's "Stopped." goes (nobody pressed Stop); a question
// that waited says it was not answered.
import assert from 'node:assert/strict';
import test from 'node:test';
import { cutWithText, keptTexts, restartCut } from '../../src/chat/restart.mjs';
import { LiveBlocks } from '../../src/chat/streaming.mjs';
import { texts } from './fakedom.mjs';

globalThis.window = globalThis.window || { addEventListener() {} };

test('HANDSOFF-18: the restart marks the calls of the cut turn, not an earlier one, and drops its Stopped. line', () => {
  const events = [
    { kind: 'user', text: 'one', agent: null },
    { kind: 'tool-result', id: 'a', ok: false, stopped: true, agent: null },
    { kind: 'notice', level: 'info', text: 'Stopped.', agent: null },
    { kind: 'user', text: 'two', agent: null },
    { kind: 'tool', id: 'q', name: 'AskUserQuestion', toolKind: 'question', agent: null },
    { kind: 'tool-result', id: 'q', ok: false, stopped: true, agent: null },
    { kind: 'notice', level: 'info', text: 'Stopped.', agent: null },
  ];
  const out = restartCut(events);
  assert.deepEqual(out.map((e) => [e.kind, e.id || e.text, !!e.restart]), [
    ['user', 'one', false], ['tool-result', 'a', false], ['notice', 'Stopped.', false], ['user', 'two', false], ['tool', 'q', false], ['tool-result', 'q', true],
  ]);
  assert.equal(restartCut(events.slice(0, 4)), null, 'nothing cut in the last turn: nothing changes');
});

test('HANDSOFF-18: a question cut by the restart reads not answered, ended by the restart, with what to do', async () => {
  const { toolCard } = await import('../../web/chat/tools.js');
  const q = toolCard({ id: 'q', name: 'AskUserQuestion', toolKind: 'question', input: { questions: [{ question: 'Which name for part 4?' }] } }, { cwd: '/p' });
  q.result({ ok: false, stopped: true, restart: true, text: '' });
  const said = texts(q).join('');
  assert.match(said, /^Not answered.*ended by the dashboard.s restart/s);
  assert.match(said, /Answer it in a message/);
  assert.doesNotMatch(said, /by you/);
  const b = toolCard({ id: 'b', name: 'Bash', toolKind: 'shell', input: { command: 'sleep 20' } }, { cwd: '/p' });
  b.result({ ok: false, stopped: true, restart: true, text: '' });
  assert.match(texts(b).join(''), /^Ransleep 20ended by the dashboard.s restart$/);
});

test('a stop keeps the open text blocks of the turn (the last 20 kB of each), not thinking, a call or a subagent', () => {
  const live = new LiveBlocks();
  live.add({ kind: 'text-delta', blockId: 'm1:0', text: 'a'.repeat(5) + 'b'.repeat(20_000), agent: null });
  live.add({ kind: 'thinking-delta', blockId: 'm1:1', text: 'thinking it over', agent: null });
  live.add({ kind: 'text-delta', blockId: 's1:0', text: 'a subagent writes', agent: 'tool-9' });
  live.add({ kind: 'tool-start', id: 't1', name: 'Bash', title: 'ls' });
  live.add({ kind: 'text-delta', blockId: 'm2:0', text: '   ', agent: null });
  const c = { cut: { at: 7 }, live };
  const rec = cutWithText(c);
  assert.deepEqual(rec, { at: 7, texts: ['b'.repeat(20_000)] });
  live.clear(); // the chat's end after the stop: what it took stays
  assert.deepEqual(cutWithText(c), rec);
  assert.deepEqual(keptTexts(rec), [{ text: 'b'.repeat(20_000), at: 7 }]);
  assert.deepEqual(cutWithText({ cut: { at: 8 }, live: new LiveBlocks() }), { at: 8 }, 'nothing open: the cut as before');
  assert.deepEqual(keptTexts({ at: 8 }), []);
  assert.deepEqual(keptTexts({ at: 8, texts: [1, 'x'.repeat(30_000)] }), [{ text: 'x'.repeat(20_000), at: 8 }], 'a record is data: checked again');
});
