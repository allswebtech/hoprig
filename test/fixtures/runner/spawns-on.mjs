// For test/runner-ends.test.mjs: a file that never ends and keeps starting processes that hold its output pipe, one
// every 20 ms (400 at most), each pid written to spawns-on.pids in its temporary folder. A runner that reads its table
// of processes once and then ends what it saw misses one started in between, which lives on with the pipe; the runner
// must end every one of them.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

test('keeps starting processes that hold the output pipe', async () => {
  setInterval(() => {}, 1000);
  for (let i = 0; i < 400; i++) {
    const c = spawn('sleep', ['300'], { stdio: ['ignore', 'inherit', 'inherit'] });
    fs.appendFileSync(path.join(os.tmpdir(), 'spawns-on.pids'), `${c.pid}\n`);
    await new Promise((r) => setTimeout(r, 20));
  }
  await new Promise(() => {});
});
