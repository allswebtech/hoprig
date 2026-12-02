// For test/runner.test.mjs: as exit-hangs.mjs, but one of its tests fails: a file that hung in its exit is never
// counted as passed when its own results say otherwise.
import { test } from 'node:test';

process.on('exit', () => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0));

test('passes', () => {});
test('fails, then the process hangs in its exit', () => {
  throw new Error('made-up failure before a hung exit');
});
