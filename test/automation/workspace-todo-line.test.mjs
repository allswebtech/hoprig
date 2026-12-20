// The upkeep's line "kept the workspace in step; 4 tools left alone (41 to decide)" was written at every round though
// nothing in it changed: it is written when what it says changed, or when the round did something
// (src/automation/workspacesync.mjs apply).
import assert from 'node:assert/strict';
import test from 'node:test';
import { apply } from '../../src/automation/workspacesync.mjs';

test('the line of things to decide is written only when it changed; a round that did something always says so', async () => {
  const lines = [];
  let data = { saidOnDemand: true };
  const round = async (repos, tools = ['a', 'b']) => {
    const ctx = { record: (l) => lines.push(l), notify: () => {}, save: (d) => (data = d), data, workspaceSync: async () => ({ repos, tools }) };
    await apply([{ type: 'sync', push: false }], ctx);
    return lines.length;
  };
  const todo = [{ label: 'shop', did: [], todo: [{ why: 'diverged' }] }];
  assert.equal(await round(todo), 1);
  assert.deepEqual(lines[0], { automation: 'workspace', did: 'kept the workspace in step; 2 tools left alone', outcome: '1 to decide' });
  assert.equal(await round(todo), 1, 'the same: no line');
  assert.equal(await round(todo, ['a']), 2, 'one tool less: said');
  assert.equal(await round([{ label: 'shop', did: [], todo: [{ why: 'diverged' }, { why: 'dirty' }] }], ['a']), 3, 'one more to decide: said');
  assert.equal(await round([{ label: 'shop', did: ['moved 2'], todo: [{ why: 'diverged' }, { why: 'dirty' }] }], ['a']), 4, 'it did something: said');
  assert.equal(await round([{ label: 'shop', did: [], todo: [] }], []), 5, 'all in step again: said once');
  assert.equal(await round([{ label: 'shop', did: [], todo: [] }], []), 6, 'a quiet round still says it ran, as before');
});
