// The router's log got a line for every model request and was never cut: 18 MB and 320 000 lines in three weeks on a
// busy computer. It stays under LOG_MAX now: past it, router.log becomes router.log.1 (the one before goes), at a
// router's start and while it runs.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { sandbox } from '../server/helpers.mjs';
import { ownPort } from '../preview/ownports.mjs';
import { endOwnProcesses } from '../seal.mjs';

const box = sandbox('routerlogroll');
test.after(() => {
  endOwnProcesses();
  box.cleanup();
});
const { saveConfig } = await import('../../src/config.mjs');
const R = await import('../../src/router.mjs');
const { LOG_MAX, rollLog, rollingLog } = await import('../../src/router/logroll.mjs');
const { stateDir } = await import('../../src/paths.mjs');

const dir = () => {
  const d = fs.mkdtempSync(path.join(stateDir(), 'roll-'));
  return { d, file: path.join(d, 'router.log') };
};

test('a log under the limit is left as it is; one past it becomes .1 and the old .1 goes', () => {
  const { file } = dir();
  fs.writeFileSync(file, 'small\n');
  assert.equal(rollLog(file, 100), false);
  assert.equal(fs.readFileSync(file, 'utf8'), 'small\n');
  fs.writeFileSync(`${file}.1`, 'older\n');
  fs.writeFileSync(file, 'x'.repeat(100));
  assert.equal(rollLog(file, 100), true);
  assert.equal(fs.existsSync(file), false);
  assert.equal(fs.readFileSync(`${file}.1`, 'utf8'), 'x'.repeat(100), 'the old .1 is replaced');
  assert.equal(rollLog(path.join(path.dirname(file), 'none.log'), 100), false, 'no file: nothing to do, no throw');
});

test('the running writer rolls over by its own count and goes on in a new file', async () => {
  const { file } = dir();
  const write = rollingLog(file, 50);
  for (let i = 0; i < 4; i++) write(`line ${i} ${'y'.repeat(10)}`); // 18 bytes each: past 50 at the third
  await write.close();
  const kept = fs.readFileSync(`${file}.1`, 'utf8').split('\n').filter(Boolean);
  const now = fs.readFileSync(file, 'utf8').split('\n').filter(Boolean);
  assert.deepEqual(kept.map((l) => l.split(' ')[1]), ['0', '1', '2']);
  assert.deepEqual(now.map((l) => l.split(' ')[1]), ['3']);
  if (process.platform !== 'win32') assert.equal(fs.statSync(file).mode & 0o777, 0o600); // Windows has no mode bits
});

test('a writer opened on a log past the limit starts a new file', async () => {
  const { file } = dir();
  fs.writeFileSync(file, 'z'.repeat(60));
  const write = rollingLog(file, 50);
  write('fresh');
  await write.close();
  assert.equal(fs.readFileSync(file, 'utf8'), 'fresh\n');
  assert.equal(fs.readFileSync(`${file}.1`, 'utf8'), 'z'.repeat(60));
});

test('a router start rolls a log past LOG_MAX over before the child gets it', async () => {
  saveConfig({ router: { port: await ownPort() } });
  const file = path.join(stateDir(), 'router.log');
  fs.writeFileSync(file, 'o'.repeat(LOG_MAX), { mode: 0o600 });
  const spawnImpl = () => {
    throw Object.assign(new Error('spawn ENOMEM'), { code: 'ENOMEM' });
  };
  await assert.rejects(R.ensureRouter({ say: () => {}, spawnImpl }), /ENOMEM/);
  assert.equal(fs.statSync(`${file}.1`).size, LOG_MAX, 'the long log is kept once as router.log.1');
  assert.equal(fs.statSync(file).size, 0, 'the child writes into a new router.log');
});
