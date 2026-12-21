// The daily backup: its slot rule, its place among the automations (started, never awaited by the tick), and a run to a
// folder that keeps the newest N and opens with the recovery code shown once at set-up.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { decide } from '../../src/backup/schedule.mjs';
import { createAutomation } from '../../src/automation/index.mjs';
import { fakeCtx, fakeDeck, tmpDir } from '../automation/helpers.mjs';

const local = (y, m, d, h, mi) => new Date(y, m, d, h, mi).getTime();
const S = { target: { kind: 'folder', path: '/b' }, daily: '03:30', since: local(2026, 11, 1, 0, 0) };

test('the slot rule: once a day at its time, a missed day made up once, nothing before it was set up', () => {
  assert.deepEqual(decide({ settings: S, data: {}, now: local(2026, 11, 20, 3, 0) }).actions.length, 1, 'yesterday\'s slot was never made');
  const at = local(2026, 11, 20, 3, 31);
  const a = decide({ settings: S, data: { last: local(2026, 11, 19, 3, 30) }, now: at });
  assert.deepEqual(a.actions, [{ type: 'backup', slot: local(2026, 11, 20, 3, 30) }]);
  assert.deepEqual(decide({ settings: S, data: a.data, now: at + 3600_000 }).actions, [], 'once');
  assert.deepEqual(decide({ settings: { ...S, since: at }, data: {}, now: at + 60_000 }).actions, [], 'set up after today\'s time: tomorrow');
  assert.deepEqual(decide({ settings: { ...S, daily: null }, data: {}, now: at }).actions, []);
  assert.deepEqual(decide({ settings: { ...S, target: null }, data: {}, now: at }).actions, []);
});

test('in the automations: the tick starts the backup at its time and does not wait for it', async () => {
  const t = tmpDir('bk-auto');
  const at = local(2026, 11, 20, 3, 31);
  let started = 0;
  let finish;
  const f = fakeCtx({ deck: fakeDeck([]), stateDir: t.dir, now: () => at, backupNow: () => { started++; return new Promise((r) => (finish = r)); } });
  f.ctx.saveConfig({ backup: { target: { kind: 'folder', path: path.join(t.dir, 'b') }, daily: '03:30', since: local(2026, 11, 19, 12, 0) } });
  const a = createAutomation(f.ctx);
  try {
    await a.tick(at);
    assert.equal(started, 1, 'started');
    await a.tick(at + 1000);
    assert.equal(started, 1, 'not twice for one slot');
    finish({ where: 'the folder b', left: [] });
    await new Promise((r) => setImmediate(r));
    assert.ok(a.activity.recent(10).some((e) => e.automation === 'backup' && /made the daily backup to the folder b/.test(e.did)));
  } finally {
    a.close?.();
    t.cleanup();
  }
});

test('a run to a folder: the newest N stay, the record says it, the code shown at set-up opens it', async () => {
  const { gitWorld } = await import('../workspace/gitfix.mjs');
  const w = gitWorld('bk-run');
  const c = w.computer('alpha');
  c.use();
  try {
    fs.mkdirSync(path.join(c.env.HOPRIG_STATE_DIR), { recursive: true });
    fs.writeFileSync(path.join(c.env.HOPRIG_STATE_DIR, 'chats.json'), '[{"id":"c1"}]');
    const { setUpBackup, backupNow, backupStatus, readLast } = await import('../../src/backup/run.mjs');
    const dir = path.join(c.home, 'backups');
    const s = await setUpBackup({ target: { kind: 'folder', path: dir }, keep: 2, daily: '03:30' });
    assert.match(s.code, /^([A-Z2-7]{4}-){6}[A-Z2-7]{2}$/);
    const again = await setUpBackup({ keep: 2 });
    assert.equal(again.code, undefined, 'the code is shown once, and the key stays');
    const st = backupStatus();
    assert.equal(st.sealed, 'code');
    assert.ok(!JSON.stringify(st).includes(s.code.slice(0, 9)), 'the status never holds the code');
    const t0 = Date.UTC(2026, 11, 20, 3, 30);
    for (let i = 0; i < 3; i++) await backupNow({ now: t0 + i * 86400_000, deps: { gateway: null } });
    const names = fs.readdirSync(dir).sort();
    assert.equal(names.length, 2, names.join());
    assert.match(names[0], /^hoprig-20261221-/);
    assert.equal(readLast().ok, true);
    assert.deepEqual(fs.readdirSync(path.join(c.env.HOPRIG_STATE_DIR, 'backup', 'out')), [], 'no file is left behind');
    const { lookBackup } = await import('../../src/backup/restore.mjs');
    const v = await lookBackup({ file: path.join(dir, names[1]), secret: s.code, dir: c.ws, home: c.home });
    assert.ok(v.groups.some((g) => g.id === 'records'));
    // a target that fails: said in the record, nothing left behind
    await assert.rejects(backupNow({ now: t0 + 9e8, deps: { gateway: null, target: { where: 'a broken place', put: async () => { throw new Error('the disk is full'); }, list: async () => [] } } }), /disk is full/);
    assert.deepEqual(readLast(), { at: t0 + 9e8, ok: false, where: 'a broken place', error: 'the disk is full' });
  } finally {
    w.cleanup();
  }
});
