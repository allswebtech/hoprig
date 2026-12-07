// For test/runner-ends.test.mjs (queue-a.mjs to queue-d.mjs): a file that, when it starts, adds its name to queue.runs
// in its temporary folder, starts a process that holds its output pipe (its pid to queue.pids) and then never ends.
// Run one at a time, the later files wait behind the first; at the limit of the whole run none of them may live on,
// and none may start while the runner ends the first.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

export function queued(name) {
  fs.appendFileSync(path.join(os.tmpdir(), 'queue.runs'), `${name}\n`);
  test(`${name}: holds the pipe and never ends`, async () => {
    const c = spawn('sleep', ['300'], { stdio: ['ignore', 'inherit', 'inherit'] });
    fs.appendFileSync(path.join(os.tmpdir(), 'queue.pids'), `${c.pid}\n`);
    setInterval(() => {}, 1000);
    await new Promise(() => {});
  });
}
