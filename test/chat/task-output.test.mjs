// A background task opens to its output (src/chat/tasks.mjs taskOutput): only the tool's own task file is read, the last
// 2000 lines of it, never more than a bounded tail; an agent has its report text, not a file.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { OUTPUT_LINES, TaskTable, taskOutput } from '../../src/chat/tasks.mjs';
import { parseLines } from './protocol.mjs';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'taskout-'));
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));
const tasksDir = path.join(dir, 'proj', 'tasks');
fs.mkdirSync(tasksDir, { recursive: true });

test('the task notification names the output file; the page is never told its path', () => {
  const ev = parseLines([{ type: 'system', subtype: 'task_notification', task_id: 'b1', status: 'completed', summary: 'done', output_file: '/tmp/x/tasks/b1.output' }]);
  assert.equal(ev[0].outputFile, '/tmp/x/tasks/b1.output');
  const t = new TaskTable();
  t.apply({ kind: 'task', taskId: 'b1', type: 'shell', outputFile: '/tmp/x/tasks/b1.output' });
  assert.deepEqual(t.forPage().map((x) => [x.taskId, x.outputFile, x.hasOutput]), [['b1', undefined, true]]);
});

test('a shell task: the last lines of its own file, bounded, with the cut said', async () => {
  const file = path.join(tasksDir, 'b2.output');
  fs.writeFileSync(file, Array.from({ length: 2500 }, (_, i) => `line ${i + 1}`).join('\n') + '\n');
  const t = { taskId: 'b2', type: 'shell', status: 'running', outputFile: file };
  const r = await taskOutput(t);
  const lines = r.text.split('\n');
  assert.equal(lines.length, OUTPUT_LINES);
  assert.deepEqual([lines[0], lines.at(-1), r.cut, r.running], ['line 501', 'line 2500', true, true]);
  fs.writeFileSync(file, 'one\ntwo');
  const small = await taskOutput({ ...t, status: 'completed' });
  assert.deepEqual([small.text, small.cut, small.running], ['one\ntwo', false, false]);
});

test('a big file is read from its tail only', async () => {
  const file = path.join(tasksDir, 'b3.output');
  fs.writeFileSync(file, `${'a'.repeat(3 << 20)}\nlast\n`);
  const r = await taskOutput({ taskId: 'b3', type: 'shell', status: 'completed', outputFile: file });
  assert.ok(r.text.length <= 512 * 1024 && r.text.endsWith('last'));
  assert.equal(r.cut, true);
});

test('only the tool\'s own task file: another name, another folder, a link, a folder, a missing file, no path', async () => {
  fs.writeFileSync(path.join(tasksDir, 'other.output'), 'secret');
  fs.writeFileSync(path.join(dir, 'passwd'), 'secret');
  fs.mkdirSync(path.join(dir, 'plain'));
  fs.writeFileSync(path.join(dir, 'plain', 'b4.output'), 'secret');
  fs.symlinkSync(path.join(dir, 'passwd'), path.join(tasksDir, 'b5.output'));
  fs.mkdirSync(path.join(tasksDir, 'b6.output'));
  const ask = (taskId, outputFile) => taskOutput({ taskId, type: 'shell', status: 'running', outputFile });
  for (const [id, f] of [['b4', path.join(tasksDir, 'other.output')], ['b4', path.join(dir, 'plain', 'b4.output')], ['b5', path.join(tasksDir, 'b5.output')], ['b6', path.join(tasksDir, 'b6.output')], ['b7', path.join(tasksDir, 'b7.output')], ['b8', undefined], ['b9', 'tasks/b9.output'], ['b9', `${tasksDir}/../tasks/b9.output`]]) {
    const r = await ask(id, f);
    assert.equal(r.text, '', `${id} ${f}`);
    assert.ok(!JSON.stringify(r).includes('secret'));
  }
});

test('an agent has its report or what it does now, no file', async () => {
  assert.equal((await taskOutput({ taskId: 'a', type: 'agent', status: 'completed', summary: 'It found three files.' })).text, 'It found three files.');
  assert.equal((await taskOutput({ taskId: 'a', type: 'agent', status: 'running', now: 'Reading a.js' })).text, 'Reading a.js');
});

test('CHATREST-3: a running shell names its output file in its first result, so its lines show while it runs', async () => {
  const file = path.join(tasksDir, 'bq1.output');
  fs.writeFileSync(file, 'dev server line 1\ndev server line 2\n');
  const said = `Command running in background with ID: bq1. Output is being written to: ${file}. You will be notified when it completes. To check interim output, use Read on that file path.`;
  const ev = parseLines([
    { type: 'assistant', message: { id: 'm1', role: 'assistant', content: [{ type: 'tool_use', id: 'tu1', name: 'Bash', input: { command: 'serve', run_in_background: true } }] } },
    { type: 'system', subtype: 'task_started', task_id: 'bq1', tool_use_id: 'tu1', task_type: 'local_bash', description: 'dev server' },
    { type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'tu1', content: said }] }, tool_use_result: { stdout: '', stderr: '', backgroundTaskId: 'bq1' } },
  ]);
  const t = new TaskTable();
  for (const e of ev) if (e.kind === 'task') t.apply(e);
  assert.equal(t.get('bq1').outputFile, file);
  const r = await taskOutput(t.get('bq1'));
  assert.deepEqual([r.text, r.running], ['dev server line 1\ndev server line 2', true]);
  // Another task's id, or a sentence naming a file of another task: no path is taken.
  const other = parseLines([{ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'tu2', content: said }] }, tool_use_result: { backgroundTaskId: 'bq2' } }]);
  assert.ok(!other.some((e) => e.kind === 'task' && e.outputFile));
});

test('CHATREST-3 on Windows: the output file named with a drive and back slashes is taken too', () => {
  const file = 'C:\\Users\\alex\\AppData\\Local\\Temp\\claude\\tasks\\bq1.output';
  const said = `Command running in background with ID: bq1. Output is being written to: ${file}. You will be notified when it completes.`;
  const run = (taskId) => parseLines([
    { type: 'assistant', message: { id: 'm1', role: 'assistant', content: [{ type: 'tool_use', id: 'tu1', name: 'Bash', input: { command: 'serve', run_in_background: true } }] } },
    { type: 'system', subtype: 'task_started', task_id: 'bq1', tool_use_id: 'tu1', task_type: 'local_bash', description: 'dev server' },
    { type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'tu1', content: said }] }, tool_use_result: { stdout: '', stderr: '', backgroundTaskId: taskId } },
  ]);
  assert.equal(run('bq1').find((e) => e.kind === 'task' && e.outputFile)?.outputFile, file);
  // A file named after another task is not taken, with either slash.
  assert.ok(!run('bq2').some((e) => e.kind === 'task' && e.outputFile));
});
