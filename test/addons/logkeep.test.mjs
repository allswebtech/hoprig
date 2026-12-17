// The gateway's output log (addons/<id>.log, written by its service: systemd's append:) was never cut: 35 MB and
// 640 000 lines on a busy computer. The dashboard's upkeep keeps each add-on log under LOG_MAX, in place, so that the
// program that has it open goes on writing into the same file.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { createAutomation } from '../../src/automation/index.mjs';
import { KEEP_EVERY_MS, keepAddonLogs } from '../../src/addons/logkeep.mjs';
import { trimInPlace } from '../../src/router/logroll.mjs';
import { fakeCtx, fakeDeck, tmpDir } from '../automation/helpers.mjs';

test('a log another program appends to is trimmed in place: its next line starts the emptied file', () => {
  const t = tmpDir('logkeep-inplace');
  try {
    const file = path.join(t.dir, 'gw.log');
    const fd = fs.openSync(file, 'a', 0o600); // as the service opens it (append)
    try {
      fs.writeSync(fd, 'w'.repeat(100));
      assert.equal(trimInPlace(file, 200), false, 'under the limit: left as it is');
      assert.equal(trimInPlace(file, 100), true);
      assert.equal(fs.readFileSync(`${file}.1`, 'utf8'), 'w'.repeat(100), 'the old part is kept once');
      assert.equal(fs.statSync(file).size, 0);
      fs.writeSync(fd, 'next\n');
      assert.equal(fs.readFileSync(file, 'utf8'), 'next\n', 'the writer goes on at the start, with no hole');
    } finally {
      fs.closeSync(fd);
    }
    assert.equal(trimInPlace(path.join(t.dir, 'none.log'), 1), false, 'no file: nothing to do, no throw');
  } finally {
    t.cleanup();
  }
});

test('only the .log files of the add-ons folder past the limit are trimmed', () => {
  const t = tmpDir('logkeep-dir');
  try {
    fs.writeFileSync(path.join(t.dir, 'big.log'), 'b'.repeat(60));
    fs.writeFileSync(path.join(t.dir, 'small.log'), 's'.repeat(10));
    fs.writeFileSync(path.join(t.dir, 'link.json'), 'j'.repeat(60));
    assert.deepEqual(keepAddonLogs({ dir: t.dir, max: 50 }), ['big.log']);
    assert.equal(fs.statSync(path.join(t.dir, 'small.log')).size, 10);
    assert.equal(fs.statSync(path.join(t.dir, 'link.json')).size, 60);
    assert.deepEqual(keepAddonLogs({ dir: path.join(t.dir, 'none'), max: 50 }), [], 'no folder: nothing');
  } finally {
    t.cleanup();
  }
});

test('the upkeep looks at the add-on logs of its own state folder at most once every KEEP_EVERY_MS', async () => {
  const t = tmpDir('logkeep-tick');
  try {
    let clock = 1000;
    const calls = [];
    const { ctx } = fakeCtx({ deck: fakeDeck([]), stateDir: t.dir, now: () => clock, keepLogs: (o) => calls.push(o.dir), keepBrain: async () => ({}) });
    const a = createAutomation(ctx);
    await a.tick();
    await a.tick();
    assert.deepEqual(calls, [path.join(t.dir, 'addons')]);
    clock += KEEP_EVERY_MS;
    await a.tick();
    assert.equal(calls.length, 2);
  } finally {
    t.cleanup();
  }
});
