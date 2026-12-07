// A session the person ended by /exit is never reopened by the restore, also when its tmux session is closed right
// after and that was the last one, so the tmux server ends and reads like a death of tmux. A death of tmux with the
// coding tool still running, and a start of the service (a reboot), still reopen what was lost.
import assert from 'node:assert/strict';
import test from 'node:test';
import { createAutomation } from '../../src/automation/index.mjs';
import { claude, fakeCtx, fakeDeck, tmpDir } from './helpers.mjs';
import { sandbox } from '../server/helpers.mjs';

const SID = '44444444-4444-4444-8444-444444444444';
const SID2 = '55555555-5555-4555-8555-555555555555';
const T0 = 1_000_000;

function rig({ cards, dir }) {
  const deck = fakeDeck(cards);
  const state = { pid: 4242, closedAt: 0, ended: [] };
  const backend = { kind: 'tmux', capabilities: { persistent: true }, serverPid: async () => state.pid, get closedAt() { return state.closedAt; } };
  const f = fakeCtx({ deck, stateDir: dir, now: () => T0, persistent: true, backend, endedRuns: () => state.ended });
  const a = createAutomation(f.ctx);
  return { deck, state, a, at: (ms) => a.tick(ms) };
}

test('/exit, then the last tmux session closed outside the dashboard, the tmux server gone: nothing is reopened', async () => {
  const t = tmpDir('exitlast');
  try {
    const r = rig({ cards: [claude('lane', { sessionId: SID })], dir: t.dir });
    await r.at(T0); // seen running
    // /exit: Claude Code wrote its end, the launcher removed its record (runs-ended line, self)
    r.state.ended = [{ conversation: SID, tool: 'claude', profile: 'sub', until: T0 + 5_000, end: 'tool', self: true }];
    // its empty tmux session closed by hand (not through the dashboard: no closedAt), the last one: the server ends
    r.deck.cards = [];
    r.state.pid = null;
    await r.at(T0 + 10_000);
    assert.deepEqual(r.deck.started, [], 'a session ended by /exit is not reopened');
    // nor at a later start of the service (a reboot within the window)
    const again = rig({ cards: [], dir: t.dir });
    again.state.ended = r.state.ended;
    await again.at(T0 + 20_000);
    assert.deepEqual(again.deck.started, []);
  } finally {
    t.cleanup();
  }
});

test('tmux dies with the coding tool running: still reopened, and an exit of another session does not stop it', async () => {
  const t = tmpDir('exitcrash');
  try {
    const r = rig({ cards: [claude('alpha', { sessionId: SID }), claude('beta', { sessionId: SID2, cwd: '/b' })], dir: t.dir });
    await r.at(T0);
    r.state.ended = [{ conversation: SID2, tool: 'claude', profile: 'sub', until: T0 - 60_000, end: 'tool', self: true }]; // before it was seen: an older run
    r.deck.cards = [];
    r.state.pid = null;
    await r.at(T0 + 30_000);
    assert.deepEqual(r.deck.started.map((s) => [s.name, s.sessionId]).sort(), [['alpha', SID], ['beta', SID2]]);
  } finally {
    t.cleanup();
  }
});

test('a start of the service after a reboot reopens the lost sessions; one ended at the reboot by a signal too', async () => {
  const t = tmpDir('exitboot');
  try {
    const r = rig({ cards: [claude('alpha', { sessionId: SID })], dir: t.dir });
    await r.at(T0);
    // the reboot ended Claude Code by a signal: its end line has no `self`
    const after = rig({ cards: [], dir: t.dir });
    after.state.ended = [{ conversation: SID, tool: 'claude', profile: 'sub', until: T0 + 5_000, end: 'tool' }];
    await after.at(T0 + 60_000);
    assert.deepEqual(after.deck.started.map((s) => [s.name, s.mode, s.sessionId]), [['alpha', 'move', SID]]);
  } finally {
    t.cleanup();
  }
});

test('the run record of a session ended by /exit leaves an end line that says so; a kill does not', async () => {
  const box = sandbox('restore-exit');
  try {
    const { createRun, updateRun, removeRun, ranBefore } = await import('../../src/runs.mjs');
    const a = createRun({ profile: 'sub', cwd: box.home });
    updateRun(a.file, { sessionId: SID, status: 'ended', endReason: 'prompt_input_exit' });
    removeRun(a.file);
    const b = createRun({ profile: 'sub', cwd: box.home });
    updateRun(b.file, { sessionId: SID2, status: 'ended', endReason: 'other' });
    removeRun(b.file);
    const lines = ranBefore();
    assert.equal(lines.find((l) => l.conversation === SID).self, true);
    assert.equal(lines.find((l) => l.conversation === SID2).self, undefined);
  } finally {
    box.cleanup();
  }
});
