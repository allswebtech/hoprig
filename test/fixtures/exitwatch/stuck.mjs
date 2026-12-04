// For test/exitwatch.test.mjs: a stand-in for a long-lived process of Hoprig whose exit hangs, as Node 24 to 26 may
// (nodejs/node#67596: process.exit joins V8's worker threads while one of them waits for the main thread). Played by a
// listener of the exit that stops the one thread for ever, as test/fixtures/runner/exit-hangs.mjs does.
//   argv: how it ends, the watcher's wait in ms, a file it writes "<the watcher's pid or none> <now in ms>" into
//   stuck        hangs in its exit, no listener of SIGTERM (as the dashboard once its stop began)
//   stuck-term   hangs in its exit and keeps a listener of SIGTERM (as the router), so only SIGKILL ends it
//   stuck-alone  hangs in its exit and starts no watcher (the test starts one by hand)
//   clean        exits as it should
import fs from 'node:fs';
import { startExitWatch } from '../../../src/exitwatch.mjs';

const [how, wait, out] = process.argv.slice(2);
if (how === 'stuck-term') process.on('SIGTERM', () => {});
if (how !== 'clean') process.on('exit', () => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0));
// An affected version is named, so the stand-in plays it on every Node the tests run on.
const watcher = how === 'stuck-alone' ? null : startExitWatch({ version: '26.14.0', waitMs: Number(wait) });
fs.writeFileSync(`${out}.part`, `${watcher ?? 'none'} ${Date.now()}`);
fs.renameSync(`${out}.part`, out);
process.exit(0);
