// M0 of helpers on another provider: the seams other lanes build on. startArgs (src/models/lead.mjs) gives a start
// one instruction, every MCP file and one allowed list from Lead's plan and what other parts add (`more`); with no plan
// and no `more` the start is exactly today's. A chat's start asks the feature's startMore (src/chat/run.mjs), and
// forgetFolderKeys takes keys out of every folder's memory (src/chat/folders.mjs forget).
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { sandbox } from '../server/helpers.mjs';
import { SHELL_STANDINS } from '../seal.mjs';

const box = sandbox('via-m0');
test.after(() => box.cleanup());
const { chatArgs } = await import('../../src/chat/engines/claude-lines.mjs');
const { PART_RESULT_RULE, leadArgs, startArgs } = await import('../../src/models/lead.mjs');
const { folderMemory } = await import('../../src/chat/folders.mjs');

// The arguments of these starts before the seam came (as test/models/lead.test.mjs pins them): the whole array.
const TODAY = [
  [{ sessionId: 'S1' }, ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--include-partial-messages', '--replay-user-messages', '--permission-prompt-tool', 'stdio', '--allow-dangerously-skip-permissions', '--session-id', 'S1']],
  [{ sessionId: 'S1', resume: true, permissionMode: 'manual', effort: 'high', model: 'opus', settings: '/x/s.json' }, ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--include-partial-messages', '--replay-user-messages', '--permission-prompt-tool', 'stdio', '--allow-dangerously-skip-permissions', '--permission-mode', 'manual', '--settings', '/x/s.json', '--effort', 'high', '--model', 'opus', '--resume', 'S1']],
];
const plan = { can: true, agents: { 'hoprig-coder': { description: 'd', prompt: 'p', model: 'm-strong', effort: 'medium' } }, words: 'You lead this task.' };

test('M0: a start with no plan and no more has the arguments of today, byte for byte', () => {
  for (const [o, want] of TODAY) {
    assert.deepEqual(chatArgs({ ...o, lead: startArgs(null, null) }), want);
    assert.deepEqual(chatArgs({ ...o, lead: startArgs(undefined) }), want);
    assert.deepEqual(chatArgs({ ...o, lead: startArgs({ can: false, why: 'x' }, null) }), want);
    assert.deepEqual(chatArgs({ ...o, lead: startArgs(null, { words: [], mcp: [], allowed: [] }) }), want, 'an empty more adds nothing');
  }
  assert.deepEqual(startArgs(null, null), []);
});

test('M0: with a plan and no more, startArgs is what leadArgs gave', () => {
  assert.deepEqual(startArgs(plan, null), ['--agents', JSON.stringify(plan.agents), '--append-system-prompt', 'You lead this task.']);
  assert.deepEqual(startArgs({ ...plan, mcp: '/x/parts.json' }, null), ['--agents', JSON.stringify(plan.agents), '--append-system-prompt', 'You lead this task.', '--mcp-config', '/x/parts.json', '--allowedTools', PART_RESULT_RULE]);
  assert.deepEqual(leadArgs({ ...plan, mcp: '/x/parts.json' }), startArgs({ ...plan, mcp: '/x/parts.json' }, null));
});

test('M0: more joins the one instruction, adds every MCP file and goes into one allowed list', () => {
  const more = { words: ['Skills: use them.'], mcp: ['/x/skills.json'], allowed: ['mcp__skills__read'] };
  assert.deepEqual(startArgs({ ...plan, mcp: '/x/parts.json' }, more), [
    '--agents', JSON.stringify(plan.agents),
    '--append-system-prompt', 'You lead this task.\n\nSkills: use them.',
    '--mcp-config', '/x/parts.json', '--mcp-config', '/x/skills.json',
    '--allowedTools', `${PART_RESULT_RULE},mcp__skills__read`,
  ]);
  assert.deepEqual(startArgs(null, more), ['--append-system-prompt', 'Skills: use them.', '--mcp-config', '/x/skills.json', '--allowedTools', 'mcp__skills__read'], 'without Lead only what more brings');
  const a = chatArgs({ sessionId: 'S1', lead: startArgs(plan, more) });
  assert.equal(a.filter((x) => x === '--append-system-prompt').length, 1, 'one instruction');
  assert.deepEqual(a.slice(-2), ['--session-id', 'S1'], 'the conversation still comes last');
});

test('M0: a chat start hands engine.open the feature\'s more (null without one)', async () => {
  const { start } = await import('../../src/chat/run.mjs');
  const opened = [];
  const chatOf = (o) => {
    const id = crypto.randomUUID();
    return { id, conversationId: id, gen: 1, closed: false, session: null, starting: null, ending: null, cwd: box.workspace, profile: 'work', grants: new Set(), push() {},
      engine: { id: 'claude', exists: async () => false, open: (x) => (opened.push(x), { stop() {} }) }, o: { resolveEnv: async () => ({}), ...o } };
  };
  const more = { words: ['w'], mcp: [], allowed: [] };
  const seen = [];
  const a = chatOf({ startMore: (c) => (seen.push(c.id), more) });
  assert.equal(await start(a), true);
  assert.deepEqual(seen, [a.id], 'asked once, with the chat');
  assert.equal(opened[0].more, more);
  assert.equal(await start(chatOf({})), true);
  assert.equal(opened[1].more, null);
});

test('M0: setStartMore reaches every chat of the feature', { skip: SHELL_STANDINS.skip }, async (t) => {
  const { chatFeature } = await import('../../src/chat/feature.mjs');
  const { loadConfig } = await import('../../src/config.mjs');
  const FAKE = path.join(import.meta.dirname, '..', 'chat', 'fixtures', 'fake-claude.mjs');
  const dir = fs.mkdtempSync(path.join(box.root, 'feat-'));
  const file = path.join(dir, 'chats.json');
  const id = crypto.randomUUID();
  fs.writeFileSync(file, JSON.stringify([{ id, conversationId: id, engine: 'claude', cwd: box.workspace, profile: 'work', permissionMode: 'default' }]));
  class HttpError extends Error {
    constructor(status, message) {
      super(message);
      this.status = status;
    }
  }
  const f = chatFeature({ HttpError, backend: { list: async () => [] }, config: () => ({ ...loadConfig(), server: { ...loadConfig().server, roots: ['/'] } }), readJson: async () => ({}) }, { file, resolveEnv: async () => ({ ...process.env }), command: { command: process.execPath, args: [FAKE] } });
  t.after(() => f.close());
  const seen = [];
  f.setStartMore((c) => (seen.push(c.id), null));
  await f.send(id, 'hello');
  const end = Date.now() + 10_000;
  while (!seen.length && Date.now() < end) await new Promise((r) => setTimeout(r, 50));
  assert.deepEqual(seen, [id]);
});

test('M0: forget takes keys out of every folder, so a new chat there takes Settings\' value', () => {
  const file = path.join(box.root, 'chat-folders.json');
  const m = folderMemory(() => file);
  const one = path.join(box.root, 'one');
  const two = path.join(box.root, 'two');
  m.remember({ cwd: one, profile: 'a', lead: true, model: 'opus' });
  m.remember({ cwd: two, profile: 'b', lead: true });
  m.forget(['lead', 'model']);
  for (const d of [one, two]) {
    const x = m.last(d);
    assert.ok(!('lead' in x) && !('model' in x), JSON.stringify(x));
    assert.equal(typeof x.profile, 'string', 'the rest stays');
  }
  const again = folderMemory(() => file);
  assert.ok(!('lead' in again.last(one)), 'on disk too');
  m.remember({ cwd: one, profile: 'a', lead: true });
  assert.equal(m.last(one).lead, true, 'a later chat is remembered again');
});

test('M0: the feature\'s forgetFolderKeys calls the folders\' forget', async () => {
  const { chatFeature } = await import('../../src/chat/feature.mjs');
  const dir = fs.mkdtempSync(path.join(box.root, 'forget-'));
  const foldersFile = path.join(dir, 'chat-folders.json');
  folderMemory(() => foldersFile).remember({ cwd: box.workspace, profile: 'a', lead: true });
  const f = chatFeature({ HttpError: Error, config: () => ({ server: { roots: ['/'] } }), readJson: async () => ({}) }, { file: path.join(dir, 'chats.json'), foldersFile });
  f.forgetFolderKeys(['lead']);
  const raw = JSON.parse(fs.readFileSync(foldersFile, 'utf8'));
  assert.ok(!('lead' in raw[box.workspace]), JSON.stringify(raw));
  await f.close();
});
