// A session the person ended (/exit) is never offered "Reopen the session", also after its launcher removed its run
// record, as every launcher does when its coding tool ends (launch.mjs cleanup). The record is the only place that says
// how it ended: with it gone, how the tool ended is not known, and the reopen rule (on by default) must not act.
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
