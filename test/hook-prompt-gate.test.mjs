// A chat's UserPromptSubmit hook runs before every turn's first request (Claude Code waits for it), and in a chat it only
// clears a limit or a failure the record holds (hookrecord.mjs CHAT_KEEPS). Where a POSIX shell runs the hooks, a cheap
// test of the record's ".clear" mark starts it only while one is there: about 80 ms and one node start less per turn
// (measured on Node 24: 77-85 ms a hook, bare node 59). The mark follows the record (applyRecord) and goes with it.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { sandbox } from './server/helpers.mjs';
import { withPlatform } from './pin-platform.mjs';

const box = sandbox('prompt-gate');
test.after(() => box.cleanup());
const L = await import('../src/launch.mjs');
const { applyRecord } = await import('../src/hookrecord.mjs');
const { createChatRun, removeRun } = await import('../src/runs.mjs');
const { clearFile, readRun } = await import('../src/runfile.mjs');

const GATE = 'if [ -e "$HOPRIG_RUN_FILE.clear" ]; then ';

test('a chat\'s UserPromptSubmit starts the hook only behind the record\'s mark, where a POSIX shell runs it', async () => {
  for (const platform of ['linux', 'darwin']) {
    await withPlatform(platform, () => {
      const h = L.chatHooks('2.1.339', false);
      const cmd = h.UserPromptSubmit[0].hooks[0].command;
      assert.ok(cmd.startsWith(GATE), `${platform}: ${cmd}`);
      assert.ok(cmd.endsWith(`then ${h.Stop[0].hooks[0].command}; fi`), `${platform}: the same program as the other events`);
      assert.equal(h.UserPromptSubmit[0].hooks[0].timeout, h.Stop[0].hooks[0].timeout);
      for (const ev of ['SessionStart', 'Stop', 'StopFailure', 'PermissionRequest']) assert.ok(!h[ev][0].hooks[0].command.startsWith('if '), `${platform}: ${ev} as before`);
    });
  }
  await withPlatform('win32', () => {
    const h = L.chatHooks('2.1.339', false);
    assert.equal(h.UserPromptSubmit[0].hooks[0].command, h.Stop[0].hooks[0].command, 'Windows: no shell test, as before');
  });
  // A terminal session's record keeps its whole status: its UserPromptSubmit stays as it was.
  await withPlatform('linux', () => {
    const s = L.hookSettings({ version: '2.1.339' });
    assert.ok(!s.hooks.UserPromptSubmit[0].hooks[0].command.startsWith('if '));
  });
});

test('the gate in a real shell: without the mark the hook does not start, with it the hook starts', { skip: process.platform === 'win32' }, () => {
  const run = path.join(box.state, 'runs', 'gate-run.json');
  fs.mkdirSync(path.dirname(run), { recursive: true });
  const line = `${GATE}echo started; fi`;
  const sh = () => execFileSync('sh', ['-c', line], { env: { ...process.env, HOPRIG_RUN_FILE: run }, encoding: 'utf8' }).trim();
  assert.equal(sh(), '');
  fs.writeFileSync(clearFile(run), '');
  assert.equal(sh(), 'started');
});

test('the mark is there exactly while a chat\'s record holds a limit or a failure, and goes with the record', () => {
  const { file } = createChatRun({ chat: 'c1', conversation: '11111111-1111-4111-8111-111111111111', cwd: box.workspace, profile: 'max' });
  const mark = clearFile(file);
  assert.ok(!fs.existsSync(mark), 'a new chat: nothing to clear');
  applyRecord(file, { hook_event_name: 'UserPromptSubmit', session_id: '11111111-1111-4111-8111-111111111111', prompt: 'hi' });
  assert.ok(!fs.existsSync(mark));
  applyRecord(file, { hook_event_name: 'StopFailure', session_id: '11111111-1111-4111-8111-111111111111', error: 'rate_limit', error_details: 'You have hit your limit' });
  assert.ok(readRun(file).limit && readRun(file).failure, 'the limit is kept');
  assert.ok(fs.existsSync(mark), 'a limit: the next prompt must clear it');
  applyRecord(file, { hook_event_name: 'UserPromptSubmit', session_id: '11111111-1111-4111-8111-111111111111', prompt: 'go on' });
  assert.equal(readRun(file).limit, null);
  assert.equal(readRun(file).failure, null);
  assert.ok(!fs.existsSync(mark), 'cleared: the mark goes');
  applyRecord(file, { hook_event_name: 'StopFailure', session_id: '11111111-1111-4111-8111-111111111111', error: 'server_error' });
  assert.ok(fs.existsSync(mark), 'a failure alone sets it too');
  removeRun(file);
  assert.ok(!fs.existsSync(mark), 'the record ended: its mark went with it');
});
