import { renameSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';

// Loaded into each test file's own process (`node --test` hands its --import to them). Such a process sends its
// results to the runner through a pipe, and with --test-force-exit it ends as soon as the last result is handed over:
// where that pipe does not block (a socket pair on Linux, any pipe on macOS) the last result was sometimes lost, so a
// file's last test, its failure message included, was missing from the report. Writes that block are never lost.
// A file that tools/test.mjs --again runs once more by itself is no child of `node --test` and ends the same way
// (--test-force-exit, its report on a pipe): HOPRIG_TEST_ALONE says so.
if (process.env.NODE_TEST_CONTEXT || process.env.HOPRIG_TEST_ALONE === '1') {
  for (const stream of [process.stdout, process.stderr]) stream._handle?.setBlocking?.(true);
}

// Each test file's process says which file it is, so a trap of tools/test-traps.mjs that it reaches names it. Its
// children inherit the name.
if (process.env.NODE_TEST_CONTEXT && process.argv[1] && !process.env.HOPRIG_TEST_FILE) {
  const rel = relative(process.cwd(), process.argv[1]);
  process.env.HOPRIG_TEST_FILE = rel && !rel.startsWith('..') ? rel.split('\\').join('/') : process.argv[1];
}

// The record of this file's process for the limit of a whole file (tools/test-overtime.mjs): its pid, its file and the
// seal's mark that every process it starts carries (tools/test-seal.cjs sets it before this runs). When the process
// begins to exit (--test-force-exit calls process.exit once its tests are over), the record says so with the exit code:
// Node 26 may then hang in its own exit for ever (nodejs/node#67596: process.exit joins V8's worker threads while one
// of them waits for a garbage collection only the main thread can run), and the runner ends such a process within
// seconds instead of at the limit of a file.
if (process.env.NODE_TEST_CONTEXT && process.env.HOPRIG_TEST_WATCH) {
  const at = join(process.env.HOPRIG_TEST_WATCH, `${process.pid}.json`);
  const record = { file: process.env.HOPRIG_TEST_FILE || process.argv[1], pid: process.pid, mark: process.env.HOPRIG_TEST_MARK || null, at: Date.now() };
  const put = () => {
    writeFileSync(`${at}.part`, JSON.stringify(record));
    renameSync(`${at}.part`, at); // whole or not at all: the runner reads it at any moment
  };
  try {
    put();
    process.on('exit', (code) => {
      record.exit = { code, at: Date.now() };
      try {
        put();
      } catch {
        /* the limit of a whole file still holds */
      }
    });
  } catch {
    /* no record: this file has only the limit of each of its tests */
  }
}
