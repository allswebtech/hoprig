// For test/runner.test.mjs: a file whose test passes and whose process ends, but whose child lives on with the file's
// output pipe open, so Node's runner would wait for that pipe for ever. Only the runner's limit of a whole file ends
// it, by the child. Each run adds a line to leaves-pipe.runs in its temporary folder, and the child's pid to
// leaves-pipe.pids.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

fs.appendFileSync(path.join(os.tmpdir(), 'leaves-pipe.runs'), 'run\n');

test('passes, leaving a child that holds the output pipe', () => {
  const c = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: ['ignore', 'inherit', 'inherit'] });
  c.unref();
  fs.appendFileSync(path.join(os.tmpdir(), 'leaves-pipe.pids'), `${c.pid}\n`);
});
