// A background task's end (the `task-ended` event) and the model on each reply (`text.model`), on the shapes the real
// Claude Code 2.1.347 gave against a stand-in Messages API (its stream-json lines and its transcript, ids as it made
// them, paths made neutral): live and read back give the same events; a Monitor that fired reads back as `event`; the
// page draws one line that names the task (web/chat/tasknote.js).
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { sandbox } from '../server/helpers.mjs';
import { texts } from './fakedom.mjs';
import * as P from './protocol.mjs';

const box = sandbox('taskend');
test.after(() => box.cleanup());
const MODEL = 'claude-sonnet-4-6';
const usage = { input_tokens: 10, output_tokens: 1, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 };

// The calls of the recorded run: [tool use id, tool, input, task id, task_type, what the call's result said, its tool_use_result]
const CALLS = [
  ['toolu_standin_1', 'Bash', { command: 'sleep 3; echo hi', description: 'Wait and say hi', run_in_background: true }, 'b8hmlozku', 'local_bash',
    'Command running in background with ID: b8hmlozku. Output is being written to: /tmp/x/tasks/b8hmlozku.output.', { stdout: '', stderr: '', interrupted: false, backgroundTaskId: 'b8hmlozku' }],
  ['toolu_standin_3', 'Bash', { command: 'sleep 2; exit 3', description: 'Fail later', run_in_background: true }, 'bc6mhinxd', 'local_bash',
    'Command running in background with ID: bc6mhinxd. Output is being written to: /tmp/x/tasks/bc6mhinxd.output.', { stdout: '', stderr: '', interrupted: false, backgroundTaskId: 'bc6mhinxd' }],
  ['toolu_standin_5', 'Agent', { description: 'Review the diff', prompt: 'Say fine.', subagent_type: 'general-purpose', run_in_background: true }, 'a84ca33974bb78462', 'local_agent',
    'Async agent launched successfully.\nagentId: a84ca33974bb78462', { isAsync: true, status: 'async_launched', agentId: 'a84ca33974bb78462', description: 'Review the diff' }],
  ['toolu_standin_10', 'Monitor', { command: 'for i in 1 2; do echo tick $i; sleep 2; done', description: 'Watch ticks', timeout_ms: 20000, persistent: false }, 'bxvtqvh5h', 'local_bash',
    'Monitor started (task bxvtqvh5h, expires in 20s unless the source ends first). You will be notified on each event.', { taskId: 'bxvtqvh5h', timeoutMs: 20000, persistent: false }],
];
// How each ended: the live system line's fields, and the transcript's notification.
const ENDS = {
  b8hmlozku: { status: 'completed', summary: 'Background command "Wait and say hi" completed (exit code 0)' },
  bc6mhinxd: { status: 'failed', summary: 'Background command "Fail later" failed with exit code 3' },
  a84ca33974bb78462: { status: 'completed', summary: 'Looked at it: fine.', summary_is_report: true, report_message_uuids: ['u-sub'], usage: { total_tokens: 15, tool_uses: 0, duration_ms: 36 } },
  bxvtqvh5h: { status: 'completed', summary: 'Monitor "Watch ticks" stream ended' },
};
const note = (task, call) => {
  const e = ENDS[task];
  const said = task.startsWith('a') ? 'Agent "Review the diff" finished' : e.summary;
  const report = task.startsWith('a') ? '\n<note>A task-notification fires each time this agent stops.</note>\n<result>Looked at it: fine.</result>\n<usage><subagent_tokens>15</subagent_tokens><tool_uses>0</tool_uses><duration_ms>36</duration_ms></usage>' : '';
  return `<task-notification>\n<task-id>${task}</task-id>\n<tool-use-id>${call}</tool-use-id>\n<output-file>/tmp/x/tasks/${task}.output</output-file>\n<status>${e.status}</status>\n<summary>${said}</summary>${report}\n</task-notification>`;
};
const fired = (n) => `<task-notification>\n<task-id>bxvtqvh5h</task-id>\n<summary>Monitor event: "Watch ticks"</summary>\n<event>tick ${n}</event>\n</task-notification>`;

/** The stream-json lines of the run (a Monitor's firing has no line of its own there: only the turn it starts). */
function liveLines() {
  const out = [];
  let n = 0;
  const say = (content, parent = null) => out.push({ type: 'assistant', message: { id: `msg_standin_${++n}`, type: 'message', role: 'assistant', model: MODEL, content, usage }, parent_tool_use_id: parent, session_id: 's' });
  for (const [id, name, input, task, type, said, extra] of CALLS) {
    say([{ type: 'tool_use', id, name, input }]);
    out.push({ type: 'system', subtype: 'background_tasks_changed', tasks: [{ task_id: task, task_type: type, description: input.description }] });
    out.push({ type: 'system', subtype: 'task_started', task_id: task, run_id: 'r', tool_use_id: id, description: input.description, is_backgrounded: true, task_type: type, ...(name === 'Agent' ? { subagent_type: 'general-purpose', spawn_depth: 1, prompt: 'Say fine.' } : {}) });
    out.push({ type: 'user', message: { role: 'user', content: [{ tool_use_id: id, type: 'tool_result', content: said }] }, parent_tool_use_id: null, session_id: 's', uuid: `u-${id}`, tool_use_result: extra });
    if (name === 'Agent') say([{ type: 'text', text: 'Looked at it: fine.' }], id);
    say([{ type: 'text', text: `Started ${name}.` }]);
    out.push({ type: 'result', subtype: 'success', is_error: false, result: 'ok', session_id: 's' });
    out.push({ type: 'system', subtype: 'task_updated', task_id: task, run_id: 'r', patch: { status: ENDS[task].status, end_time: 1 } });
    out.push({ type: 'system', subtype: 'task_notification', task_id: task, run_id: 'r', tool_use_id: id, output_file: `/tmp/x/tasks/${task}.output`, ...ENDS[task], ...(name === 'Agent' ? {} : { duration_ms: 3007 }) });
    out.push({ type: 'system', subtype: 'background_tasks_changed', tasks: [] });
    out.push({ type: 'system', subtype: 'init', session_id: 's', model: MODEL });
    say([{ type: 'text', text: `Ended ${name}.` }]);
    out.push({ type: 'result', subtype: 'success', is_error: false, result: 'ok', session_id: 's' });
  }
  return out;
}

/** The transcript of the same run, as Claude Code 2.1.347 wrote it (with the lines it writes beside, skipped here). */
function transcript() {
  const out = [];
  let n = 0;
  let t = Date.parse('2026-12-15T23:05:37.000Z');
  const base = () => ({ parentUuid: null, isSidechain: false, uuid: `l${++n}`, timestamp: new Date(t += 100).toISOString(), sessionId: 's', version: '2.1.347', userType: 'external', entrypoint: 'sdk-cli', cwd: '/w' });
  const say = (content) => out.push({ ...base(), type: 'assistant', message: { id: `msg_standin_${n}`, type: 'message', role: 'assistant', model: MODEL, content, usage } });
  const told = (content) => {
    out.push({ type: 'queue-operation', operation: 'enqueue', timestamp: new Date(t).toISOString(), sessionId: 's', content });
    out.push({ ...base(), type: 'user', message: { role: 'user', content }, origin: { kind: 'task-notification', producer: 'session-task' }, promptSource: 'system', turnOrigin: 'task_notification', permissionMode: 'bypassPermissions' });
    out.push({ type: 'api-request-blob', sessionId: 's', hash: 'h', message: { role: 'user', content: [{ type: 'text', text: `<system-reminder>\n[SYSTEM NOTIFICATION - NOT USER INPUT]\n\n${content}\n</system-reminder>` }] } });
  };
  out.push({ ...base(), type: 'user', message: { role: 'user', content: 'scene: all' }, turnOrigin: 'sdk' });
  for (const [id, name, input, task, , said, extra] of CALLS) {
    say([{ type: 'tool_use', id, name, input }]);
    out.push({ ...base(), type: 'user', message: { role: 'user', content: [{ tool_use_id: id, type: 'tool_result', content: said }] }, toolUseResult: extra });
    say([{ type: 'text', text: `Started ${name}.` }]);
    if (name === 'Monitor') {
      for (const k of [1, 2]) {
        told(fired(k));
        say([{ type: 'text', text: `Saw tick ${k}.` }]);
      }
    }
    told(note(task, id));
    say([{ type: 'text', text: `Ended ${name}.` }]);
  }
  return out;
}

function writeConversation(lines) {
  const dir = path.join(box.root, crypto.randomUUID());
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'c.jsonl');
  fs.writeFileSync(file, `${lines.map((l) => JSON.stringify(l)).join('\n')}\n`);
  return file;
}
const plain = (e) => ({ kind: e.kind, taskId: e.taskId, toolId: e.toolId, type: e.type, status: e.status, title: e.title, summary: e.summary, agent: e.agent });

test('live: each task_notification gives its task event and one task-ended that names the task by its call', () => {
  const ev = P.parseLines(liveLines());
  const ended = ev.filter((e) => e.kind === 'task-ended');
  assert.deepEqual(ended.map(plain), [
    { kind: 'task-ended', taskId: 'b8hmlozku', toolId: 'toolu_standin_1', type: 'shell', status: 'completed', title: 'Wait and say hi', summary: 'Background command "Wait and say hi" completed (exit code 0)', agent: null },
    { kind: 'task-ended', taskId: 'bc6mhinxd', toolId: 'toolu_standin_3', type: 'shell', status: 'failed', title: 'Fail later', summary: 'Background command "Fail later" failed with exit code 3', agent: null },
    { kind: 'task-ended', taskId: 'a84ca33974bb78462', toolId: 'toolu_standin_5', type: 'agent', status: 'completed', title: 'Review the diff', summary: null, agent: null },
    // Claude Code calls a Monitor's task local_bash: its call says it is a watch.
    { kind: 'task-ended', taskId: 'bxvtqvh5h', toolId: 'toolu_standin_10', type: 'monitor', status: 'completed', title: 'Watch ticks', summary: 'Monitor "Watch ticks" stream ended', agent: null },
  ]);
  // The task table still gets its end, as before.
  assert.equal(ev.filter((e) => e.kind === 'task' && e.status && e.status !== 'running').length >= 4, true);
  for (const e of ended) assert.equal(ev[ev.indexOf(e) - 1].kind, 'task', 'right after its task line');
});

test('read back: the same task-ended events where the notification starts its turn, and a Monitor that fired as event', () => {
  const file = writeConversation(transcript());
  const { events } = P.transcriptEvents(file);
  const ended = events.filter((e) => e.kind === 'task-ended');
  const live = P.parseLines(liveLines()).filter((e) => e.kind === 'task-ended').map(plain);
  const fires = ended.filter((e) => e.status === 'event');
  assert.deepEqual(ended.filter((e) => e.status !== 'event').map(plain), live, 'the same as live');
  assert.deepEqual(fires.map(plain), [1, 2].map((k) => ({ kind: 'task-ended', taskId: 'bxvtqvh5h', toolId: 'toolu_standin_10', type: 'monitor', status: 'event', title: 'Watch ticks', summary: `tick ${k}`, agent: null })));
  assert.ok(ended.every((e) => Number.isFinite(e.at)), 'each at its time');
  // Where it happened: after the reply that started the task, before the reply it led to.
  const i = events.indexOf(ended[0]);
  assert.deepEqual([events[i - 1].text, events[i + 1].text], ['Started Bash.', 'Ended Bash.']);
  assert.ok(!events.some((e) => e.kind === 'user' && /task-notification/.test(e.text || '')), 'never the owner\'s message');
  assert.equal(events.filter((e) => e.kind === 'user').length, 1);
});

test('read back in pieces (a long chat opened from its end) gives the same lines', async () => {
  const { readTail } = await import('../../src/chat/engines/claude-pieces.mjs');
  const file = writeConversation(transcript());
  const tail = await readTail(file);
  assert.deepEqual(tail.events.filter((e) => e.kind === 'task-ended').map(plain), P.transcriptEvents(file).events.filter((e) => e.kind === 'task-ended').map(plain));
});

test('a notification whose call is not in the part read names the task from Claude Code\'s own words', () => {
  const file = writeConversation([
    { type: 'user', uuid: 'a', timestamp: '2026-12-15T23:05:40.000Z', message: { role: 'user', content: note('b8hmlozku', 'toolu_gone') }, turnOrigin: 'task_notification' },
    { type: 'user', uuid: 'b', timestamp: '2026-12-15T23:05:41.000Z', message: { role: 'user', content: note('a84ca33974bb78462', 'toolu_gone2') }, turnOrigin: 'task_notification' },
    { type: 'user', uuid: 'c', timestamp: '2026-12-15T23:05:42.000Z', message: { role: 'user', content: fired(1) }, turnOrigin: 'task_notification' },
  ]);
  assert.deepEqual(P.transcriptEvents(file).events.map((e) => [e.type, e.title, e.toolId, e.status]), [
    ['shell', 'Wait and say hi', 'toolu_gone', 'completed'], ['agent', 'Review the diff', 'toolu_gone2', 'completed'], ['monitor', 'Watch ticks', null, 'event'],
  ]);
});

test('a task that ran in the foreground (task_started says so) gives no task-ended: its card says the end', () => {
  const ev = P.parseLines([
    { type: 'assistant', message: { id: 'm1', model: MODEL, content: [{ type: 'tool_use', id: 't1', name: 'Agent', input: { description: 'Look around', prompt: 'x' } }] }, parent_tool_use_id: null },
    { type: 'system', subtype: 'task_started', task_id: 'a1', tool_use_id: 't1', description: 'Look around', is_backgrounded: false, task_type: 'local_agent' },
    { type: 'system', subtype: 'task_notification', task_id: 'a1', tool_use_id: 't1', status: 'completed', summary: 'There is a.txt.' },
  ]);
  assert.equal(ev.filter((e) => e.kind === 'task-ended').length, 0);
  assert.equal(ev.filter((e) => e.kind === 'task').length, 2);
  // Killed (stopped by the owner or by Claude) reads as stopped.
  const k = P.parseLines([{ type: 'system', subtype: 'task_notification', task_id: 'b9', status: 'killed', summary: 'Background command "npm run dev" was stopped' }]);
  assert.deepEqual(plain(k.find((e) => e.kind === 'task-ended')), { kind: 'task-ended', taskId: 'b9', toolId: null, type: 'shell', status: 'stopped', title: 'npm run dev', summary: 'Background command "npm run dev" was stopped', agent: null });
});

test('the chat keeps the line in its numbered list (live), beside the task table', async (t) => {
  if (process.platform === 'win32') return t.skip('the stand-in is POSIX');
  const { Chat } = await import('../../src/chat/chat.mjs');
  const FAKE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'fake-claude.mjs');
  const cwd = fs.realpathSync(fs.mkdtempSync(path.join(box.root, 'proj-')));
  const c = new Chat({ id: crypto.randomUUID(), cwd, profile: 'p', command: { command: process.execPath, args: [FAKE] }, resolveEnv: async () => ({ ...process.env }) });
  t.after(() => c.stopAndWait());
  await c.send('bgagent 50');
  const end = Date.now() + 10_000;
  while (Date.now() < end && !c.events.some((e) => e.kind === 'task-ended')) await new Promise((r) => setTimeout(r, 20));
  const line = c.events.find((e) => e.kind === 'task-ended');
  assert.ok(line, 'pushed');
  assert.deepEqual([line.type, line.status, line.title, line.summary, Number.isFinite(line.at)], ['agent', 'completed', 'Background hi', null, true]);
  assert.equal(c.events.find((e) => e.kind === 'tool' && e.id === line.toolId)?.name, 'Agent', 'names the call that started it');
});

test('each reply of the main conversation names its model, live and read back; a helper\'s does not', () => {
  const live = P.parseLines(liveLines()).filter((e) => e.kind === 'text');
  assert.ok(live.length > 4);
  for (const e of live) assert.equal(e.model, e.agent ? undefined : MODEL, e.text);
  const back = P.transcriptEvents(writeConversation(transcript())).events.filter((e) => e.kind === 'text');
  assert.ok(back.length && back.every((e) => e.model === MODEL));
  // Claude Code's own replies (<synthetic>) name none; a long name is cut.
  const odd = P.parseLines([
    { type: 'assistant', message: { id: 'm9', model: '<synthetic>', content: [{ type: 'text', text: 'No response requested.' }] }, parent_tool_use_id: null },
    { type: 'assistant', message: { id: 'm10', model: 'x'.repeat(300), content: [{ type: 'text', text: 'hi' }] }, parent_tool_use_id: null },
  ]);
  assert.ok(!odd.some((e) => e.kind === 'text' && e.text === 'No response requested.'));
  assert.equal(odd.find((e) => e.kind === 'text').model.length, 100);
});

test('the page: one quiet line that names the task, a press goes to its call, a failure in the error colour', async () => {
  const { taskEndedLine, taskEndedWords } = await import('../../web/chat/tasknote.js');
  const ev = (o) => ({ kind: 'task-ended', taskId: 't', toolId: 'c1', type: 'agent', status: 'completed', title: 'Review the diff', summary: null, ...o });
  assert.equal(taskEndedWords(ev()), 'Agent Review the diff finished');
  assert.equal(taskEndedWords(ev({ type: 'shell', title: 'npm test', status: 'failed' })), 'Command npm test failed');
  assert.equal(taskEndedWords(ev({ type: 'shell', title: 'npm run dev', status: 'stopped' })), 'Command npm run dev was stopped');
  assert.equal(taskEndedWords(ev({ type: 'monitor', title: 'Watch deploy log', status: 'event', summary: 'ERROR at line 4' })), 'Watch Watch deploy log fired: ERROR at line 4');
  assert.equal(taskEndedWords(ev({ type: 'monitor', title: 'deploy log', status: 'completed' })), 'Watch deploy log ended');
  assert.equal(taskEndedWords(ev({ type: 'other', title: '' }), 'Claude'), 'A background task of Claude finished');
  const went = [];
  const line = taskEndedLine(ev(), { who: () => 'Claude', jump: (id) => went.push(id) });
  assert.ok(line.classList.contains('chat-taskend') && line.classList.contains('chat-note'));
  assert.equal(texts(line).join(''), 'Agent Review the diff finished');
  line.children[0].listeners.click();
  assert.deepEqual(went, ['c1']);
  const bad = taskEndedLine(ev({ type: 'shell', title: 'npm test', status: 'failed', summary: 'Background command "npm test" failed with exit code 1' }), { jump() {} });
  assert.ok(bad.classList.contains('chat-is-err'));
  assert.equal(bad.children[0].getAttribute('title'), 'Background command "npm test" failed with exit code 1', 'Claude Code\'s words as the tip');
  const old = taskEndedLine(ev({ toolId: null }), {});
  assert.equal(old.children[0].tag, 'span', 'no call to go to: plain text');
});
