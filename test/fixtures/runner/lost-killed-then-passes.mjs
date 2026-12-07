// For test/runner.test.mjs: a file whose process is killed by a signal under the runner (NODE_TEST_CONTEXT is set
// there) before any test ran, as a test file ended by another process is; run again by itself it passes whole. Node
// counts the first end as a failure of the file, so the run fails for it, and the runner says so.
import { test } from 'node:test';

if (process.env.NODE_TEST_CONTEXT) process.kill(process.pid, 'SIGKILL');
test('first', () => {});
test('second', () => {});
