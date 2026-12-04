// An App chat whose turn ended is not work that runs (PROJECTS-39). A chat's run record keeps the status it was made
// with (src/runs.mjs createChatRun: the chat follows its process through its own channel), so Progress reads the end
// of the turn from the conversation's own file: the session's last message is the model's, and it ended its turn.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { tempWork } from './helpers.mjs';

const t = tempWork('work-pulse-idle');
test.after(() => t.cleanup());
const { workUnits } = await import('../../src/work/pulse.mjs');
const { projectDir } = await import('../../src/sessions.mjs');

const recs = path.join(process.env.HOPRIG_STATE_DIR, 'runs');
fs.mkdirSync(recs, { recursive: true });
const cwd = path.join(t.projects, 'acme');
fs.mkdirSync(cwd, { recursive: true });
const NOW = Date.now();
const user = (text) => ({ type: 'user', message: { role: 'user', content: text } });
const said = (stop, content = [{ type: 'text', text: 'Done.' }]) => ({ type: 'assistant', message: { role: 'assistant', stop_reason: stop, content } });
const toolResult = { type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_1', content: 'ok' }] } };

let n = 0;
/** An open App chat in acme whose conversation file holds `lines` (null: no file yet). → its session units. */
async function chatWith(lines, status = 'working') {
  n += 1;
  const conv = `aaaaaaaa-bbbb-4ccc-8ddd-${String(n).padStart(12, '0')}`;
  const rec = path.join(recs, `c${n}.json`);
  fs.writeFileSync(rec, JSON.stringify({ runId: `c${n}`, kind: 'chat', chat: conv, pid: process.pid, cwd, sessionId: null, conversation: conv, status, tool: 'claude', startedAt: NOW - 600_000, statusAt: NOW - 600_000 }));
  const dir = projectDir(cwd);
  const file = path.join(dir, `${conv}.jsonl`);
  if (lines) {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(file, `${lines.map((l) => JSON.stringify(l)).join('\n')}\n`);
  }
  try {
    return (await workUnits({ cfg: {} })).units.filter((u) => u.type === 'session' && u.id === `session:${conv}`);
  } finally {
    fs.rmSync(rec);
    fs.rmSync(file, { force: true });
  }
}

test('PROJECTS-39: an open chat whose turn ended is not running', async () => {
  const units = await chatWith([user('Renew the domain'), said('tool_use', [{ type: 'tool_use', id: 'toolu_1', name: 'Bash', input: {} }]), toolResult, said('end_turn'), { type: 'system', subtype: 'stop_hook_summary' }, { type: 'last-prompt' }]);
  assert.deepEqual(units, []);
});

test('PROJECTS-39: a chat in the middle of its turn still runs', async () => {
  for (const lines of [[user('Renew the domain')], [user('x'), said('tool_use', [{ type: 'tool_use', id: 'toolu_1', name: 'Bash', input: {} }])], [user('x'), said('tool_use'), toolResult]]) {
    const units = await chatWith(lines);
    assert.equal(units.length, 1, JSON.stringify(lines.map((l) => l.type)));
    assert.equal(units[0].state, 'running');
  }
});

test('PROJECTS-39: a helper\'s message or a note after the end does not start the turn again; no file yet: it runs', async () => {
  assert.deepEqual(await chatWith([user('x'), said('end_turn'), { ...user('a helper'), isSidechain: true }, { ...user('<system-reminder>'), isMeta: true }]), []);
  const none = await chatWith(null);
  assert.equal(none.length, 1, 'nothing read: as before, it runs');
  assert.equal(none[0].state, 'running');
});

test('PROJECTS-39: the next message after an ended turn runs again', async () => {
  const units = await chatWith([user('x'), said('end_turn'), user('and now this')]);
  assert.equal(units.length, 1);
});
