// HANDSOFF-19: the chat's state (src/chat/live.mjs stateOf) carries `holding` exactly when the wall still holds its
// acts, so the chat's bar (web/handsoff.js) can say that a push, a release or a delete still waits for the owner's OK.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { sandbox } from '../server/helpers.mjs';

const box = sandbox('handsoff19');
test.after(() => box.cleanup());

const { Chat } = await import('../../src/chat/chat.mjs');
const { stateOf } = await import('../../src/chat/live.mjs');
const { hoprigVersion } = await import('../../src/handsoff.mjs');
const V = hoprigVersion();
const OFFERED = { skip: process.platform === 'win32' && 'Hands-off is not offered on Windows' };

function chatIn(projectOn) {
  const cwd = fs.realpathSync(fs.mkdtempSync(path.join(box.root, 'proj-')));
  const cfg = () => ({ handsOff: { offered: true, projects: { [cwd]: { on: projectOn, version: V, at: 1 } } } });
  return new Chat({ id: crypto.randomUUID(), cwd, profile: 'p', command: { command: process.execPath, args: ['-e', ''] }, resolveEnv: async () => ({ ...process.env }), handsOffConfig: cfg });
}

test('HANDSOFF-19: the chat state says holding while the wall still holds, and not once nothing holds', OFFERED, () => {
  const c = chatIn(true);
  assert.equal(stateOf(c).handsOff.on, true);
  assert.equal(stateOf(c).handsOff.holding, true, 'on: the wall holds');
  c.handsOffStop = 'loop';
  assert.deepEqual([stateOf(c).handsOff.on, stateOf(c).handsOff.loop, stateOf(c).handsOff.holding], [false, true, true], 'a loop stop ends the answers, not the wall');
  c.handsOffStop = null;
  c.handsOff = { on: false, version: V, at: 2 };
  assert.equal('holding' in stateOf(c).handsOff, false, 'the chat\'s own Off: nothing holds, nothing said');
  assert.equal('holding' in stateOf(chatIn(false)).handsOff, false, 'every switch off');
});
