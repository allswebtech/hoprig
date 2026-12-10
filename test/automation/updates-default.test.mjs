// Automatic updates are on by default only on a computer whose config.json has no "updates": a choice the owner made,
// and the old Claude-only setting he had, are kept as they were. Nothing is written into config.json for the default.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { createAutomation } from '../../src/automation/index.mjs';
import { createUpdater } from '../../src/automation/updater.mjs';
import { migrateUpdates, readUpdateSettings } from '../../src/automation/updates.mjs';
import { fakeCtx, fakeDeck, fakeItem, tmpDir } from './helpers.mjs';

test('never chosen: Automatic; any updates he has is kept, Manual stays Manual', () => {
  assert.deepEqual(readUpdateSettings({}), { mode: 'auto', notify: false });
  assert.deepEqual(readUpdateSettings(null), { mode: 'auto', notify: false });
  assert.deepEqual(readUpdateSettings({ updates: { mode: 'manual', notify: false } }), { mode: 'manual', notify: false });
  assert.deepEqual(readUpdateSettings({ updates: { mode: 'manual', notify: true, itemModes: { claude: 'auto' } } }), { mode: 'manual', notify: true, itemModes: { claude: 'auto' } });
  assert.deepEqual(readUpdateSettings({ updates: { notify: true } }), { mode: 'manual', notify: true }, 'an "updates" without a mode is still his');
  // The old Claude-only setting was a choice too: read as before, Manual for everything else.
  for (const v of ['off', 'notify', 'auto']) assert.equal(readUpdateSettings({ automation: { updates: { claude: v } } }).mode, 'manual', v);
  let saved = null;
  migrateUpdates({ automation: { updates: { claude: 'off' } } }, (p) => { saved = p; });
  assert.deepEqual(saved.updates, { mode: 'manual', notify: false }, 'moved as Manual, not turned into Automatic');
});

test('the default writes nothing; the page shows Automatic and a change is saved as his choice', async () => {
  let cfg = {};
  const writes = [];
  const u = createUpdater({ items: [fakeItem('claude')], cards: async () => [], config: () => cfg, saveConfig: (p) => { writes.push(p); cfg = { ...cfg, ...p }; } });
  assert.equal((await u.view()).mode, 'auto');
  assert.deepEqual(writes, []);
  u.changeSettings({ mode: 'manual' });
  assert.deepEqual(cfg.updates, { mode: 'manual', notify: false });
  assert.equal((await u.view()).mode, 'manual');
});

test('a start looks for nothing in its first 10 minutes, so it runs no program by itself', async () => {
  const { decide, FIRST_LOOK_MS } = await import('../../src/automation/updates.mjs');
  const at = 50 * 3600_000;
  assert.deepEqual(decide({ cards: [], data: {}, now: at, startedAt: at }).actions, [], 'a dashboard that has never looked: not at its start');
  assert.deepEqual(decide({ cards: [], data: {}, now: at + FIRST_LOOK_MS - 1, startedAt: at }).actions, []);
  assert.deepEqual(decide({ cards: [], data: {}, now: at + FIRST_LOOK_MS, startedAt: at }).actions, [{ type: 'check' }]);
  const t = tmpDir('updfirst');
  try {
    let clock = 50 * 3600_000; // a computer that never looked: its last look counts as long ago
    const item = fakeItem('opencode', { info: { installed: '2.1.0', latest: '2.2.0', updateAvailable: true, canUpdate: true } });
    const f = fakeCtx({ deck: fakeDeck(), stateDir: t.dir, now: () => clock, updateItems: [item] });
    const a = createAutomation(f.ctx);
    for (let i = 0; i < 3; i++) await a.tick();
    assert.equal(item.calls.info, 0, 'the start and three ticks ask nothing');
    assert.equal(fs.existsSync(path.join(t.dir, 'automation', 'updates.json')), false, 'and write nothing');
    clock += FIRST_LOOK_MS;
    await a.tick();
    assert.equal(item.calls.update, 1, 'then Automatic, the default, installs it');
    await a.close();
  } finally {
    t.cleanup();
  }
});

test('a dashboard started on a computer that never chose looks and updates by itself; one with Manual does not', async () => {
  const H = 3600_000;
  for (const [cfg, updated] of [[{}, 1], [{ updates: { mode: 'manual', notify: false } }, 0]]) {
    const t = tmpDir('upddef');
    try {
      const item = fakeItem('opencode', { info: { installed: '2.1.0', latest: '2.2.0', updateAvailable: true, canUpdate: true } });
      const f = fakeCtx({ deck: fakeDeck(), stateDir: t.dir, now: () => 1000, updateItems: [item] });
      if (cfg.updates) f.ctx.saveConfig(cfg);
      const a = createAutomation(f.ctx);
      await a.tick(7 * H);
      assert.equal(item.calls.update, updated, JSON.stringify(cfg));
      assert.equal(f.config().updates ? f.config().updates.mode : undefined, cfg.updates ? 'manual' : undefined, 'the default is not written');
      await a.close();
    } finally {
      t.cleanup();
    }
  }
});
