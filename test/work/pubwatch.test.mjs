// The watch of Work's runs published another way (src/work/pubwatch.mjs): it looks only after the 30-minute look of
// the projects fetched (that look's file changed), never on a network loop of its own.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { publishWatch } from '../../src/work/pubwatch.mjs';

test('the check runs once at the start, then only when the look of the projects wrote its file again', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hoprig-pubwatch-'));
  test.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'workspace-instep.json');
  let n = 0;
  const w = publishWatch({ file: () => file, check: async () => (n += 1), log: () => {} });
  await w.tick();
  assert.equal(n, 1, 'the first look after a start');
  await w.tick();
  assert.equal(n, 1, 'nothing fetched since');
  fs.writeFileSync(file, '{}\n');
  await w.tick();
  assert.equal(n, 2, 'the look fetched');
  await w.tick();
  assert.equal(n, 2);
  const later = new Date(Date.now() + 60_000);
  fs.utimesSync(file, later, later);
  await w.tick();
  assert.equal(n, 3);
  const bad = publishWatch({ file: () => file, check: async () => {
    throw new Error('broken');
  }, log: (s) => (n += s.includes('broken') ? 10 : 0) });
  await bad.tick();
  assert.equal(n, 13, 'a failed check is logged, never thrown');
  w.close();
  bad.close();
});
