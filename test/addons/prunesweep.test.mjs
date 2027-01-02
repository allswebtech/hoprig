// A gateway's superseded copy goes a day after it was retired without waiting for the next update: the add-ons sweep
// (at start, then hourly) removes it, never beside a job of that gateway and never one a process runs from.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { sandbox } from '../server/helpers.mjs';

const box = sandbox('addons-prune');
test.after(() => box.cleanup());
const { addonsFeature } = await import('../../src/addons/feature.mjs');
const { folderOf, readPointer, writePointer } = await import('../../src/addons/owncopy.mjs');
const { takeLock } = await import('../../src/codetools/lock.mjs');
const { toolsDir } = await import('../../src/paths.mjs');

const old = Date.now() - 2 * 24 * 3600_000;
function copies() {
  for (const n of ['1.0.0', '1.0.1', '1.0.2']) fs.mkdirSync(folderOf('gw', n), { recursive: true });
  writePointer('gw', { current: '1.0.2', previous: '1.0.1', retired: { '1.0.0': old } });
}
// Windows: which process runs from a folder cannot be read there (runningFrom answers null), and a folder that cannot be
// checked stays until the gateway's next update, so the sweep removes nothing.
const checked = process.platform !== 'win32';
const feature = () => addonsFeature({}, { addons: [{ id: 'gw', title: 'Gateway', gateway: true }], pruneMs: 0 });

test('the sweep removes a copy retired a day ago and keeps the current and the previous one', async () => {
  copies();
  await feature().sweep();
  assert.deepEqual(fs.readdirSync(path.dirname(folderOf('gw', '1.0.0'))).sort(), checked ? ['1.0.1', '1.0.2'] : ['1.0.0', '1.0.1', '1.0.2']);
  assert.deepEqual(readPointer('gw').retired, checked ? {} : { '1.0.0': old });
});

test('a copy a process runs from stays; so does any copy while the gateway has a job', { skip: process.platform !== 'linux' && 'which process runs from a folder is read from /proc here' }, async () => {
  copies();
  const dir = folderOf('gw', '1.0.0');
  const child = spawn(process.execPath, ['-e', 'console.log("up"); setInterval(() => {}, 1000)'], { cwd: dir, stdio: ['ignore', 'pipe', 'ignore'] });
  try {
    await new Promise((r) => child.stdout.once('data', r));
    await feature().sweep();
    assert.ok(fs.existsSync(dir), 'in use');
  } finally {
    child.kill();
    await new Promise((r) => child.once('close', r));
  }
  const f = feature();
  f.jobs.set('gw', { running: true });
  await f.sweep();
  assert.ok(fs.existsSync(dir), 'a job runs');
  f.jobs.delete('gw');
  await f.sweep();
  assert.equal(fs.existsSync(dir), false);
});

test('nothing is removed while an update in another process holds the gateway lock', async () => {
  copies();
  const release = await takeLock(path.join(toolsDir(), '.gw-update.lock'));
  await feature().sweep();
  assert.ok(fs.existsSync(folderOf('gw', '1.0.0')));
  release();
  await feature().sweep();
  assert.equal(fs.existsSync(folderOf('gw', '1.0.0')), !checked);
});
