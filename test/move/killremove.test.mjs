// The old computer stopped inside enterMoved after its sealed backup and before the end of the removal: its providers are
// still on disk while it is in moved mode. At the next start the removal is finished from what the backup recorded.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { moveWorld } from './world.mjs';

const W = await moveWorld('hmove-killremove');
const { A } = W;
test.after(() => W.cleanup());

test('a cut between the backup and the end of the removal is finished at start; the backup still restores', async () => {
  A.use();
  const M = await import('../../src/move/moved.mjs');
  const prof = path.join(A.home, '.profiles');
  const names = fs.readdirSync(prof).filter((n) => n.endsWith('.env')).sort();
  assert.ok(names.length >= 4);
  // What a kill leaves: the backup is complete, the removal had not run (the files are put back as they were).
  const keep = names.map((n) => [n, fs.readFileSync(path.join(prof, n))]);
  await M.enterMoved({ to: { label: 'gamma', id: 'x' }, epoch: 1, gw: W.gwA, dir: A.ws, projects: A.projects, now: W.clock.t });
  for (const [n, b] of keep) fs.writeFileSync(path.join(prof, n), b, { mode: 0o600 });
  const meta = path.join(M.backupDir(), 'backup.json');
  const rec = JSON.parse(fs.readFileSync(meta, 'utf8'));
  assert.equal(rec.removing, undefined, 'a finished removal leaves no record of it');
  fs.writeFileSync(meta, JSON.stringify({ ...rec, removing: { files: names.map((n) => path.join(prof, n)), gateways: false } }));
  assert.equal(M.healRemoval(), true, 'the start finishes the removal');
  assert.deepEqual(fs.readdirSync(prof).filter((n) => n.endsWith('.env')), [], 'no provider of the old hub stays on disk');
  assert.equal(M.healRemoval(), false, 'a second start has nothing to do');
  const r = await M.restoreBackup({ typed: 'gamma', dir: A.ws, gw: W.gwA, now: W.clock.t + 1000 });
  assert.equal(r.ok, true);
  assert.deepEqual(fs.readdirSync(prof).filter((n) => n.endsWith('.env')).sort(), names, 'the backup puts them back');
});
