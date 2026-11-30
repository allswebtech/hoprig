// What a person sees of the moves' cost (design E, E5): on Providers one shut fold "What the last moves cost" with the
// server's lines, only while there was a move today; on Home the moves by reason sit in the folded table. The page
// works nothing out: every word is the server's.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { byClass, texts } from '../chat/fakedom.mjs';

globalThis.localStorage = { getItem: () => null, setItem() {} };
globalThis.fetch = async () => ({ ok: true, status: 200, headers: { get: () => 'application/json' }, json: async () => ({}), text: async () => '{}' });
const A = await import('../../web/accounts.js');
const { weekView } = await import('../../web/workweek.js');

test('Providers: no move today, no fold; moves, one fold with each line', () => {
  assert.equal(A.movesFold([]), null);
  assert.equal(A.movesFold(undefined), null);
  const lines = ['12:40 Plan A to Plan B, wall ahead (4% left), 182k tokens without cache, first answer 9 s, then 96% from cache'];
  const el = A.movesFold(lines);
  assert.ok(texts(el).join(' ').includes('What the last moves cost'));
  assert.equal(byClass(el, 'mode-moves').length, 1);
  assert.ok(texts(el).join(' ').includes(lines[0]));
});

test('Providers: the fold comes right under the mode block, and the moves come with the settings answer', () => {
  const s = fs.readFileSync(new URL('../../web/accounts.js', import.meta.url), 'utf8');
  const body = s.slice(s.indexOf('function limitBody'), s.indexOf('/** Advanced: sessions'));
  assert.ok(body.indexOf('movesFold(moves)') > body.indexOf('autoModeBlock(auto.mode'), 'under the sentence');
  assert.ok(body.indexOf('movesFold(moves)') < body.indexOf("'Order of providers'"), 'before the order');
  assert.match(body, /moves = got\.autoMoves \|\| \[\]/);
  assert.match(fs.readFileSync(new URL('../../src/server/server.mjs', import.meta.url), 'utf8'), /autoMoves: recentMoveLines\(\{ arrow: ' to ', max: 3 \}\)/);
});

test('Home: the moves by reason are in the folded table, not on the line', () => {
  const week = { line: 'This week: 1 task. 2 moves, 364k tokens without cache.', table: { rows: [] }, alarm: null, overrides: [], cache: null, moves: 'Moves by reason: wall ahead 1, limit 1.' };
  const el = weekView(week);
  const table = byClass(el, 'use-week-table')[0];
  assert.ok(texts(table).join(' ').includes('Moves by reason: wall ahead 1, limit 1.'));
  assert.equal(byClass(weekView({ ...week, moves: undefined }), 'use-week-moves').length, 0);
});
