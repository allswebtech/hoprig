// For test/runner.test.mjs: a file whose test passes and whose process ends, but which leaves a process that holds
// its output pipe and does not carry the file's mark (HOPRIG_TEST_MARK) nor stays under the file's process. The runner
// cannot find it, so it cannot end it; it must still name the file at the limit of a file. The process ends by itself
// after 20 s. Its pid goes to pipe-unmarked.pids in the temporary folder.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

test('passes, leaving a process without the mark that holds the output pipe', () => {
  const c = spawn('sh', ['-c', 'exec env -u HOPRIG_TEST_MARK sleep 20'], { stdio: ['ignore', 'inherit', 'inherit'], detached: true });
  c.unref();
  fs.appendFileSync(path.join(os.tmpdir(), 'pipe-unmarked.pids'), `${c.pid}\n`);
});
