// The step line at the end of the conversation (web/chat/statusline.js) while one step lasts long: it counts the step's
// own seconds (not the turn's), and a step that streams out of sight (thinking, a tool call's input being written)
// says after 20 s how much has arrived so far ("· 12k characters so far"), or after a minute with nothing that it
// waits for the provider. What it reads: the engine's deltas (src/chat/engines/claude-parse.mjs), the live blocks with
// when each began and what arrived (src/chat/streaming.mjs), and when the last one went (the chat's state, liveAt).
// A live report: one step of ten minutes showed only "Thinking" and a growing time, and the chat looked stuck.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { byClass, texts } from './fakedom.mjs';
import { sandbox } from '../server/helpers.mjs';
import * as P from './protocol.mjs';

globalThis.window = globalThis.window || { addEventListener() {} };
const box = sandbox('chatstepline');
test.after(() => box.cleanup());
const L = await import('../../web/chat/statusline.js');
const { LiveBlocks } = await import('../../src/chat/streaming.mjs');
const { Chat } = await import('../../src/chat/chat.mjs');
const { stateOf } = await import('../../src/chat/live.mjs');
const css = fs.readFileSync(new URL('../../web/chat/chat.css', import.meta.url), 'utf8');

const se = (event) => ({ type: 'stream_event', event, parent_tool_use_id: null });
const words = (el) => texts(el).join('').replace(/\s+/g, ' ').trim();
const part = (line, c) => byClass(line.el, c)[0];
const base = { status: 'working', turn: true, engine: { id: 'claude' }, live: [], tasks: [] };
let now = 0;
const clock = (fn) => {
  const real = Date.now;
  Date.now = () => now;
  try {
    return fn();
  } finally {
    Date.now = real;
  }
};

test('stepline 1: the parser counts a tool call\'s input as it streams, once per 1000 characters', () => {
  const big = 'x'.repeat(2600);
  const chunks = big.match(/[\s\S]{1,300}/g);
  const ev = P.parseLines([
    se({ type: 'message_start', message: { id: 'm1' } }),
    se({ type: 'content_block_start', index: 0, content_block: { type: 'tool_use', id: 't1', name: 'Write', input: {} } }),
    se({ type: 'content_block_delta', index: 0, delta: { type: 'input_json_delta', partial_json: '{"file_path":"/p/a.txt","content":"' } }),
    ...chunks.map((c) => se({ type: 'content_block_delta', index: 0, delta: { type: 'input_json_delta', partial_json: c } })),
  ]);
  const counted = ev.filter((e) => e.kind === 'tool-input');
  assert.deepEqual(counted.map((e) => [e.id, Math.floor(e.chars / 1000)]), [['t1', 1], ['t1', 2]], 'at 1000 and at 2000');
  assert.ok(counted.every((e) => e.agent === null));
  assert.equal(ev.filter((e) => e.kind === 'tool-start' && e.title).length, 1, 'the title is still said once');
});

test('stepline 2: the live blocks keep when each began and what arrived; the state says when the last one went', () => {
  clock(() => {
    const live = new LiveBlocks();
    now = 1000;
    live.add({ kind: 'thinking-delta', blockId: 'b1', text: '', agent: null });
    now = 2000;
    live.add({ kind: 'thinking-delta', blockId: 'b1', text: 'abcd', agent: null });
    live.add({ kind: 'thinking-delta', blockId: 'b1', text: '', tokens: 300, agent: null });
    assert.deepEqual([live.get('b1').at, live.get('b1').chars, live.get('b1').tokens], [1000, 4, 300]);
    now = 3000;
    live.add({ kind: 'tool-start', id: 't1', name: 'Write', title: '', toolKind: 'edit', agent: null });
    live.add({ kind: 'tool-input', id: 't1', chars: 12_000, agent: null });
    assert.deepEqual([live.get('tool:t1').at, live.get('tool:t1').chars], [3000, 12_000]);
    live.add({ kind: 'tool-input', id: 'ghost', chars: 5, agent: null });
    assert.equal(live.has('tool:ghost'), false, 'the input of a call that is not here makes no entry');
    now = 4000;
    live.final({ kind: 'thinking', blockId: 'b1' });
    assert.equal(live.lastAt, 4000);
    const c = new Chat({ id: crypto.randomUUID(), cwd: fs.realpathSync(fs.mkdtempSync(path.join(box.root, 'p-'))), profile: 'p' });
    assert.equal(stateOf(c).liveAt, null, 'nothing went yet');
    c.live.add({ kind: 'text-delta', blockId: 'x', text: 'hi', agent: null });
    now = 5000;
    c.live.final({ kind: 'text', blockId: 'x' });
    assert.equal(stateOf(c).liveAt, 5000);
  });
});

test('stepline 3: the time is the step\'s own: a command from when it began to run, thinking after it from its result', () => {
  clock(() => {
    now = 600_000;
    const line = L.createLiveLine();
    // The turn began 9 min ago; the command runs since 30 s.
    line.paint({ ...base, turnAt: 60_000, skew: 0, live: [{ kind: 'tool', id: 't1', written: true, command: 'npm test', at: 560_000, runAt: 570_000 }] });
    assert.equal(words(part(line, 'chat-live-time')), '· 30 s');
    // Its result came 12 s ago: Thinking counts from there.
    line.paint({ ...base, turnAt: 60_000, skew: 0, liveAt: 588_000 });
    assert.equal(words(part(line, 'chat-live-word')), 'Thinking');
    assert.equal(words(part(line, 'chat-live-time')), '· 12 s');
    // Nothing of the step known (an older computer): the turn's time, as before.
    line.paint({ ...base, turnAt: 60_000, skew: 0 });
    assert.equal(words(part(line, 'chat-live-time')), '· 9 min');
    line.stop();
  });
});

test('stepline 4: after 20 s of a step that streams out of sight, a quiet count of what arrived; it grows with the deltas', () => {
  clock(() => {
    now = 100_000;
    const line = L.createLiveLine();
    const v = { ...base, turnAt: 100_000, skew: 0 };
    line.paint(v);
    line.heard([{ kind: 'tool-start', id: 't1', name: 'Write', title: '', toolKind: 'edit', agent: null }]);
    now = 105_000;
    line.heard([{ kind: 'tool-input', id: 't1', chars: 4000, agent: null }]);
    line.paint(v);
    assert.equal(words(part(line, 'chat-live-word')), 'Thinking', 'a call still being written is no Running yet');
    assert.equal(words(part(line, 'chat-live-flow')), '', 'not before 20 s');
    now = 121_000;
    line.heard([{ kind: 'tool-input', id: 't1', chars: 12_400, agent: null }]);
    line.paint(v);
    assert.equal(words(part(line, 'chat-live-time')), '· 21 s');
    assert.equal(words(part(line, 'chat-live-flow')), '· 12k characters so far');
    assert.equal(part(line, 'chat-live-flow').attrs['aria-hidden'], 'true', 'not read out');
    now = 130_000;
    line.heard([{ kind: 'tool-input', id: 't1', chars: 15_000, agent: null }, { kind: 'tool-input', id: 'sub', chars: 99_000, agent: 'a1' }]);
    line.paint(v);
    assert.equal(words(part(line, 'chat-live-flow')), '· 15k characters so far', 'a subagent\'s input is not this step');
    line.stop();
  });
  clock(() => {
    // Thinking that streams only its token estimate (its words are not shown): the tokens.
    now = 200_000;
    const line = L.createLiveLine();
    const v = { ...base, turnAt: 200_000, skew: 0 };
    line.heard([{ kind: 'thinking-delta', blockId: 'b1', text: '', agent: null }]);
    now = 225_000;
    line.heard([{ kind: 'thinking-delta', blockId: 'b1', text: '', tokens: 3200, agent: null }]);
    line.paint(v);
    assert.equal(words(part(line, 'chat-live-flow')), '· 3.2k tokens so far');
    line.stop();
  });
});

test('stepline 5: nothing for a minute says it waits for the provider; a running command and Writing never get a note', () => {
  clock(() => {
    now = 300_000;
    const line = L.createLiveLine();
    const v = { ...base, turnAt: 300_000, skew: 0, activity: null };
    line.heard([{ kind: 'thinking-delta', blockId: 'b1', text: 'a', agent: null }]);
    line.paint(v);
    now = 361_000;
    line.paint(v);
    assert.equal(words(part(line, 'chat-live-flow')), '· waiting for the provider');
    now = 362_000;
    line.heard([{ kind: 'thinking-delta', blockId: 'b1', text: 'more', agent: null }]);
    line.paint(v);
    assert.equal(words(part(line, 'chat-live-flow')), '· 5 characters so far', 'it moves again');
    now = 500_000;
    line.paint({ ...v, live: [{ kind: 'tool', id: 't1', written: true, command: 'sleep 600', at: 300_000, runAt: 300_000 }] });
    assert.equal(words(part(line, 'chat-live-word')), 'Running');
    assert.equal(words(part(line, 'chat-live-flow')), '', 'a command runs here, not at the provider');
    line.paint({ ...v, live: [{ kind: 'text', blockId: 'x', text: 'Hello', at: 400_000, chars: 5 }] });
    assert.equal(words(part(line, 'chat-live-word')), 'Writing');
    assert.equal(words(part(line, 'chat-live-flow')), '', 'the text itself moves');
    line.stop();
  });
  clock(() => {
    // Asked and nothing at all back after 30 s: the word says it already (CHATS-19), the note does not again.
    now = 400_000;
    const line = L.createLiveLine();
    const v = { ...base, turnAt: 400_000, skew: 0, activity: 'requesting' };
    line.paint(v);
    now = 470_000;
    line.paint(v);
    assert.equal(words(part(line, 'chat-live-word')), L.QUIET_WORD);
    assert.equal(words(part(line, 'chat-live-flow')), '');
    line.stop();
  });
});

test('stepline 6: a page opened in the middle of a step shows its time and what arrived at once, from the chat\'s clock', () => {
  clock(() => {
    now = 1_000_000;
    const line = L.createLiveLine();
    line.paint({ ...base, turnAt: 400_000, skew: 2000, live: [{ kind: 'tool', id: 't1', name: 'Write', title: '', at: 958_000, chars: 23_000 }] });
    assert.equal(words(part(line, 'chat-live-time')), '· 40 s', 'from the block\'s start in this page\'s clock');
    assert.equal(words(part(line, 'chat-live-flow')), '· 23k characters so far');
    line.stop();
  });
});

test('stepline 8: a block whose final event comes before its own deltas (one batch of the stream) is not brought back', () => {
  clock(() => {
    now = 700_000;
    const line = L.createLiveLine();
    const v = { ...base, turnAt: 700_000, skew: 0 };
    line.paint(v);
    // As the server sends one batch: the numbered events first, then the live deltas.
    line.heard([{ kind: 'text', blockId: 'm1:0', text: 'Plan A: writing the long file.' }]);
    line.heard([{ kind: 'text-delta', blockId: 'm1:0', text: 'Plan A: writing the long file.', agent: null }, { kind: 'tool-start', id: 't1', name: 'Write', title: '', toolKind: 'edit', agent: null }]);
    // The state says the call began a little earlier, on the chat's clock.
    line.paint({ ...v, live: [{ kind: 'tool', id: 't1', name: 'Write', title: '', at: 699_900 }] });
    now = 725_000;
    line.heard([{ kind: 'tool-input', id: 't1', chars: 9900, agent: null }]);
    line.paint({ ...v, live: [{ kind: 'tool', id: 't1', name: 'Write', title: '', at: 699_900, chars: 9900 }] });
    assert.equal(words(part(line, 'chat-live-flow')), '· 9.9k characters so far', 'the call that streams, not the ended text');
    line.stop();
  });
});

test('stepline 7: one line at 393 px: the count gives way first, the time is never cut; the page hands the deltas on', () => {
  assert.match(css, /\.chat-live-flow \{[^}]*flex: 0 100 auto[^}]*min-width: 0[^}]*text-overflow: ellipsis[^}]*white-space: nowrap/);
  assert.match(css, /\.chat-live-time \{ flex: none;/);
  const page = fs.readFileSync(new URL('../../web/chat/page.js', import.meta.url), 'utf8');
  assert.match(page, /live\.heard\(list\)/);
});
