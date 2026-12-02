// For test/runner.test.mjs: a file that never ends. Its test starts a child that keeps this process's output pipe open,
// then stops its own one thread for ever, so no timer fires and --test-timeout never ends the test. Only the runner's
// limit of a whole file ends it, with the child. Each run adds a line to never-ends.runs in its temporary folder (the
// test hands in a folder of its own as TMPDIR), and the child's pid to never-ends.pids.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

fs.appendFileSync(path.join(os.tmpdir(), 'never-ends.runs'), 'run\n');

test('starts a child that holds the output pipe, then never ends', () => {
  const c = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: ['ignore', 'inherit', 'inherit'] });
  fs.appendFileSync(path.join(os.tmpdir(), 'never-ends.pids'), `${c.pid}\n`);
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0);
});
