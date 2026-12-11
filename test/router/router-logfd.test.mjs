// The router's start opens its log for the child to write into, and closes it here once the child has it. A start that
// throws (a spawn that fails at once: ENOMEM, EMFILE and the like) closes it too: before, each such start left one file
// open in the process that asked for the router (the dashboard). Linux: the open files are read from /proc/self/fd.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { sandbox } from '../server/helpers.mjs';
import { ownPort } from '../preview/ownports.mjs';
import { endOwnProcesses } from '../seal.mjs';

const box = sandbox('routerlogfd');
// A start that did not throw (the code before this mend took no spawnImpl) started a real router, which lived on for
// hours: whatever this file started ends with it.
test.after(() => {
  endOwnProcesses();
  box.cleanup();
});
const LINUX = { skip: process.platform !== 'linux' && 'the open files are read from /proc' };
const { saveConfig } = await import('../../src/config.mjs');
const R = await import('../../src/router.mjs');
const { stateDir } = await import('../../src/paths.mjs');

const openLogs = () => fs.readdirSync('/proc/self/fd').filter((fd) => {
  try {
    return fs.readlinkSync(`/proc/self/fd/${fd}`) === path.join(stateDir(), 'router.log');
  } catch {
    return false;
  }
}).length;

test('a router start whose spawn throws closes the log it opened', LINUX, async () => {
  saveConfig({ router: { port: await ownPort() } });
  const before = openLogs();
  const spawnImpl = () => {
    throw Object.assign(new Error('spawn ENOMEM'), { code: 'ENOMEM' });
  };
  for (let i = 0; i < 3; i++) await assert.rejects(R.ensureRouter({ say: () => {}, spawnImpl }), /ENOMEM/);
  assert.equal(openLogs(), before, 'no log file is left open');
});
