// TIAACTS-11: a move leaves the old provider's limit line on the screen until the session writes more. A line seen only
// on the screen of a session moved to the provider it is on now, with no turn ended there since the move and that
// provider not marked at its limit since, is that old line: the Home card has no limit and offers no Continue (as the
// Operator reads it, src/operator/sources.mjs). A limit after the move, or one with no move, still shows.
import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { sandbox } from './helpers.mjs';

const box = sandbox('deck-moved-limit');
test.after(() => box.cleanup());
const { Deck } = await import('../../src/server/deck.mjs');
const { createRun, removeRun, updateRun } = await import('../../src/runs.mjs');
const { noteMove } = await import('../../src/movelog.mjs');
const { markLimited } = await import('../../src/autoswitch.mjs');

const SCREEN = '❯ hello there\n  ⎿  You have hit your 5-hour limit · resets 11:26am (UTC)\n● Usage limit reached · set to continue automatically at 11:26am\n';
const TERM = 'pty-0123456789ab';
const cwd = path.join(box.workspace, 'shop');

async function cardOf(session, patch = {}) {
  const { file } = createRun({ profile: 'planb', cwd });
  updateRun(file, { termId: TERM, status: 'waiting', ...patch });
  const term = { id: TERM, session, pid: process.pid, cwd, attached: false, created: 1, activity: 1, command: 'node', active: true };
  const deck = new Deck({ backend: { list: async () => [term], capture: async () => SCREEN }, config: () => ({}), profiles: () => [] });
  const [card] = await deck.list();
  removeRun(file);
  return card;
}

test('TIAACTS-11: after a move to the provider it is on, the old limit line on the screen is no limit', async () => {
  noteMove({ session: 'shop', from: 'plana', to: 'planb', at: Date.now() - 5_000 });
  assert.equal((await cardOf('shop')).limit, null);
});

test('TIAACTS-11: a limit after the move, or with no move at all, still shows', async () => {
  noteMove({ session: 'cart', from: 'plana', to: 'planb', at: Date.now() - 60_000 });
  assert.ok((await cardOf('cart', { stopAt: Date.now() - 1_000 })).limit, 'a turn ended on planb since the move');
  noteMove({ session: 'menu', from: 'plana', to: 'planb', at: Date.now() - 60_000 });
  markLimited('planb', { until: Date.now() + 3600_000, reason: 'rate_limit', text: 'limit' });
  assert.ok((await cardOf('menu')).limit, 'planb was marked at its limit since the move');
  assert.ok((await cardOf('never-moved')).limit);
  noteMove({ session: 'again', from: 'planb', to: 'planb', at: Date.now() - 5_000 });
  assert.ok((await cardOf('again')).limit, 'a restart in place on the same provider: its line is its own');
});
