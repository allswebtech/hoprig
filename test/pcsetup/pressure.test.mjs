// Health says memory pressure only when the dashboard's kept samples (server/memwatch.mjs) show it was high within the
// last hour; a computer that never waited for memory gets no line. A sample file of the test's own, never the real one.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { memoryChecks } from '../../src/pcsetup/status.mjs';

const sys = (o) => ({ platform: 'linux', exists: () => false, run: async () => ({ ok: false, stdout: '' }), ...o });

test('memory pressure: a Health line only when it was high in the last hour', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'psi-health-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'memory-pressure.jsonl');
  const now = Date.now();
  fs.writeFileSync(file, `${JSON.stringify({ at: now - 120_000, some: 3, full: 0 })}\n`);
  assert.equal((await memoryChecks(sys({ pressureFile: file }))).some((c) => c.id === 'pressure'), false);
  fs.appendFileSync(file, `${JSON.stringify({ at: now - 60_000, some: 27.4, full: 6 })}\n`);
  const line = (await memoryChecks(sys({ pressureFile: file }))).find((c) => c.id === 'pressure');
  assert.equal(line.status, 'warn');
  assert.match(line.detail, /^programs waited for memory 27 % of the minute at \d\d:\d\d: the computer was slow then$/);
  // No file, or not Linux: nothing.
  assert.equal((await memoryChecks(sys({ pressureFile: path.join(dir, 'none') }))).some((c) => c.id === 'pressure'), false);
  assert.equal((await memoryChecks(sys({ platform: 'win32', pressureFile: file }))).some((c) => c.id === 'pressure'), false);
});
