// For test/runner.test.mjs: a pid the system gives again. The file writes, beside its own record, the record of an
// earlier test file that had the same pid and began to exit 30 s ago (as tools/test-flush.mjs writes one), then lives
// through two looks of the runner. The runner must not end this file for the earlier one: it once did on macOS, and
// each such file was a "LOST FILE" that ended within 50 ms of its start.
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';

test('lives through two looks of the runner while the record of an earlier file names its pid', async () => {
  const now = Date.now();
  const earlier = { file: 'test/fixtures/runner/earlier-file.mjs', pid: process.pid, mark: null, at: now - 60_000, exit: { code: 0, at: now - 30_000 } };
  fs.writeFileSync(path.join(process.env.HOPRIG_TEST_WATCH, 'earlier-file.json'), JSON.stringify(earlier));
  await new Promise((r) => setTimeout(r, 12_000));
});
