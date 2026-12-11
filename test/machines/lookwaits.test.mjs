// Every reader of the doctor's look online waits for it (src/machines/health.mjs LOOK_MS). Health's look became the
// online look of `hoprig doctor --check` (`claude doctor`, the operating system's update check, the newest versions,
// the box's self-test), and one route after another was then found waiting for it behind a shorter limit: the rooms'
// 5 s, the hub's 30 s, its relay's 30 s. This walks them all: the look's longest time from its steps' own limits, every
// place in the source that runs the look or its slow steps, and each route that reaches it with the limit in front of
// it. A route with a shorter limit, or a new caller of the look that is not walked here, fails it.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { sandbox } from '../server/helpers.mjs';
import { REPO, asBrowser, miniDashboard } from './harness.mjs';

const box = sandbox('machines-lookwaits');
const { LOOK_MS, healthFeature } = await import('../../src/machines/health.mjs');
const { HEALTH_READ_MS, createMachines, relayIdleOf } = await import('../../src/machines/index.mjs');
const { createToken } = await import('../../src/machines/tokens.mjs');
const { putMachine } = await import('../../src/machines/store.mjs');
const { OWNER_PAGE_HEADER } = await import('../../src/machines/relay.mjs');
const { defaultHubLabel } = await import('../../src/machines/hub.mjs');

const urls = []; // what the hub asked the other computer for
const other = await miniDashboard({ createMachines, opts: { claudeVersion: async () => null }, answers: { '/api/health': { hoprig: 'health', at: 1, checks: [] } }, onRequest: (req) => urls.push(req.url) }).listen();
const hub = await miniDashboard({ createMachines, opts: { claudeVersion: async () => null, hub: { probeTimeoutMs: 500, tunnelWaitMs: 1000 } } }).listen();
const browser = asBrowser(hub.base);
putMachine({ name: 'box2', label: 'Box 2', via: 'url', url: other.base, token: createToken('hub').token, tokenId: null, added: 1 });
const HUB = createToken('made-up-hub', { hub: true }); // a hub of the owner's, as this computer knows it
test.after(async () => {
  await hub.close();
  await other.close();
  box.cleanup();
});

const files = (dir) => fs.readdirSync(path.join(REPO, dir), { recursive: true }).filter((f) => /\.m?js$/.test(f)).map((f) => `${dir}/${f.split(path.sep).join('/')}`);
const using = (re, dirs = ['src']) => dirs.flatMap(files).filter((f) => re.test(fs.readFileSync(path.join(REPO, f), 'utf8'))).sort();

test('every reader of the doctor\'s look online waits at least as long as the look; any other reader gets it offline', async () => {
  // 1. The look's longest time: its steps one after the other, each at the limit set where it runs.
  const { LOOKUP_TIMEOUT_MS } = await import('../../src/claudecode.mjs');
  const { LIMIT_MS } = await import('../../src/setup/claudedoctor.mjs');
  const { TRIAL_MS } = await import('../../src/box/selftest.mjs');
  const { LS_REMOTE_MS } = await import('../../src/skillhub/source.mjs');
  const { gitHttpsCheck } = await import('../../src/setup/checks.mjs');
  const { updatesCheck } = await import('../../src/pcsetup/status.mjs');
  const ran = []; // [program, its limit]; a run with none given gets the 15 s of src/pcsetup/detect.mjs
  const run = async (argv, o) => (ran.push([argv[0], o?.timeout ?? 15_000]), { ok: true, code: 0, stdout: '', stderr: '' });
  await gitHttpsCheck({ platform: 'win32', has: () => true, env: {} }, run);
  const gitHttps = ran.pop()[1];
  const updates = []; // each system's update check: its programs one after the other
  for (const [platform, pm] of [['darwin', null], ['linux', 'apt'], ['linux', 'dnf'], ['linux', 'pacman']]) {
    const from = ran.length;
    await updatesCheck({ platform, pm, exists: (f) => f.endsWith('apt-check'), has: () => true, run });
    updates.push(ran.slice(from).reduce((a, [, ms]) => a + ms, 0));
  }
  assert.ok(['softwareupdate', 'checkupdates'].every((p) => ran.some(([c]) => c === p)), `the update checks were walked: ${ran.map(([c]) => c)}`);
  const steps = { newest: LOOKUP_TIMEOUT_MS, gitHttps, claudeDoctor: LIMIT_MS, sideBySide: Math.max(LS_REMOTE_MS, ...updates), box: TRIAL_MS };
  const sum = Object.values(steps).reduce((a, b) => a + b, 0);
  assert.ok(LOOK_MS >= sum, `LOOK_MS (${LOOK_MS} ms) counts every step at its limit: ${JSON.stringify(steps)} = ${sum} ms`);

  // 2. Where the look or its slow steps run: these files and no other. A new caller is walked here first.
  assert.deepEqual(using(/\blook\(\{\s*sys\b|\boverview\(\{\s*sys\b/), ['src/machines/health.mjs', 'src/server/doctorroutes.mjs', 'src/setup/doctor.mjs', 'src/setup/overview.mjs'],
    'the doctor\'s look: Health (below), the upkeep (offline), hoprig doctor in a terminal (no limit)');
  assert.deepEqual(using(/\b(localHealth|localChecks)\(/), ['src/machines/health.mjs'], 'Health\'s look runs for its two routes only');
  assert.deepEqual(using(/\bpcStatus\(\{/), ['src/pcsetup/cli.mjs', 'src/pcsetup/feature.mjs', 'src/pcsetup/index.mjs', 'src/pcsetup/status.mjs', 'src/setup/overview.mjs'],
    'the update check online: the look, Setup\'s status route (below), its Fix (offline), hoprig pc status in a terminal');
  assert.deepEqual(using(/look=online|'look', 'online'/, ['src', 'web']), ['src/machines/health.mjs', 'src/machines/hub.mjs', 'src/machines/index.mjs'],
    'only the hub\'s Health read and its relay ask for the look online, each by its own limit; health.mjs reads the word');

  // 3. Computers → Health (also its wait after Restart the dashboard): the hub's read waits past the look and asks for it.
  const seen = [];
  const real = hub.machines.hub.health;
  hub.machines.hub.health = (name, o) => (seen.push(o), real(name, o));
  urls.length = 0;
  try {
    assert.equal((await browser('/api/machines/box2/health')).json.reached, true);
  } finally {
    hub.machines.hub.health = real;
  }
  assert.equal(seen[0]?.timeoutMs, HEALTH_READ_MS);
  assert.ok(HEALTH_READ_MS >= LOOK_MS, `Computers → Health waits ${HEALTH_READ_MS} ms, the look takes up to ${LOOK_MS} ms`);
  assert.deepEqual(urls, ['/api/health?look=online'], 'and asks for the look online there');
  // A hub read with a shorter limit (hub.mjs's default 30 s, an older caller's) does not ask: that computer looks offline.
  urls.length = 0;
  await hub.machines.hub.health('box2', { keep: false });
  await hub.machines.hub.health('box2', { keep: false, timeoutMs: LOOK_MS - 1 });
  assert.deepEqual(urls, ['/api/health', '/api/health']);

  // 4. The relay (the page's line press; Tia's reads of another computer go the same way, src/assistant/ops.mjs): each
  // path that may wait for the look there, or for its update check (Setup's status), waits past the look.
  for (const p of ['/api/health', '/api/health/line', '/api/pcsetup/status']) {
    assert.ok(relayIdleOf(p, 30_000) >= LOOK_MS, `the relay waits ${relayIdleOf(p, 30_000)} ms for ${p}, the look up to ${LOOK_MS} ms`);
  }
  assert.equal(relayIdleOf('/api/state', 30_000), 30_000, 'the rest keep the relay\'s own limit');
  urls.length = 0;
  const pressed = await browser('/m/box2/api/health/line', { body: { id: 'made-up.admin', confirm: 'Box 2' } });
  assert.equal(pressed.json.path, '/api/health/line?look=online', 'the press asks for the look the Health read had');
  assert.equal((await browser('/m/box2/api/health')).status, 200);
  assert.equal((await browser('/m/box2/api/pcsetup/status')).json.path, '/api/pcsetup/status');
  assert.deepEqual(urls, ['/api/health/line?look=online', '/api/health?look=online', '/api/pcsetup/status']);

  // 5. On the computer: the look online for the owner's page and Tia here (no limit of Hoprig's in front) and for a reader
  // that asks; offline, as 0.4.28 gave everyone, for any other reader with a token (an older hub: its rooms 5 s, its
  // Health 30 s, its relay 30 s).
  const asked = [];
  const look = async (o) => (asked.push(o.offline), { results: [{ id: 'made-up.admin', label: 'Made-up tool', status: 'warn', detail: 'off', fix: 'sudo made-up-admin-tool --fix' }] });
  const deck = { terminal: async (o) => ({ name: o.name, id: 't1' }), send: async () => {}, markLineReady: () => {} };
  const parts = { look, plans: async () => ({}), snapshot: async () => ({}), versions: async () => ({}), listens: () => ({ host: '127.0.0.1', port: 1 }) };
  const routes = (caller) => healthFeature({ caller: () => caller, readJson: async (req) => req.body, deck, backend: { list: async () => [] } }, { parts, tokenId: () => HUB.id }).routes;
  const route = (caller, p) => routes(caller).find(([, re]) => re.test(p))[2];
  for (const [who, query, online] of [['page', '', true], ['self', '', true], ['computer', 'look=online', true], ['computer', '', false]]) {
    asked.length = 0;
    await route(who, '/api/health')({ headers: {} }, null, new URLSearchParams(query));
    // Tia never presses a line (healthline.mjs): the owner's page here, or a hub's page relayed with its mark.
    if (who !== 'self') await route(who, '/api/health/line')({ headers: { [OWNER_PAGE_HEADER]: '1' }, body: { id: 'made-up.admin', confirm: defaultHubLabel() } }, null, new URLSearchParams(query));
    assert.deepEqual(asked, who === 'self' ? [!online] : [!online, !online], `${who} ${query || '(no query)'}: the look ${online ? 'online' : 'offline'}`);
  }
});
