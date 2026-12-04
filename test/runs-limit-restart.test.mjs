// TIAACTS-14: a dashboard restart ends the built-in terminals; their records go (runs.mjs removeRun, a process that is
// gone) and the restore reopens each session on its conversation with a record of its own (createRun). A run that
// ended at a usage limit keeps saying so: the new record on the same conversation and provider takes the limit over,
// so a real limit is not read as one the screen alone shows. A move to another provider, or back after one, does not.
import assert from 'node:assert/strict';
import test from 'node:test';
import { sandbox } from './server/helpers.mjs';

const box = sandbox('runs-limit-restart');
test.after(() => box.cleanup());
const { createRun, removeRun, updateRun, readRun } = await import('../src/runs.mjs');
const { clearLimited, markLimited } = await import('../src/autoswitch.mjs');

const limit = { at: Date.now() - 60_000, error: 'rate_limit', text: 'You have hit your 5-hour limit · resets 11:26am (UTC)' };
const ended = (profile, conversation, patch = {}) => {
  const { file } = createRun({ profile, cwd: box.workspace, conversation });
  updateRun(file, { sessionId: conversation, ...patch });
  removeRun(file); // its process is gone (the restart): listRuns removes the record so
};

test('TIAACTS-14: the limit of a run survives the restart: the reopened run on that conversation and provider has it', () => {
  const id = '6936c007-58cb-4174-9edd-000000000001';
  markLimited('plana', { until: Date.now() + 3600_000, reason: 'rate_limit', text: limit.text }); // as the launcher does
  ended('plana', id, { status: 'attention', limit });
  const { file, run } = createRun({ profile: 'plana', cwd: box.workspace, conversation: id });
  assert.deepEqual(run.limit, limit);
  assert.deepEqual(readRun(file).limit, limit, 'written into the record the dashboard reads (watcher.mjs runLimit)');
  // The launcher writes its record a second time as the tool starts (launch.mjs runOnce): the limit stays.
  assert.deepEqual(createRun({ profile: 'plana', cwd: box.workspace, conversation: id, file }).run.limit, limit);
  assert.deepEqual(readRun(file).limit, limit);
  // Its own move to another provider writes the record anew: no limit there.
  assert.equal(createRun({ profile: 'planb', cwd: box.workspace, conversation: id, file }).run.limit, undefined);
  removeRun(file);
});

test('TIAACTS-14: a limit whose provider is free again is not carried', () => {
  const id = '6936c007-58cb-4174-9edd-000000000005';
  ended('plana', id, { limit });
  clearLimited('plana');
  assert.equal(createRun({ profile: 'plana', cwd: box.workspace, conversation: id }).run.limit, undefined);
  markLimited('plana', { until: Date.now() + 3600_000, reason: 'rate_limit', text: limit.text });
});

test('TIAACTS-14: no limit is carried to another provider, nor back after a run on another one, nor from a run with none', () => {
  const a = '6936c007-58cb-4174-9edd-000000000002';
  ended('plana', a, { limit });
  assert.equal(createRun({ profile: 'planb', cwd: box.workspace, conversation: a }).run.limit, undefined, 'moved on: the new provider has no limit');
  const b = '6936c007-58cb-4174-9edd-000000000003';
  ended('plana', b, { limit });
  ended('planb', b);
  assert.equal(createRun({ profile: 'plana', cwd: box.workspace, conversation: b }).run.limit, undefined, 'back after a run on planb: that limit is old');
  const c = '6936c007-58cb-4174-9edd-000000000004';
  ended('plana', c);
  assert.equal(createRun({ profile: 'plana', cwd: box.workspace, conversation: c }).run.limit, undefined);
  assert.equal(createRun({ profile: 'plana', cwd: box.workspace }).run.limit, undefined, 'a new conversation');
});
