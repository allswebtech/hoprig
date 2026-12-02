// For test/runner.test.mjs: a file whose test passes and whose process then hangs in its own exit, as Node 26 may
// (nodejs/node#67596: process.exit waits for a V8 worker thread that waits for the main thread). Played by a listener
// of the exit that stops the one thread for ever; the runner's record of the process has said by then that it began to
// exit with code 0 (tools/test-flush.mjs registers its listener first).
import { test } from 'node:test';

process.on('exit', () => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0));

test('passes, then the process hangs in its exit', () => {});
