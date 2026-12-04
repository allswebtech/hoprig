// PREVIEW-9: the terminal a preview runs its program in (preview-<6 hex>, apk-<6 hex>: src/preview/runner.mjs and
// apk.mjs, with -2, -3 when the name was taken) is no session of the owner's: the preview is shown under its chat. The
// session list leaves it out; a terminal of his own beside it stays, whatever its name.
import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { sandbox } from './helpers.mjs';

const box = sandbox('deck-preview-terms');
test.after(() => box.cleanup());
const { Deck } = await import('../../src/server/deck.mjs');

const term = (id, session) => ({ id, session, pid: process.pid, cwd: path.join(box.workspace, 'app'), attached: false, created: 1, activity: 1, command: 'bash', active: true });

test('PREVIEW-9: a preview terminal is not listed as a session, a real terminal beside it is', async () => {
  const terms = [term('%1', 'preview-517015'), term('%2', 'apk-0a1b2c'), term('%3', 'preview-517015-2'), term('%4', 'app'), term('%5', 'preview-notes'), term('%6', 'shell')];
  const deck = new Deck({ backend: { list: async () => terms.slice(), capture: async () => '' }, config: () => ({}), profiles: () => [] });
  const names = (await deck.list()).map((c) => c.name).sort();
  assert.deepEqual(names, ['app', 'preview-notes', 'shell']);
});

test('PREVIEW-9: a coding session in a folder named like a preview terminal stays listed', async () => {
  const { createRun, updateRun } = await import('../../src/runs.mjs');
  const { file } = createRun({ profile: 'plana', cwd: path.join(box.workspace, 'apk-123456') });
  updateRun(file, { termId: 'pty-0123456789ab' }); // a built-in terminal: matched by its id (deck.mjs matchRuns)
  const deck = new Deck({ backend: { list: async () => [{ ...term('pty-0123456789ab', 'apk-123456'), cwd: path.join(box.workspace, 'apk-123456'), command: 'node' }], capture: async () => '' }, config: () => ({}), profiles: () => [] });
  assert.deepEqual((await deck.list()).map((c) => [c.name, c.kind]), [['apk-123456', 'claude']]);
});
