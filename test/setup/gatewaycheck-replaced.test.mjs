// The doctor's new lines about a gateway with a copy of its own (DESIGN-doctor-update section 4, the TRouteAI rows):
// it runs from replaced files (a deleted folder, files newer than the process, a folder that is not the pointer's),
// from a place that is not its own (the dashboard's service, a chat's scope), another unit starts it at login, its
// ready route says it has no database for over a minute or no usable account, and its service file is older; each
// with its `repair: { id, class, when }`. What a process runs from is also read for real from /proc (Linux).
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { scratch } from './helpers.mjs';

const s = scratch();
// A running program's files cannot be replaced on Windows, and it has no systemd: those lines are not made there.
const POSIX = { skip: process.platform === 'win32' && 'not made on Windows' };
const kids = [];
test.after(() => {
  for (const k of kids) try { k.kill('SIGKILL'); } catch { /* gone */ }
  s.cleanup();
});
const G = await import('../../src/setup/gatewaycheck.mjs');
const { disableOtherStarter, GATEWAY_REPAIRS } = await import('../../src/addons/gatewayupdate.mjs');
const { otherStarters, runFacts } = await import('../../src/addons/gatewaystage.mjs');
const { toolsDir } = await import('../../src/paths.mjs');

const cur = path.join(toolsDir(), 'alpha-v', '1.1.13');
const pj = path.join(cur, 'node_modules', 'alpha', 'package.json');
fs.mkdirSync(path.dirname(pj), { recursive: true });
fs.writeFileSync(pj, '{"name":"alpha","version":"1.1.13"}');
const entry = path.join(cur, 'node_modules', 'alpha', 'bin', 'alpha.mjs');
const NOW = Date.now();
const started = () => NOW - 5 * 60_000; // it started five minutes ago

const gw = (facts = {}, more = {}) => ({
  id: 'alpha', title: 'Gateway alpha', ownCopy: true, npmName: 'alpha', pin: '1.1.13', gateway: { port: () => 20999 },
  copyInfo: () => ({ copy: 'own', version: '1.1.13' }),
  answering: async () => ({ up: true, mine: true }),
  ready: async () => true,
  folders: () => ({ copy: cur, data: path.join(s.tmp, 'alpha-data'), global: null }),
  currentFolder: () => cur,
  runFacts: async () => ({ pid: 4242, entry, deleted: false, cgroup: '/user.slice/user-1000.slice/user@1000.service/app.slice/hoprig-gateway-alpha-m3x01.scope', ...facts }),
  ...more,
});
const look = (g, o = {}) => G.ownGatewayChecks([g], { ready: async () => ({ status: 200, body: { ready: true, reason: 'ok' } }), started, now: NOW, starters: () => [], linger: async () => 'on', ...o });
const row = (r, part) => r.find((x) => x.id === `gateway-alpha-${part}`);

test('a gateway that runs from its current folder, in a scope of its own, ready: no line about its files or its place', async () => {
  fs.utimesSync(pj, new Date(NOW - 3_600_000), new Date(NOW - 3_600_000));
  const r = await look(gw());
  assert.equal(row(r, 'files'), undefined);
  assert.equal(row(r, 'place'), undefined);
  assert.equal(row(r, 'ready'), undefined);
});

test('runs from replaced files: a deleted folder, files newer than the process, or not the pointer\'s folder; restarted at a quiet moment', POSIX, async () => {
  const deleted = row(await look(gw({ deleted: true })), 'files');
  assert.equal(deleted.status, 'fail');
  assert.match(deleted.detail, /^it runs from files that were replaced or deleted after it started: requests can fail with "Failed to load chunk"/);
  assert.deepEqual(deleted.repair, { id: 'gateway-restart-quiet', class: 'self', when: 'quiet', gateway: 'alpha' });
  fs.utimesSync(pj, new Date(NOW), new Date(NOW)); // written after it started
  assert.match(row(await look(gw()), 'files').detail, /^its files were changed after it started/);
  fs.utimesSync(pj, new Date(NOW - 3_600_000), new Date(NOW - 3_600_000));
  const legacy = path.join(toolsDir(), 'alpha', 'node_modules', 'alpha');
  const other = row(await look(gw({ entry: path.join(legacy, 'bin', 'alpha.mjs') })), 'files');
  assert.match(other.detail, /^it runs from .*tools\/alpha\/node_modules\/alpha\/bin\/alpha\.mjs, not from its current version's folder /);
  // A server that sets its own title names no file on its command line: its working folder and the files it maps say it.
  assert.equal(row(await look(gw({ entry: null, cwd: path.join(cur, 'node_modules', 'alpha'), mapped: [path.join(cur, 'node_modules', 'koffi', 'k.node')] })), 'files'), undefined);
  const byCwd = row(await look(gw({ entry: null, cwd: legacy, mapped: [] })), 'files');
  assert.match(byCwd.detail, /^it runs from .*tools\/alpha\/node_modules\/alpha, not from its current version's folder /);
  const half = row(await look(gw({ entry: null, cwd: path.join(cur, 'node_modules', 'alpha'), mapped: [path.join(legacy, '..', 'koffi', 'k.node')] })), 'files');
  assert.ok(half, 'a file it maps from another version folder counts too');
});

test('runs in the dashboard\'s service or a chat\'s scope instead of a place of its own: restarted at a quiet moment', async () => {
  const base = '/user.slice/user-1000.slice/user@1000.service';
  const dash = row(await look(gw({ cgroup: `${base}/app.slice/hoprig.service` })), 'place');
  assert.equal(dash.status, 'warn');
  assert.match(dash.detail, /inside the dashboard's own service/);
  assert.deepEqual(dash.repair, { id: 'gateway-restart-quiet', class: 'self', when: 'quiet', gateway: 'alpha' });
  const chat = row(await look(gw({ cgroup: `${base}/hoprig.slice/hoprig-chats.slice/hoprig-chat-0f8fad5b-d9cb-469f-a165-70867728950e-m3x.scope` })), 'place');
  assert.match(chat.detail, /inside an App chat's scope/);
  assert.equal(row(await look(gw({ cgroup: `${base}/app.slice/hoprig-gateway-alpha.service` })), 'place'), undefined, 'its own service');
  assert.equal(row(await look(gw({ cgroup: `${base}/session-3.scope` })), 'place'), undefined, 'a terminal of the owner: his choice');
});

test('its ready route: no database for over a minute is restarted now; while it starts only said; no usable account is his', async () => {
  const say = (reason) => async () => ({ status: 503, body: { ready: false, reason } });
  const db = row(await look(gw(), { ready: say('database') }), 'ready');
  assert.equal(db.status, 'fail');
  assert.deepEqual(db.repair, { id: 'gateway-restart', class: 'self', when: 'now', gateway: 'alpha' });
  const young = row(await look(gw(), { ready: say('starting'), started: () => NOW - 10_000 }), 'ready');
  assert.equal(young.status, 'info');
  assert.equal(young.repair, undefined);
  const acc = row(await look(gw(), { ready: say('no-accounts') }), 'accounts');
  assert.equal(acc.status, 'warn');
  assert.deepEqual(acc.repair, { id: 'gateway-accounts', class: 'owner', when: null, gateway: 'alpha' });
});

test('another unit starts it at login: asks once to turn it off, with the line that turns it on again', POSIX, async () => {
  const cfg = path.join(s.tmp, 'cfg');
  const dir = path.join(cfg, 'systemd', 'user');
  fs.mkdirSync(path.join(dir, 'default.target.wants'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'alpha.service'), '[Service]\nExecCondition=/bin/true\nExecStart=/opt/node-24/bin/alpha --port 20999\n');
  fs.symlinkSync(path.join(dir, 'alpha.service'), path.join(dir, 'default.target.wants', 'alpha.service'));
  fs.writeFileSync(path.join(dir, 'other.service'), '[Service]\nExecStart=/usr/bin/alphabet\n');
  fs.writeFileSync(path.join(dir, 'hoprig-gateway-alpha.service'), '[Service]\nExecStart=/n/node /t/alpha-v/1/node_modules/alpha/bin/alpha.mjs\n');
  const found = otherStarters('alpha', { platform: 'linux', env: { XDG_CONFIG_HOME: cfg }, own: ['hoprig-gateway-alpha.service'] });
  assert.deepEqual(found, [{ unit: 'alpha.service', file: path.join(dir, 'alpha.service'), enabled: true }]);
  const r = await look(gw(), { starters: () => found, platform: 'linux' });
  const line = row(r, 'other-alpha.service');
  assert.equal(line.status, 'fail');
  assert.equal(line.fix, 'systemctl --user disable --now alpha.service   (undo: systemctl --user enable --now alpha.service)');
  assert.deepEqual(line.repair, { id: 'gateway-disable-other', class: 'ask', when: 'now', unit: 'alpha.service', gateway: 'alpha' });
  assert.equal(typeof GATEWAY_REPAIRS[line.repair.id], 'function', 'the doctor finds the fix by its id');
  // The fix: exactly one systemctl line; never one of Hoprig's own units, never a name that is not a unit.
  const ran = [];
  const run = async (argv) => (ran.push(argv), { ok: true, stdout: '', stderr: '' });
  const d = await disableOtherStarter('alpha.service', { platform: 'linux', run });
  assert.deepEqual(ran, [['systemctl', '--user', 'disable', '--now', 'alpha.service']]);
  assert.equal(d.undo, 'systemctl --user enable --now alpha.service');
  assert.equal((await disableOtherStarter('hoprig-gateway-alpha.service', { platform: 'linux', run })).ok, false);
  assert.equal((await disableOtherStarter('../x.service', { platform: 'linux', run })).ok, false);
  assert.equal(ran.length, 1);
});

test('every repair id the gateway lines name is a fix the doctor can run, or one only he can do', async () => {
  const owner = new Set(['gateway-chown-copy', 'gateway-chown-data', 'gateway-port-held', 'gateway-accounts', 'gateway-linger', 'gateway-definition']);
  const src = fs.readFileSync(new URL('../../src/setup/gatewaycheck.mjs', import.meta.url), 'utf8');
  const ids = [...src.matchAll(/repairOf\('([a-z-]+)', '(self|ask|owner)'/g)].map((m) => [m[1], m[2]]);
  assert.ok(ids.length >= 10, ids.join(' '));
  for (const [id, cls] of ids) assert.ok(cls === 'owner' ? owner.has(id) : typeof GATEWAY_REPAIRS[id] === 'function', `${id} (${cls})`);
});

test('what a running process runs from, read from /proc: its entry file, and that its folder was deleted', { skip: process.platform !== 'linux' && '/proc is Linux' }, async () => {
  const dir = path.join(toolsDir(), 'runs-from');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'gw.mjs');
  // As the real server does: it sets its own title, so its command line names no file; it works in its own folder.
  fs.writeFileSync(file, "process.title = 'gw'; setInterval(() => {}, 1000);\n");
  const kid = spawn(process.execPath, [file, '--port', '1'], { stdio: 'ignore', cwd: dir });
  kids.push(kid);
  await new Promise((r) => setTimeout(r, 400));
  const f = await runFacts(kid.pid);
  assert.equal(f.entry, null, 'no file on its command line');
  assert.equal(f.cwd, dir);
  assert.equal(f.deleted, false);
  fs.rmSync(dir, { recursive: true, force: true });
  assert.equal((await runFacts(kid.pid)).deleted, true, 'its folder is gone: it runs from files that are not there any more');
  assert.equal(await runFacts(process.pid, { platform: 'win32' }), null, 'Windows: not read');
});
