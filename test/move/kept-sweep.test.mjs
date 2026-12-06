// The hourly sweep removes a kept folder (N's own files from a confirm, provider files among them) when its seven days
// are over, never one with a journal (a cut confirm heals from it) nor the one a move in progress names.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { sandbox } from '../server/helpers.mjs';

const box = sandbox('movekeptsweep');
test.after(() => box.cleanup());
const { stateDir } = await import('../../src/paths.mjs');
const { sweepKept } = await import('../../src/move/kept.mjs');

test('a kept folder goes after seven days; one with a journal or in use stays', () => {
  const root = path.join(stateDir(), 'move-kept');
  const mk = (n, { journal = false } = {}) => {
    const d = path.join(root, n);
    fs.mkdirSync(path.join(d, 'providers'), { recursive: true });
    fs.writeFileSync(path.join(d, 'providers', 'a.env'), 'X=1\n');
    if (journal) fs.writeFileSync(path.join(d, 'journal.jsonl'), '{}\n');
    return d;
  };
  const old = mk('kept-20261101');
  const cut = mk('kept-20261102', { journal: true });
  const busy = mk('kept-20261103');
  const fresh = mk('kept-20261201');
  const other = mk('notes');
  const now = Date.now();
  const eightDays = (now - 8 * 24 * 3600_000) / 1000;
  for (const d of [old, cut, busy, other]) fs.utimesSync(d, eightDays, eightDays);
  assert.deepEqual(sweepKept({ now, busy }), ['kept-20261101']);
  assert.ok(!fs.existsSync(old));
  for (const d of [cut, busy, fresh, other]) assert.ok(fs.existsSync(d), d);
  assert.deepEqual(sweepKept({ now: now + 8 * 24 * 3600_000 }), ['kept-20261103', 'kept-20261201']);
});
