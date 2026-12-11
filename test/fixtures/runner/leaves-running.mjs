// For test/runner-ends.test.mjs: a file whose test passes and leaves a process running that holds none of its output
// (its own session, no pipe): Node reports the file and the run ends, but before the runner ended what its run left,
// that process lived on. Its pid goes to leaves-running.pids in its temporary folder.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

test('passes, leaving a process running in a session of its own', () => {
  const c = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore', detached: true });
  c.unref();
  fs.appendFileSync(path.join(os.tmpdir(), 'leaves-running.pids'), `${c.pid}\n`);
});
