// Home's weekly line gets one part from Auto's moves (design E, E5): "2 moves, 364k tokens without cache", and the moves by
// reason behind the same press; a week with moves and no finished work still says them. Made-up records only.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

const state = fs.mkdtempSync(path.join(os.tmpdir(), 'hoprig-use-moves-'));
process.env.HOPRIG_STATE_DIR = state;
test.after(() => fs.rmSync(state, { recursive: true, force: true }));
const U = await import('../../src/work/use.mjs');

const NOW = Date.parse('2026-11-29T12:00:00.000Z');
const work = { id: 't1', at: new Date(NOW - 86_400_000).toISOString(), source: 'mission', kind: 'coder', tokens: 10_000, minutes: 10, first: true };
const move = (rule, at = NOW - 3600_000) => ({ v: 1, at: new Date(at).toISOString(), conv: 'abcd1234', from: 'Plan A', to: 'Plan B', rule, size: 182_000, first: { input: 2000, cacheRead: 0, cacheWrite: 180_000, ms: 9000 }, second: null });

test('the weekly line ends with the moves of the week and their tokens without cache', () => {
  const v = U.homeView([work], NOW, [move('W'), move('L')]);
  assert.match(v.line, /^This week: 1 task done, .* 2 moves, 364k tokens without cache\.$/);
  assert.equal(v.moves, 'Moves by reason: wall ahead 1, limit 1.');
});

test('no move this week: the line is as it was, no moves part', () => {
  const v = U.homeView([work], NOW, [move('W', NOW - 9 * 86_400_000)]);
  assert.doesNotMatch(v.line, /move/);
  assert.equal(v.moves, undefined);
});

test('moves and no finished work: the line says only the moves', () => {
  assert.equal(U.homeView([], NOW, [move('L')]).line, 'This week: 1 move, 182k tokens without cache.');
  assert.equal(U.homeView([], NOW, []), null);
});
