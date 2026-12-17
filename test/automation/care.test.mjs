// Updates and idle care.
import assert from 'node:assert/strict';
import test from 'node:test';
import * as idle from '../../src/automation/idle.mjs';
import * as updates from '../../src/automation/updates.mjs';
import { createUpdater } from '../../src/automation/updater.mjs';
import { claude, fakeDeck, fakeItem, recorder, shell } from './helpers.mjs';

const H = 3600_000;
const MIN = 60_000;

// ---- updates ----

test('updates: a look every 6 hours in both modes, never while a session works; a wait is tried again in 10 minutes', () => {
  assert.deepEqual(updates.decide({ cards: [claude('w', { status: 'working' })], data: {}, now: 10 * H }).actions, []);
  assert.deepEqual(updates.decide({ cards: [claude('w', { status: 'starting' })], data: {}, now: 10 * H }).actions, []);
  const r = updates.decide({ cards: [claude('w', { status: 'waiting' })], data: {}, now: 10 * H });
  assert.deepEqual(r.actions, [{ type: 'check' }]);
  assert.deepEqual(updates.decide({ cards: [], data: r.data, now: 16 * H - 1 }).actions, []);
  assert.deepEqual(updates.decide({ cards: [], data: r.data, now: 16 * H }).actions, [{ type: 'check' }]);
  const waiting = { ...r.data, retryAt: 10 * H + 10 * MIN };
  assert.deepEqual(updates.decide({ cards: [], data: waiting, now: 10 * H + 10 * MIN - 1 }).actions, []);
  const again = updates.decide({ cards: [], data: waiting, now: 10 * H + 10 * MIN });
  assert.deepEqual(again.actions, [{ type: 'check' }]);
  assert.equal(again.data.retryAt, 0);
});

test('updates: on a computer whose sessions always work, a look a whole period late goes while they work', () => {
  // Seen on a main computer: lanes worked day and night, so in nine days it looked twice by itself, and every new
  // version came from the owner's own Update now. Only the look goes; each install still waits for its quiet moment.
  const working = [claude('w', { status: 'working' })];
  const data = { lastCheckAt: 10 * H };
  assert.deepEqual(updates.decide({ cards: working, data, now: 16 * H }).actions, [], 'due: it waits for a quiet tick first');
  assert.deepEqual(updates.decide({ cards: working, data, now: 22 * H - 1 }).actions, []);
  const r = updates.decide({ cards: working, data, now: 22 * H });
  assert.deepEqual(r.actions, [{ type: 'check' }]);
  assert.equal(r.data.lastCheckAt, 22 * H);
  assert.deepEqual(updates.decide({ cards: working, data: r.data, now: 28 * H }).actions, [], 'the next one waits again');
});

const row = (id, o = {}) => ({ id, title: id, installed: '1.0.0', latest: '1.1.0', updateAvailable: true, canUpdate: true, auto: true, ...o });

test('updates: manual tells once per new version (only with notify on) and never installs; auto updates what may update itself', () => {
  const rows = [row('opencode'), row('hoprig', { auto: false }), row('codex', { installed: null }), row('cloudflared', { updateAvailable: false })];
  assert.deepEqual(updates.afterCheck({ rows, settings: { mode: 'manual', notify: false }, data: {} }).actions, []);
  let r = updates.afterCheck({ rows, settings: { mode: 'manual', notify: true }, data: {} });
  assert.deepEqual(r.actions.map((a) => `${a.type}:${a.id}`), ['tell:opencode', 'tell:hoprig'], 'not installed and up to date are not told');
  assert.deepEqual(updates.afterCheck({ rows, settings: { mode: 'manual', notify: true }, data: r.data }).actions, [], 'already told');
  r = updates.afterCheck({ rows: [row('opencode', { latest: '1.2.0' })], settings: { mode: 'manual', notify: true }, data: r.data });
  assert.deepEqual(r.actions.map((a) => a.latest), ['1.2.0'], 'a newer one is told again');
  r = updates.afterCheck({ rows, settings: { mode: 'auto', notify: false }, data: {} });
  assert.deepEqual(r.actions.map((a) => `${a.type}:${a.id}`), ['update:opencode', 'tell:hoprig'], 'a row that may not update itself (a git checkout of Hoprig: auto false) is told; a missing tool is never installed');
  r = updates.afterCheck({ rows, settings: { mode: 'auto', notify: true }, data: {} });
  assert.deepEqual(r.actions.map((a) => `${a.type}:${a.id}`), ['update:opencode', 'tell:hoprig'], 'what may not update itself is still told');
});

test('updates: the settings, and the old Claude-only setting read once into them', () => {
  assert.deepEqual(updates.readUpdateSettings({}), { mode: 'auto', notify: false }, 'Automatic where the owner never chose');
  assert.deepEqual(updates.readUpdateSettings({ automation: { updates: { claude: 'auto' } } }), { mode: 'manual', notify: false, itemModes: { claude: 'auto' } }, 'the old "auto" was Claude Code\'s only');
  assert.deepEqual(updates.readUpdateSettings({ automation: { updates: { claude: 'notify' } } }), { mode: 'manual', notify: true });
  assert.deepEqual(updates.readUpdateSettings({ automation: { updates: { claude: 'off' } } }), { mode: 'manual', notify: false });
  assert.deepEqual(updates.readUpdateSettings({ updates: { mode: 'auto', notify: true }, automation: { updates: { claude: 'off' } } }), { mode: 'auto', notify: true }, 'the new one wins');
  assert.deepEqual(updates.readUpdateSettings({ updates: { mode: 'sometimes' } }), { mode: 'manual', notify: false }, 'an "updates" someone wrote is not a choice never made');
  assert.deepEqual(updates.readUpdateSettings({ updates: { mode: 'manual', notify: false } }), { mode: 'manual', notify: false }, 'his choice is kept');
  let saved = null;
  const cfg = { automation: { retry: { enabled: true }, updates: { claude: 'auto' } } };
  assert.equal(updates.migrateUpdates(cfg, (p) => { saved = p; }), true);
  assert.deepEqual(saved, { updates: { mode: 'manual', notify: false, itemModes: { claude: 'auto' } }, automation: { retry: { enabled: true } } });
  assert.equal(updates.migrateUpdates({ automation: { retry: {} } }, () => assert.fail('nothing to move')), false);
  assert.deepEqual(updates.cleanUpdateSettings({ mode: 'auto' }, { mode: 'manual', notify: true }), { mode: 'auto', notify: true });
  assert.throws(() => updates.cleanUpdateSettings({ mode: 'always' }, {}), /"manual" or "auto"/);
  assert.throws(() => updates.cleanUpdateSettings({ notify: 'yes' }, {}), /on or off/);
  assert.throws(() => updates.cleanUpdateSettings({ claude: 'auto' }, {}), /not an update setting/);
  assert.deepEqual(updates.fromLegacy('notify'), { itemModes: { claude: null }, notify: true });
  assert.deepEqual(updates.fromLegacy('off'), { itemModes: { claude: null }, notify: false });
  assert.deepEqual(updates.fromLegacy('auto'), { itemModes: { claude: 'auto' } });
  // Whatever the settings were, an old caller's value takes effect and reads back as sent; Claude Code gets its own
  // mode only where it must differ from the mode for everything.
  const starts = [
    { mode: 'manual', notify: false }, { mode: 'manual', notify: true }, { mode: 'auto', notify: false }, { mode: 'auto', notify: true },
    { mode: 'manual', notify: true, itemModes: { claude: 'auto' } }, { mode: 'auto', notify: false, itemModes: { claude: 'manual' } },
  ];
  for (const s of starts) {
    for (const v of ['off', 'notify', 'auto']) {
      const next = updates.cleanUpdateSettings(updates.fromLegacy(v, s), s);
      assert.equal(updates.legacyValue(next), v, `${JSON.stringify(s)} + ${v}`);
      if (v !== 'auto') assert.equal(next.notify, v === 'notify', `${v} sets telling`);
      if (v !== 'auto' && s.mode === 'manual') assert.equal(next.itemModes, undefined, `${v} pins no choice the owner never made`);
    }
  }
  assert.deepEqual(updates.cleanUpdateSettings(updates.fromLegacy('off', { mode: 'manual', notify: true }), { mode: 'manual', notify: true }), { mode: 'manual', notify: false });
  assert.throws(() => updates.fromLegacy('always'), /off, notify, auto/);
  assert.equal(updates.legacyValue({ mode: 'auto', notify: false }), 'auto');
  assert.equal(updates.legacyValue({ mode: 'manual', notify: true }), 'notify');
  assert.equal(updates.legacyValue({ mode: 'manual', notify: false }), 'off');
  assert.equal(updates.legacyValue({ mode: 'manual', notify: false, itemModes: { claude: 'auto' } }), 'auto');
  assert.equal(updates.legacyValue({ mode: 'auto', notify: false, itemModes: { claude: 'manual' } }), 'off');
});

/** An updater over stand-in items, for the apply tests. */
function updaterOf(items, cards = [], rec = recorder()) {
  let cfg = { updates: { mode: 'auto' } };
  const u = createUpdater({ items, cards: async () => cards, config: () => cfg, saveConfig: (p) => (cfg = { ...cfg, ...p }), record: rec.record, notify: rec.notify });
  return { u, rec };
}

test('updates apply: Automatic updates only at a safe moment; a wait is logged once per version and tried again', async () => {
  const newer = { installed: '2.1.0', latest: '2.2.0', method: 'native', updateAvailable: true, canUpdate: true };
  let working = true;
  const item = fakeItem('opencode', { title: 'OpenCode', info: newer, autoBlocked: () => (working ? '1 working OpenCode session' : null) });
  const rec = recorder();
  const { u } = updaterOf([item], [], rec);
  let data = { lastCheckAt: 5 };
  const ctx = () => ({ updater: u, record: rec.record, notify: rec.notify, settings: { mode: 'auto', notify: false }, data, save: (d) => { data = d; }, now: () => 1000 });
  await updates.apply([{ type: 'check' }], ctx());
  assert.equal(item.calls.update, 0);
  assert.match(rec.entries[0].outcome, /postponed: 1 working OpenCode session/);
  assert.equal(data.retryAt, 1000 + updates.RETRY_MS, 'tried again in 10 minutes');
  await updates.apply([{ type: 'check' }], ctx());
  assert.equal(rec.entries.length, 1, 'the same wait is not logged again');
  working = false;
  await updates.apply([{ type: 'check' }], ctx());
  assert.equal(item.calls.update, 1);
  assert.match(rec.entries[1].outcome, /ok: now 2\.2\.0/);
  assert.deepEqual([rec.notes[0].title, rec.notes[0].message], ['Updated by itself', 'OpenCode 2.2.0'], 'one notice for the run');
  assert.deepEqual(data.waiting, {});
});

test('updates apply: a failed look is logged as the item\'s error, not thrown; a refused update is reported', async () => {
  const broken = fakeItem('codex', { fail: 'offline' });
  const bad = fakeItem('opencode', { info: { installed: '2.3.0', latest: '2.4.0', updateAvailable: true, canUpdate: true }, update: () => ({ ok: false, output: 'npm error\nE404 no such version' }) });
  const rec = recorder();
  const { u } = updaterOf([broken, bad], [], rec);
  await updates.apply([{ type: 'check' }], { updater: u, record: rec.record, notify: rec.notify, settings: { mode: 'auto', notify: false }, data: {}, save: () => {}, now: () => 0 });
  assert.deepEqual(rec.entries.map((e) => e.outcome), ['failed: E404 no such version']);
  assert.equal((await u.view()).items[0].error, 'offline');
});

// ---- idle care ----

test('idle shells: only plain, unwatched shells quiet for longer than N hours', () => {
  const now = 100 * H;
  const cards = [
    shell('old', { activity: now - 13 * H }),
    shell('login', { activity: now - 13 * H, command: '-zsh' }),
    shell('fresh', { activity: now - 11 * H }),
    shell('build', { activity: now - 13 * H, command: 'make' }),
    shell('watched', { activity: now - 13 * H, attached: true }),
    claude('c', { activity: now - 50 * H }),
  ];
  const r = idle.decide({ cards, data: {}, now, settings: { shells: true, shellHours: 12, gateway: false, gatewayMinutes: 30 } });
  assert.deepEqual(r.actions.map((a) => a.session), ['old', 'login']);
  assert.deepEqual(idle.decide({ cards, data: {}, now, settings: { shells: false, shellHours: 12, gateway: false } }).actions, []);
});

test('idle gateway: stopped once after N unused minutes; a session on its account or in Auto keeps it', () => {
  const settings = { shells: false, gateway: true, gatewayMinutes: 30 };
  const addons = [{ id: 'trouteai', profile: 'api' }];
  let r = idle.decide({ cards: [claude('a', { profile: { name: 'api' } })], data: {}, now: 0, settings, addons });
  r = idle.decide({ cards: [], data: r.data, now: 30 * MIN, settings, addons });
  assert.deepEqual(r.actions, []);
  r = idle.decide({ cards: [claude('x', { profile: { name: 'auto' } })], data: r.data, now: 31 * MIN, settings, addons, autoOrder: ['sub', 'api'] });
  assert.deepEqual(r.actions, [], 'Auto mode may route to it');
  r = idle.decide({ cards: [], data: r.data, now: 61 * MIN + 1, settings, addons });
  assert.deepEqual(r.actions.map((a) => a.type), ['stop-gateway']);
  r = idle.decide({ cards: [], data: r.data, now: 200 * MIN, settings, addons });
  assert.deepEqual(r.actions, [], 'one stop per quiet spell');
});

test('idle apply: closes shells; stops only a gateway that runs', async () => {
  const deck = fakeDeck([shell('old')]);
  const rec = recorder();
  let stops = 0;
  let running = true;
  const addon = { id: 'trouteai', title: 'TRouteAI', status: async () => ({ running }), stop: async () => { stops++; return { ok: true }; } };
  await idle.apply([{ type: 'close-shell', session: 'old', idleMs: 13 * H }, { type: 'stop-gateway', addon: 'trouteai', idleMs: 31 * MIN }], { deck, addons: [addon], record: rec.record });
  assert.deepEqual(deck.killed, ['old']);
  assert.equal(stops, 1);
  running = false;
  await idle.apply([{ type: 'stop-gateway', addon: 'trouteai', idleMs: 31 * MIN }], { deck, addons: [addon], record: rec.record });
  assert.equal(stops, 1);
  assert.equal(rec.entries.length, 2, 'an already stopped gateway is not logged');
});
