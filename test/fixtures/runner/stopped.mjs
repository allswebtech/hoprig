// For test/runner-ends.test.mjs: a file that never ends and has started a process in a session of its own; the run is
// stopped from outside (a signal to the runner) while it waits. Its own pid and its child's go to stopped.pids in its
// temporary folder, the child's first.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

test('waits until the run is stopped', async () => {
  const c = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore', detached: true });
  c.unref();
  fs.appendFileSync(path.join(os.tmpdir(), 'stopped.pids'), `${c.pid}\n${process.pid}\n`);
  await new Promise(() => setInterval(() => {}, 1000));
});
