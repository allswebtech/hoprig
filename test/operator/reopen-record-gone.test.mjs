// A session the person ended (/exit) is never offered "Reopen the session", also after its launcher removed its run
// record, as every launcher does when its coding tool ends (launch.mjs cleanup). A session whose tool crashed is offered
// it after that removal too: the line runs-ended.jsonl gets on the removal says how it ended (runs.mjs noteEnded).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { sandbox } from '../server/helpers.mjs';

const box = sandbox('operator-reopen-gone');
test.after(() => box.cleanup());

const { createRun, updateRun, removeRun } = await import('../../src/runs.mjs');
const { defaultSources } = await import('../../src/operator/sources.mjs');
const { buildBoard } = await import('../../src/operator/board.mjs');
const { attention } = await import('../../src/operator/attention.mjs');
const { ruleFor } = await import('../../src/operator/rules.mjs');

const projects = path.join(box.root, 'projects');
fs.mkdirSync(projects);
const cards = [];
const profiles = [{ name: 'plan-a', signedIn: true, usage: null }];
const ctx = { state: async () => ({ sessions: cards, profiles }), config: () => ({ projectsDir: projects, server: {} }) };
const SID = '66666666-6666-4666-8666-666666666666';
const CRASH = '77777777-7777-4777-8777-777777777777';
const OLD = '88888888-8888-4888-8888-888888888888';

async function look(src) {
  await src.tick();
  return attention(await buildBoard(src.sources, { timeoutMs: 20_000 }));
}

test('a session ended with /exit whose launcher then removed its run record offers no Reopen, and no rule acts on it', async () => {
  const src = defaultSources(ctx, { port: () => null });
  const { file, run } = createRun({ profile: 'plan-a', cwd: box.home });
  updateRun(file, { status: 'working' });
  cards.splice(0, cards.length, { name: 'quit', kind: 'claude', tool: 'claude', cwd: box.home, profile: { name: 'plan-a' }, runId: run.runId, sessionId: SID, status: 'working', statusAt: Date.now() });
  try {
    await look(src);
    // /exit: Claude Code's SessionEnd as the hook writes it, then the launcher's cleanup removes the record.
    updateRun(file, { status: 'ended', endReason: 'prompt_input_exit' });
    removeRun(file);
    // The terminal is back at its shell.
    cards.splice(0, cards.length, { name: 'quit', kind: 'shell', cwd: box.home });
    for (let i = 0; i < 2; i++) {
      const l = await look(src);
      const it = l.items.find((x) => x.kind === 'ended' && x.subject === 'session quit');
      assert.ok(it, 'the session that ended is one item');
      assert.deepEqual(it.acts.map((a) => a.id), ['open'], `he ended it himself: only Open (look ${i + 1})`);
      assert.equal(it.recommended, 'open');
      assert.equal(ruleFor(it), null, 'no rule reopens it');
    }
  } finally {
    cards.length = 0;
    removeRun(file);
  }
});

test('a session whose tool crashed, whose launcher then removed its run record, is offered Reopen', async () => {
  const src = defaultSources(ctx, { port: () => null });
  const { file, run } = createRun({ profile: 'plan-a', cwd: box.home });
  updateRun(file, { status: 'working', sessionId: CRASH });
  cards.splice(0, cards.length, { name: 'crash', kind: 'claude', tool: 'claude', cwd: box.home, profile: { name: 'plan-a' }, runId: run.runId, sessionId: CRASH, status: 'working', statusAt: Date.now() });
  try {
    await look(src);
    // No SessionEnd reached the record (the tool crashed or was killed); the launcher's cleanup removes it.
    removeRun(file);
    cards.splice(0, cards.length, { name: 'crash', kind: 'shell', cwd: box.home });
    const l = await look(src);
    const it = l.items.find((x) => x.kind === 'ended' && x.subject === 'session crash');
    assert.ok(it, 'the session that ended is one item');
    assert.deepEqual(it.acts.map((a) => a.id), ['reopen', 'open'], 'its tool crashed: Reopen is offered');
    assert.equal(it.recommended, 'reopen');
  } finally {
    cards.length = 0;
    removeRun(file);
  }
});

test('a line of runs-ended.jsonl written before it said how the run ended offers no Reopen, as before', async () => {
  const { stateDir } = await import('../../src/paths.mjs');
  const { ranBefore } = await import('../../src/runs.mjs');
  const src = defaultSources(ctx, { port: () => null });
  const { file, run } = createRun({ profile: 'plan-a', cwd: box.home });
  updateRun(file, { status: 'working', sessionId: OLD });
  cards.splice(0, cards.length, { name: 'old', kind: 'claude', tool: 'claude', cwd: box.home, profile: { name: 'plan-a' }, runId: run.runId, sessionId: OLD, status: 'working', statusAt: Date.now() });
  try {
    await look(src);
    // The record goes the way an older Hoprig removed it: its line has no `end`.
    fs.unlinkSync(file);
    fs.appendFileSync(path.join(stateDir(), 'runs-ended.jsonl'), `${JSON.stringify({ conversation: OLD, tool: 'claude', profile: 'plan-a', until: Date.now() })}\n`);
    assert.equal(ranBefore().find((r) => r.conversation === OLD).end, undefined, 'an older line reads as before');
    cards.splice(0, cards.length, { name: 'old', kind: 'shell', cwd: box.home });
    const l = await look(src);
    const it = l.items.find((x) => x.kind === 'ended' && x.subject === 'session old');
    assert.ok(it, 'the session that ended is one item');
    assert.deepEqual(it.acts.map((a) => a.id), ['open'], 'how it ended is not known: only Open');
  } finally {
    cards.length = 0;
    removeRun(file);
  }
});
