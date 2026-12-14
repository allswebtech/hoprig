// The one update plan (src/automation/updater.mjs) for the command, the page, Tia and the automatic rule: the order,
// a failure that stops it, items not used here left out, a git checkout never by itself, the 24-hour wait for a new
// Hoprig or TRouteAI, Claude Code only when Hoprig is its updater, the quiet moments and --now, Hoprig's switch kept
// across the restart, and TRouteAI's target. Stand-in items and stand-ins for the gateway's update (lane gwup's seam).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { ORDER, createUpdater, inOrder } from '../../src/automation/updater.mjs';
import * as updates from '../../src/automation/updates.mjs';
import { claudeUpdatesItself, gatewayItem, hoprigQuiet, toolItem } from '../../src/automation/updateitems.mjs';
import { fakeItem, tmpDir } from './helpers.mjs';

const newer = (o = {}) => ({ installed: '1.0.0', latest: '1.1.0', method: 'test', updateAvailable: true, canUpdate: true, ...o });
const settle = async (u) => {
  for (let i = 0; i < 400; i++) {
    const l = u.log(0);
    if (!l.running) return l;
    await new Promise((r) => setTimeout(r, 5));
  }
  throw new Error('the update did not end');
};
function make(items, o = {}) {
  let cfg = o.cfg || {};
  const rec = [];
  const notes = [];
  const u = createUpdater({ items, cards: async () => (typeof o.cards === 'function' ? o.cards() : o.cards || []), config: () => cfg, saveConfig: (p) => (cfg = { ...cfg, ...p }), record: (e) => rec.push(e), notify: (n) => notes.push(n), sleep: async () => {}, waitStepMs: 0, ...o.u });
  return { u, rec, notes };
}

test('the order: TRouteAI, Hoprig, the link helper, Claude Code, OpenCode, Codex', async () => {
  assert.deepEqual([...ORDER], ['trouteai', 'hoprig', 'cloudflared', 'claude', 'opencode', 'codex']);
  assert.deepEqual(inOrder(['codex', 'claude', 'hoprig', 'x', 'trouteai']), ['trouteai', 'hoprig', 'claude', 'codex', 'x']);
  const ran = [];
  const items = ['codex', 'claude', 'cloudflared', 'hoprig', 'trouteai'].map((id) => fakeItem(id, { info: newer(), update: () => (ran.push(id), { ok: true, version: '1.1.0' }) }));
  const { u } = make(items);
  const r = await u.start('all');
  assert.deepEqual(r.ids, ['trouteai', 'hoprig', 'cloudflared', 'claude', 'codex']);
  const l = await settle(u);
  assert.deepEqual(ran, r.ids);
  assert.equal(l.lines[0], '--- 1/5 trouteai ---', 'each step is counted');
  assert.deepEqual((await u.pendingUpdates()).map((p) => [p.id, p.when]), r.ids.map((id) => [id, 'auto']), 'the seam lists them in the same order');
});

// Until 11 Dec 2026 a failed or waiting step stopped the plan, so a TRouteAI that was never quiet (or always undone)
// kept Hoprig, the link helper and Claude Code from ever updating. No step depends on another one's outcome.
test('a step that fails or waits does not hold the others; only a stop asked for ends the plan', async () => {
  const ran = [];
  const items = [
    fakeItem('trouteai', { info: newer(), update: () => (ran.push('trouteai'), { ok: false, output: 'TRouteAI 1.2.0 did not become ready in 60 s. 1.1.13 and its database are back and ready.' }) }),
    fakeItem('hoprig', { info: newer(), update: () => (ran.push('hoprig'), { ok: true }) }),
    fakeItem('claude', { info: newer(), update: () => (ran.push('claude'), { ok: true }) }),
  ];
  const { u, rec } = make(items);
  await u.start('all');
  const l = await settle(u);
  assert.deepEqual(ran, ['trouteai', 'hoprig', 'claude']);
  assert.match(l.results.trouteai.error, /1\.1\.13 and its database are back/);
  assert.deepEqual([l.results.hoprig.ok, l.results.claude.ok], [true, true]);
  assert.equal(rec.length, 3, 'one Activity line for each step');
  // Automatic: the step that waits for its quiet moment is said in the log, the next ones go.
  ran.length = 0;
  items[0].quiet = async () => ({ why: 'TRouteAI answered a request 3 s ago' });
  const a = make(items);
  const r = await a.u.auto(['claude', 'hoprig', 'trouteai']);
  assert.deepEqual(ran, ['hoprig', 'claude']);
  assert.deepEqual([r.results.trouteai.waited, r.waited], ['TRouteAI answered a request 3 s ago', { id: 'trouteai', why: 'TRouteAI answered a request 3 s ago' }]);
  assert.match(a.u.log(0).lines.join('\n'), /trouteai waits for a quiet moment: TRouteAI answered a request 3 s ago\. Nothing changed; it is tried again later\./);
  // A stop asked for (Ctrl+C of hoprig update) while a step waits: nothing after it runs, and it says so.
  ran.length = 0;
  const c = make(items, { u: { sleep: async () => c.u.cancel() } });
  await c.u.start('all');
  const l2 = await settle(c.u);
  assert.deepEqual(ran, []);
  assert.deepEqual([l2.results.hoprig.skipped, l2.results.claude.skipped], [true, true]);
  assert.equal(l2.results.claude.error, 'not run: the update was stopped');
  delete items[0].quiet;
});

test('only what is used here: an unused item is never in a plan; TRouteAI that is not used has no row at all', async () => {
  const items = [
    Object.assign(fakeItem('trouteai', { info: { installed: null, latest: null, updateAvailable: false, canUpdate: false, used: false } }), { hideUnused: true }),
    fakeItem('codex', { info: newer({ used: false }) }),
    fakeItem('claude', { info: newer() }),
  ];
  const { u } = make(items);
  const v = await u.view();
  assert.deepEqual(v.items.map((r) => r.id), ['codex', 'claude'], 'no TRouteAI row on a computer that does not use it');
  const r = await u.start('all');
  assert.deepEqual(r.ids, ['claude']);
  assert.deepEqual(r.skipped, [{ id: 'codex', why: 'not used on this computer' }]);
  await settle(u);
  assert.equal(items[1].calls.update, 0);
  const a = updates.afterCheck({ rows: v.items, settings: { mode: 'auto', notify: false }, data: {}, now: 0 });
  assert.deepEqual(a.actions.map((x) => x.id), ['claude'], 'Automatic leaves it out too');
});

test('a git checkout of Hoprig is never updated by itself and never in all; an npm install is', async () => {
  const git = { info: newer({ method: 'git checkout', notInAll: 'a git checkout is updated on its own (Update now on its card)' }), autoOk: (i) => i.method === 'npm' };
  const { u } = make([fakeItem('hoprig', git)]);
  const v = await u.view();
  assert.equal(v.items[0].auto, false);
  assert.deepEqual((await u.start('all')).started, false);
  const a = updates.afterCheck({ rows: v.items, settings: { mode: 'auto', notify: false }, data: {}, now: 0 });
  assert.deepEqual(a.actions.map((x) => x.type), ['tell'], 'told, not installed');
  const npm = make([fakeItem('hoprig', { info: newer({ method: 'npm' }), autoOk: (i) => i.method === 'npm' })]);
  assert.equal((await npm.u.view()).items[0].auto, true);
});

test('a new Hoprig, TRouteAI or Claude Code waits 24 hours by itself; Update now does not wait', async () => {
  const H = 3600_000;
  const rows = [
    { id: 'hoprig', title: 'Hoprig', installed: '0.4.27', latest: '0.4.28', updateAvailable: true, canUpdate: true, auto: true, used: true },
    { id: 'trouteai', title: 'TRouteAI', installed: '1.1.13', latest: '1.2.0', updateAvailable: true, canUpdate: true, auto: true, used: true },
    { id: 'claude', title: 'Claude Code', installed: '2.1.341', latest: '2.1.342', updateAvailable: true, canUpdate: true, auto: true, used: true },
  ];
  const s = { mode: 'auto', notify: false };
  let r = updates.afterCheck({ rows, settings: s, data: {}, now: 100 * H });
  assert.deepEqual(r.actions.map((a) => `${a.type}:${a.id}`), ['hold:hoprig', 'hold:trouteai', 'hold:claude'], 'Claude Code installed by Hoprig waits a day too');
  assert.equal(r.actions[0].until, 124 * H);
  assert.equal(r.actions[2].until, 124 * H);
  r = updates.afterCheck({ rows, settings: s, data: r.data, now: 123 * H });
  assert.deepEqual(r.actions.map((a) => a.type), ['hold', 'hold', 'hold'], 'first seen counts: still under a day');
  r = updates.afterCheck({ rows, settings: s, data: r.data, now: 124 * H });
  assert.deepEqual(r.actions.map((a) => a.type), ['update', 'update', 'update']);
  // A version its source says came out two days ago goes at once.
  const out = updates.afterCheck({ rows: [{ ...rows[0], releasedAt: 50 * H }], settings: s, data: {}, now: 100 * H });
  assert.deepEqual(out.actions.map((a) => a.type), ['update']);
  // Three new versions 10 hours apart (Claude Code often comes out more than once a day): the clock starts at the
  // first and does not start again, and 24 hours after the first the newest one known then is installed. The same rule
  // for all three.
  for (const row of rows) {
    const [maj, min, pat] = row.latest.split('.').map(Number);
    const v = (k) => `${maj}.${min}.${pat + k}`;
    let data = {};
    const look = (k, at) => {
      const res = updates.afterCheck({ rows: [{ ...row, latest: v(k) }], settings: s, data, now: at * H });
      data = res.data;
      return res.actions.map((a) => `${a.type}:${a.latest}${a.until ? `@${a.until / H}` : ''}`);
    };
    assert.deepEqual(look(0, 0), [`hold:${v(0)}@24`], row.id);
    assert.deepEqual(look(1, 10), [`hold:${v(1)}@24`], `${row.id}: a newer one keeps the first one's clock`);
    assert.deepEqual(look(2, 20), [`hold:${v(2)}@24`], row.id);
    assert.deepEqual(look(2, 24), [`update:${v(2)}`], `${row.id}: 24 hours after the first, the newest`);
    // Installed: the next new version starts a clock of its own.
    const next = updates.afterCheck({ rows: [{ ...row, installed: v(2), latest: v(3) }], settings: s, data, now: 30 * H });
    assert.deepEqual(next.actions.map((a) => `${a.type}@${a.until / H}`), ['hold@54'], `${row.id}: after the install`);
  }
  // apply: the wait is written once, and the look comes again when the day is over.
  const item = fakeItem('hoprig', { title: 'Hoprig', info: newer({ installed: '0.4.27', latest: '0.4.28' }) });
  const { u } = make([item]);
  const rec = [];
  let data = {};
  const ctx = (now) => ({ updater: u, record: (e) => rec.push(e), notify: () => {}, settings: s, data, save: (d) => { data = d; }, now: () => now });
  await updates.apply([{ type: 'check' }], ctx(10 * H));
  assert.equal(item.calls.update, 0);
  assert.match(rec[0].did, /waits until a new version has been known here for 24 hours/);
  assert.equal(data.retryAt, 34 * H);
  await updates.apply([{ type: 'check' }], ctx(20 * H));
  assert.equal(rec.length, 1, 'the same wait is not written again');
  await updates.apply([{ type: 'check' }], ctx(34 * H));
  assert.equal(item.calls.update, 1);
  // Update now does not wait for the day.
  const now = make([fakeItem('hoprig', { info: newer() })]);
  assert.equal((await now.u.start('hoprig')).started, true);
});

test('Claude Code: Hoprig updates it in a plan only when its own updater is off', async () => {
  const t = tmpDir('ccup');
  try {
    const dir = path.join(t.dir, '.claude');
    fs.mkdirSync(dir, { recursive: true });
    const home = t.dir;
    assert.equal(claudeUpdatesItself({ env: {}, dir, home }), true, 'its own updater is on by default');
    assert.equal(claudeUpdatesItself({ env: { DISABLE_AUTOUPDATER: '1' }, dir, home }), false);
    fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ env: { DISABLE_AUTOUPDATER: '1' } }));
    assert.equal(claudeUpdatesItself({ env: {}, dir, home }), false, 'in the env of its settings');
    fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ env: { DISABLE_AUTOUPDATER: '0' } }));
    assert.equal(claudeUpdatesItself({ env: {}, dir, home }), true);
    fs.writeFileSync(path.join(home, '.claude.json'), JSON.stringify({ autoUpdates: false }));
    assert.equal(claudeUpdatesItself({ env: {}, dir, home }), false, 'the old autoUpdates switch');
  } finally {
    t.cleanup();
  }
  const tool = { name: 'Claude Code', updateItem: { whenRunning: 'keeps-copy' }, info: async () => ({ installed: '2.1.341', latest: '2.1.342', method: 'native', updateAvailable: true }), installedVersion: () => '2.1.341', update: async () => ({ ok: true, version: '2.1.342' }) };
  const uses = async () => ({ claude: true, tools: ['claude'] });
  for (const [itself, inPlan] of [[true, false], [false, true]]) {
    const item = toolItem('claude', { tool, uses, updatesItself: () => itself });
    const { u } = make([item]);
    const v = await u.view();
    assert.equal(v.items[0].auto, inPlan, `own updater ${itself ? 'on' : 'off'}`);
    const r = await u.start('all');
    assert.deepEqual(r.ids, inPlan ? ['claude'] : []);
    if (!inPlan) assert.deepEqual(r.skipped, [{ id: 'claude', why: 'Claude Code updates itself (its own updater is on)' }]);
    await settle(u);
    const a = updates.afterCheck({ rows: v.items, settings: { mode: 'auto', notify: false }, data: {}, now: 0 });
    assert.deepEqual(a.actions.map((x) => x.type), [inPlan ? 'hold' : 'tell'], 'two installers never race; Hoprig\'s install waits a day');
  }
});

test('Update now waits for the quiet moment and says who works; --now does not wait and says what it cuts', async () => {
  let working = true;
  const cards = () => (working ? [{ kind: 'chat', name: 'c1', status: 'working', profile: { name: 'sub2' }, cwd: '/w/hoprig' }] : []);
  const item = fakeItem('hoprig', { info: newer() });
  item.quiet = async (list, facts) => hoprigQuiet(list, facts, async () => []);
  let waits = 0;
  const { u } = make([item], { cards, u: { sleep: async () => { waits += 1; if (waits === 3) working = false; } } });
  await u.start('hoprig');
  const l = await settle(u);
  assert.equal(item.calls.update, 1);
  assert.match(l.lines.join('\n'), /Waiting for a quiet moment: 1 chat is working \(sub2, hoprig\)\. Ctrl\+C stops; --now does not wait\./);
  assert.equal(l.lines.filter((x) => x.startsWith('Waiting')).length, 1, 'said once, not at every look');
  assert.match(l.lines.join('\n'), /Quiet now: going on/);
  // --now: nothing waits; what it cuts is said first (the command asks once with it).
  working = true;
  const pv = await u.preview('hoprig', { now: true });
  assert.equal(pv.cuts, 'This cuts 1 working turn; Hoprig carries it on.');
  const r = await u.start('hoprig', { now: true });
  assert.equal(r.cuts, 'This cuts 1 working turn; Hoprig carries it on.');
  await settle(u);
  assert.equal(item.calls.update, 2);
  // Automatic never waits inside a run: it tries again later.
  const { u: au } = make([item], { cards: () => cards() });
  const a = await au.auto(['hoprig']);
  assert.deepEqual(a.waited, { id: 'hoprig', why: '1 chat is working (sub2, hoprig)' });
  assert.equal(item.calls.update, 2);
});

test('Hoprig from npm on a dashboard that is not a background service: blocked with the reason; the command line is not', async () => {
  const { hoprigItem } = await import('../../src/automation/updateitems.mjs');
  const deps = { selfupdate: { installKind: () => 'npm' }, checks: { appRoot: () => '/p/lib/node_modules/hoprig', appVersion: () => '0.4.27' }, newest: async () => ({ version: '0.4.28' }) };
  const item = hoprigItem(deps);
  const plain = make([item], { u: { restarter: { installed: () => false, run: () => assert.fail('no restart') } } });
  const row = (await plain.u.view()).items[0];
  assert.match(row.blocked, /not running as a background service, so it cannot switch to a new version by itself/);
  await assert.rejects(plain.u.start('hoprig'), (e) => e.status === 409);
  const svc = make([hoprigItem(deps)], { u: { restarter: { installed: () => true, run: () => {} } } });
  assert.equal((await svc.u.view()).items[0].blocked, null);
  const cli = make([hoprigItem(deps)], { u: { restarter: { kind: 'here', installed: () => false, run: () => {} } } });
  assert.equal((await cli.u.view()).items[0].blocked, null, 'the command line switches by itself');
  // Automatic: a step that cannot go now waits for the next try, quietly.
  const a = await plain.u.auto(['hoprig']);
  assert.match(a.waited.why, /not running as a background service/);
  assert.deepEqual(plain.notes, []);
});

test('Hoprig\'s quiet moment: working sessions and chats, built-in terminals, and on Windows any open session', async () => {
  const none = async () => [];
  assert.equal(await hoprigQuiet([{ kind: 'claude', status: 'waiting', name: 't' }], { persistent: true, platform: 'linux' }, none), null, 'an idle tmux session goes on through the restart');
  assert.match((await hoprigQuiet([{ kind: 'claude', status: 'working', name: 't', profile: { name: 'api' }, cwd: '/p/x' }], { persistent: true, platform: 'linux' }, none)).why, /1 session is working \(api, x\)/);
  const built = await hoprigQuiet([{ kind: 'shell', name: 's' }], { persistent: false, platform: 'linux' }, none);
  assert.deepEqual([built.terminals, built.turns], [1, 0]);
  assert.match(built.why, /1 built-in terminal is open and would end with the restart/);
  assert.match((await hoprigQuiet([{ kind: 'claude', status: 'waiting', name: 'w' }], { persistent: true, platform: 'win32' }, none)).why, /1 session is open/);
  // A session started in a terminal the dashboard does not hold: its run record says it works (`hoprig hook`).
  const runs = async () => [{ runId: 'r9', status: 'working', profile: 'sub', cwd: '/p/y' }];
  assert.match((await hoprigQuiet([], { persistent: true, platform: 'linux' }, runs)).why, /1 session is working \(sub, y\)/);
  assert.equal(await hoprigQuiet([{ kind: 'claude', status: 'working', runId: 'r9', name: 'n' }], { persistent: true, platform: 'linux' }, runs).then((q) => q.why), '1 session is working (n)', 'counted once');
});

test('Hoprig\'s step ends with the restart: the job is kept, the next dashboard says whether the switch held and goes on', async () => {
  const t = tmpDir('updjob');
  try {
    const jobFile = path.join(t.dir, 'automation', 'update-job.json');
    const ran = [];
    let restarts = 0;
    const items = () => [
      fakeItem('trouteai', { info: newer(), update: () => (ran.push('trouteai'), { ok: true, version: '1.1.0' }) }),
      fakeItem('hoprig', { info: newer(), update: () => (ran.push('hoprig'), { ok: true, switch: true, from: '1.0.0', to: '1.1.0', version: '1.1.0' }) }),
      fakeItem('claude', { info: newer(), update: () => (ran.push('claude'), { ok: true, version: '1.1.0' }) }),
    ];
    const restarter = { installed: () => true, run: () => { restarts += 1; } };
    const a = make(items(), { u: { jobFile, restarter } });
    await a.u.start('all');
    for (let i = 0; i < 100 && restarts === 0; i++) await new Promise((r) => setTimeout(r, 5));
    assert.deepEqual([ran, restarts], [['trouteai', 'hoprig'], 1], 'Claude Code waits for the dashboard after the restart');
    const kept = JSON.parse(fs.readFileSync(jobFile, 'utf8'));
    assert.deepEqual([kept.running, kept.next, kept.switching], [true, ['claude'], { id: 'hoprig', from: '1.0.0', to: '1.1.0' }]);
    // The next dashboard runs the new version and the keeper verified it: the plan goes on. Before it has read the
    // job, its log is that job, still running: the command that follows it does not stop there.
    // The start check's proof (checked) is enough: the plan does not wait for the keeper's minute.
    let reads = 0;
    const b = make(items(), { u: { jobFile, version: () => '1.1.0', keeper: { readUpdate: () => (reads += 1, reads < 3 ? { switched: true } : { switched: true, checked: true }) } } });
    const early = b.u.log(0);
    assert.deepEqual([early.running, early.runId, early.next], [true, kept.runId, kept.lines.length]);
    assert.deepEqual(await b.u.resume(), { resumed: true, ok: true, next: ['claude'] });
    assert.ok(reads >= 3 && reads <= 4, `waited for the proof: ${reads} looks`);
    const l = await settle(b.u);
    assert.equal(l.runId, kept.runId, 'the same run, so hoprig update follows it across the restart');
    assert.deepEqual(ran, ['trouteai', 'hoprig', 'claude']);
    assert.match(l.lines.join('\n'), /hoprig 1\.1\.0: the dashboard restarts now to switch to it[\s\S]*hoprig 1\.1\.0: the dashboard restarted and runs 1\.1\.0 ✓/);
    assert.deepEqual(Object.keys(l.results), ['trouteai', 'hoprig', 'claude']);
    assert.equal(l.results.hoprig.ok, true);

    // The keeper put the old version back: the version that was put back goes on with the rest (Claude Code depends
    // on none of Hoprig).
    ran.length = 0;
    const c = make(items(), { u: { jobFile, restarter } });
    await c.u.start('all');
    for (let i = 0; i < 100 && ran.length < 2; i++) await new Promise((r) => setTimeout(r, 5));
    await new Promise((r) => setTimeout(r, 20));
    const d = make(items(), { u: { jobFile, version: () => '1.0.0', keeper: { readUpdate: () => ({ switched: true, rolledBack: true }) } } });
    assert.deepEqual(await d.u.resume(), { resumed: true, ok: false, next: ['claude'] });
    const l2 = await settle(d.u);
    assert.equal(l2.running, false);
    assert.match(l2.results.hoprig.error, /hoprig 1\.1\.0 did not start; 1\.0\.0 is back/);
    assert.equal(l2.results.claude.ok, true);
    assert.deepEqual(ran, ['trouteai', 'hoprig', 'claude']);

    // The service did not stop: the switch was given up before it happened, nothing was put back, and so it says.
    ran.length = 0;
    const e = make(items(), { u: { jobFile, restarter } });
    await e.u.start('all');
    for (let i = 0; i < 100 && ran.length < 2; i++) await new Promise((r) => setTimeout(r, 5));
    await new Promise((r) => setTimeout(r, 20));
    const f = make(items(), { u: { jobFile, version: () => '1.0.0', keeper: { readUpdate: () => ({ switched: false, rolledBack: true, dropped: true, notSwitched: 'the service did not stop' }) } } });
    assert.deepEqual(await f.u.resume(), { resumed: true, ok: false, next: ['claude'] });
    const l3 = await settle(f.u);
    assert.equal(l3.results.hoprig.error, 'hoprig 1.1.0 was not switched: the service did not stop; 1.0.0 goes on');
    assert.equal(l3.results.hoprig.rolledBack, undefined, 'not an update that was undone');
    assert.equal(l3.results.hoprig.notSwitched, true);
    assert.equal(l3.results.claude.ok, true);
  } finally {
    t.cleanup();
  }
});

test('an automatic run sends one notice: what it updated, or the step that failed', async () => {
  const ok = make([fakeItem('trouteai', { title: 'TRouteAI', info: newer({ latest: '1.2.0' }), update: () => ({ ok: true, version: '1.2.0' }) }), fakeItem('claude', { title: 'Claude Code', info: newer(), update: () => ({ ok: true, version: '1.1.0' }) })]);
  await ok.u.auto(['claude', 'trouteai']);
  assert.deepEqual(ok.notes, [{ title: 'Updated by itself', message: 'TRouteAI 1.2.0, Claude Code 1.1.0', session: '' }]);
  const bad = make([fakeItem('trouteai', { title: 'TRouteAI', info: newer(), update: () => ({ ok: false, output: 'TRouteAI 1.2.0 did not start; 1.1.13 is back and works' }) })]);
  await bad.u.auto(['trouteai']);
  assert.deepEqual(bad.notes.map((n) => n.message), ['TRouteAI 1.2.0 did not start; 1.1.13 is back and works']);
});

// ---- TRouteAI: the target is the pin of the Hoprig after the update; the update itself is the gateway's seam ----

function gw(o = {}) {
  const calls = [];
  const seam = {
    updateGateway: async (id, { target, onLine }) => (calls.push({ id, target }), onLine(`TRouteAI ${target}: ready`), o.result || { ok: true, from: '1.1.12', version: target }),
    gatewayQuiet: async () => o.quiet || { quiet: true },
  };
  const item = gatewayItem({
    gatewayupdate: o.noSeam ? {} : seam, pin: '1.1.12', uses: async () => ({ trouteai: o.used === false ? null : 'here' }),
    addon: { profile: () => ({ name: 'trouteai' }), status: async () => ({ installed: true, version: o.installed || '1.1.12' }) },
    newest: async () => ({ version: '0.4.28', pins: { trouteai: '1.2.0' } }), hoprigNewer: async () => o.hoprigNewer !== false, autoOrder: async () => ['sub', 'trouteai'],
  });
  return { item, calls };
}

test('TRouteAI goes to the pin of the Hoprig that runs after the update, never past it; only where it is used', async () => {
  let { item, calls } = gw();
  let i = await item.info();
  assert.deepEqual([i.installed, i.latest, i.updateAvailable, i.canUpdate], ['1.1.12', '1.2.0', true, true], 'the newest Hoprig names 1.2.0');
  let r = await item.update({ onLine: () => {}, plan: { ids: ['trouteai', 'hoprig'] } });
  assert.deepEqual(calls, [{ id: 'trouteai', target: '1.2.0' }]);
  assert.deepEqual([r.ok, r.version, r.to], [true, '1.2.0', '1.2.0']);
  // Without Hoprig in the plan (or a Hoprig that will not change), its own pin.
  ({ item, calls } = gw({ installed: '1.1.10' }));
  await item.update({ onLine: () => {}, plan: { ids: ['trouteai'] } });
  assert.deepEqual(calls, [{ id: 'trouteai', target: '1.1.12' }]);
  ({ item, calls } = gw({ hoprigNewer: false }));
  assert.equal((await item.info()).latest, '1.1.12');
  // A newer copy (put there by its owner past the pin) is left as it is.
  ({ item, calls } = gw({ installed: '1.3.0' }));
  i = await item.info();
  assert.equal(i.updateAvailable, false);
  assert.match(i.note, /1\.3\.0 is newer than the version this Hoprig is tested with \(1\.2\.0\): it is left as it is/);
  r = await item.update({ onLine: () => {}, plan: { ids: ['trouteai', 'hoprig'] } });
  assert.deepEqual([r.ok, r.unchanged, calls.length], [true, true, 0]);
  // The row names the next Hoprig's pin, but Hoprig is not in this plan (Manual for it): nothing happens, and Activity
  // and the notice say no update.
  ({ item, calls } = gw({ installed: '1.1.12' }));
  const { u, rec, notes } = make([item]);
  await u.auto(['trouteai']);
  assert.deepEqual([calls.length, rec.map((e) => `${e.did}: ${e.outcome}`), notes], [0, ['TRouteAI left as it is: already at 1.1.12'], []]);
  // Not used here: no row, no update.
  assert.equal((await gw({ used: false }).item.info()).used, false);
  // A Hoprig without the gateway's staged update: its add-on page, nothing done here.
  const old = gw({ noSeam: true }).item;
  assert.equal((await old.info()).canUpdate, false);
});

test('TRouteAI waits until no request runs through it and no session that uses it is working; a failed proof is its way back', async () => {
  let { item } = gw({ quiet: { quiet: false, why: '2 requests run through it' } });
  assert.equal((await item.quiet([])).why, '2 requests run through it');
  ({ item } = gw());
  assert.equal(await item.quiet([{ kind: 'claude', status: 'waiting', profile: { name: 'trouteai' } }]), null);
  assert.match((await item.quiet([{ kind: 'claude', status: 'working', name: 's', profile: { name: 'auto' }, cwd: '/p/z' }])).why, /1 session that uses it is working \(auto, z\)/, 'Auto mode whose order names it');
  assert.equal(await item.quiet([{ kind: 'claude', status: 'working', profile: { name: 'other' } }]), null);
  const failed = gw({ result: { ok: false, from: '1.1.12', version: '1.1.12', error: 'TRouteAI 1.2.0 did not become ready in 60 s. 1.1.12 and its database are back and ready.', rolledBack: true } });
  const r = await failed.item.update({ onLine: () => {}, plan: { ids: ['trouteai', 'hoprig'] } });
  assert.deepEqual([r.ok, r.rolledBack, r.version], [false, true, '1.1.12']);
  assert.match(r.output, /are back and ready/);
});

// The quiet moment is looked at once more at the cut itself: an install can take minutes, and work may have started in
// them. Hoprig: after its staged install, before the restart; the gateway: through `quiet`, after its install, before
// its database copy and its stop.
test('a chat that starts working during the install: no restart, the staged copy is dropped, the step waits', async () => {
  let looks = 0;
  const item = fakeItem('hoprig', { info: newer() });
  item.quiet = async () => (++looks === 1 ? null : { why: '1 chat is working' });
  item.update = async () => (item.calls.update++, { ok: true, switch: true, from: '1.0.0', to: '1.1.0', version: '1.1.0' });
  let restarts = 0;
  let dropped = 0;
  const { u, notes } = make([item], { u: { restarter: { installed: () => true, run: () => { restarts += 1; } }, keeper: { readUpdate: () => null, dropStaged: () => { dropped += 1; } } } });
  const a = await u.auto(['hoprig']);
  assert.equal(item.calls.update, 1, 'it was installed beside the old one');
  assert.equal(restarts, 0, 'restarter.run was not called');
  assert.equal(dropped, 1, 'the staged copy is given up, so no later restart switches to it');
  assert.deepEqual(a.waited, { id: 'hoprig', why: '1 chat is working' });
  assert.deepEqual(notes, [], 'a wait sends no notice');
  // The gateway's step: its update asks `quiet` just before the stop and says it waited.
  const gwItem = fakeItem('trouteai', { info: newer() });
  let g = 0;
  gwItem.quiet = async () => (++g === 1 ? null : { why: '1 session that uses it is working (trouteai)' });
  gwItem.update = async ({ quiet }) => {
    const why = await quiet();
    return why ? { ok: false, waited: why, output: `TRouteAI was not updated: ${why}. Nothing was changed.` } : { ok: true, version: '1.1.0' };
  };
  const gp = make([gwItem]);
  const b = await gp.u.auto(['trouteai']);
  assert.deepEqual(b.waited, { id: 'trouteai', why: '1 session that uses it is working (trouteai)' });
  assert.deepEqual([gp.rec, gp.notes], [[], []], 'no failure is written for a wait');
});

// 14 Dec 2026: an Update now that waited for a quiet moment, then --now for the same item, was refused ("an update is
// already running"): the owner had to cancel the waiting one first. Now that job goes now; a step under way still refuses.
test('--now while an Update now of the same item only waits for a quiet moment makes that job go now; a step under way still refuses', async () => {
  const cards = () => [{ kind: 'chat', name: 'c1', status: 'working', profile: { name: 'sub2' }, cwd: '/w/hoprig' }]; // never quiet
  let inStep = null;
  let release = null;
  const item = fakeItem('trouteai', { info: newer(), update: () => new Promise((res) => { inStep = true; release = () => res({ ok: true, version: '1.1.0' }); }) });
  item.quiet = async (list, facts) => hoprigQuiet(list, facts, async () => []);
  const other = fakeItem('claude', { info: newer() });
  const { u } = make([item, other], { cards, u: { sleep: () => new Promise((r) => setTimeout(r, 5)) } });
  const first = await u.start('trouteai');
  assert.equal(first.started, true);
  for (let i = 0; i < 200 && !u.log(0).waiting; i++) await new Promise((r) => setTimeout(r, 5));
  assert.match(u.log(0).waiting, /1 chat is working/, 'it waits for a quiet moment');
  const runId = u.log(0).runId;
  // Another item is not this job's: refused as before.
  await assert.rejects(u.start('claude', { now: true }), /an update is already running/);
  // Without --now: refused as before.
  await assert.rejects(u.start('trouteai'), /an update is already running/);
  const r = await u.start('trouteai', { now: true });
  assert.deepEqual({ started: r.started, joined: r.joined, ids: r.ids, cuts: r.cuts }, { started: true, joined: true, ids: ['trouteai'], cuts: 'This cuts 1 working turn; Hoprig carries it on.' });
  for (let i = 0; i < 200 && !inStep; i++) await new Promise((res) => setTimeout(res, 5));
  assert.equal(inStep, true, 'the waiting job went on into its step');
  assert.equal(u.log(0).runId, runId, 'the same job went on: none was started beside it');
  // Now a step runs: --now refuses as before.
  await assert.rejects(u.start('trouteai', { now: true }), /an update is already running/);
  release();
  const l = await settle(u);
  assert.equal(item.calls.update, 1, 'one update, not a second job');
  assert.equal(l.results.trouteai.ok, true);
  assert.match(l.lines.join('\n'), /--now: it goes now, without waiting for a quiet moment\./);
});
