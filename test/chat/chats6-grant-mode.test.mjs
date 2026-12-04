// CHATS-6 and the chat line of CHATS-5: "Allow in this session" for an edit switches the running Claude Code to Accept
// edits (its own suggestion, a mode for the session). The chat says so in a line, and Manual chosen after it takes
// effect at once: the mode is compared with the one that runs, not only with the one saved, and the grant's mode is not
// given again by what the chat remembers.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { sandbox } from '../server/helpers.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FAKE = path.join(HERE, 'fixtures', 'fake-claude.mjs');
const box = sandbox('chats6');
test.after(() => box.cleanup());
const { Chat } = await import('../../src/chat/chat.mjs');

const until = async (what, fn, ms = 10_000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const r = fn();
    if (r) return r;
    await new Promise((res) => setTimeout(res, 20));
  }
  throw new Error(`timed out waiting for ${what}`);
};
function newChat(o = {}) {
  const cwd = fs.realpathSync(fs.mkdtempSync(path.join(box.root, 'proj-')));
  const argsFile = path.join(cwd, '..', `${path.basename(cwd)}.args`);
  const c = new Chat({
    id: crypto.randomUUID(), cwd, profile: 'p', command: { command: process.execPath, args: [FAKE] },
    resolveEnv: async () => ({ ...process.env, FAKE_CLAUDE_ARGS: argsFile }), ...o,
  });
  c.argsFile = argsFile;
  return c;
}
const logged = (c) => fs.readFileSync(c.argsFile, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
const modeSets = (c) => logged(c).filter((x) => x.control && x.control.subtype === 'set_permission_mode').map((x) => x.control.mode);
const ends = (c) => c.events.filter((e) => e.kind === 'turn-end').length;
const card = (c) => until('the OK card', () => c.pending.size && [...c.pending.values()][0]);

test('CHATS-6: Manual after "Allow in this session" took Accept edits takes effect at once, and stays', async (t) => {
  const c = newChat({ permissionMode: 'manual' });
  t.after(() => c.stopAndWait());
  await c.send('write one.txt');
  const ask = await card(c);
  assert.equal(ask.grant && ask.grant.edits, true, 'the grant is "all edits"');
  c.answer(ask.request, { allow: true, always: true });
  await until('the first turn', () => ends(c) === 1);
  await until('the mode the process reports', () => c.liveMode === 'acceptEdits');
  assert.equal(c.permissionMode, 'manual', 'the saved mode is still the one he chose');

  // CHATS-5: one line in the chat says the mode changed, and how to go back.
  const line = c.events.find((e) => e.kind === 'notice' && /Accept edits/.test(e.text));
  assert.ok(line, 'a line says the mode is Accept edits now');
  assert.equal(line.text, 'The permission mode is Accept edits now: Claude changes files without asking for the rest of this session. Choose Manual to be asked again.');

  // Manual: sent to the running process at once (its "default"), though the saved mode already says manual.
  await c.setSettings({ mode: 'manual' });
  assert.deepEqual(modeSets(c), ['default'], 'Manual is sent to the process');
  assert.equal(c.liveMode, 'default');
  await c.send('write two.txt');
  await card(c);
  assert.ok(!fs.existsSync(path.join(c.cwd, 'two.txt')), 'the next edit asks first');
  c.answer([...c.pending.keys()][0], { allow: false });
  await until('the second turn', () => ends(c) === 2);

  // A new process: what the chat remembers does not give Accept edits again behind his back.
  assert.ok(!c.grants.has('mode:acceptEdits'), 'his own choice of a mode ends the grant\'s mode');
  await c.stopAndWait();
  await c.send('write three.txt');
  await card(c);
  assert.ok(!fs.existsSync(path.join(c.cwd, 'three.txt')), 'a new process asks too');
});

test('CHATS-6: choosing the mode that already runs sends nothing', async (t) => {
  const c = newChat({ permissionMode: 'manual' });
  t.after(() => c.stopAndWait());
  await c.send('hello');
  await until('the turn', () => ends(c) === 1);
  assert.deepEqual(await c.setSettings({ mode: 'manual' }), { restart: false });
  assert.deepEqual(modeSets(c), [], 'Manual runs already');
});
