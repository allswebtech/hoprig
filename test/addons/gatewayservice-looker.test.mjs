// A gateway's service file is made with the PATH and the Node of the process that makes it (servicePlan), and the
// doctor's look and its mend are made in another process: a terminal, a chat, the dashboard's service. One file must
// read the same from each of them (no row, nothing written, no restart), while a file that runs an older folder or
// names a Node that is not there still gets its row and its mend.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { scratch } from '../setup/helpers.mjs';

const s = scratch();
test.after(() => s.cleanup());
const G = await import('../../src/setup/gatewaycheck.mjs');
const { rewriteGatewayService } = await import('../../src/addons/gatewayupdate.mjs');
const { sameService, serviceFileCurrent, servicePlan } = await import('../../src/addons/gatewayservice.mjs');
const { stateDir, toolsDir } = await import('../../src/paths.mjs');

const LINUX = { skip: process.platform !== 'linux' && 'systemd user units are Linux' };
const home = process.env.HOME; // the scratch home
const folder = (v) => path.join(toolsDir(), 'alpha-v', v);
const entryOf = (v) => path.join(folder(v), 'node_modules', 'alpha', 'bin', 'alpha.mjs');
const DATA = path.join(s.tmp, 'alpha-data');
const NOW = Date.now();

// The places a look is made from, each with a PATH of its own.
const DASHBOARD = { PATH: '/usr/local/bin:/usr/bin:/bin' }; // seal: servicePlan's input, written into the unit's text only; no program is started with it
const TERMINAL = { PATH: `${path.join(home, '.local', 'bin')}:${path.join(home, '.local', 'bin')}:/usr/local/bin:/usr/bin:/bin` }; // seal: servicePlan's input, written into the unit's text only
const CHAT = { PATH: `${path.join(s.tmp, 'project', 'node_modules', '.bin')}:/usr/bin:/bin` }; // seal: servicePlan's input, written into the unit's text only

// A shipped gateway with a copy of its own whose current folder is `v`, running from it, ready.
const gw = (v = '1.2.0', more = {}) => ({
  id: 'alpha', title: 'Gateway alpha', ownCopy: true, npmName: 'alpha', pin: '1.2.0', marksFirst: false, gateway: { port: () => 20999 },
  command: () => [process.execPath, entryOf(v), '--port', '20999', '--data-dir', DATA],
  listen: () => ({ args: [], env: { HOST: '127.0.0.1' } }),
  logPath: () => path.join(stateDir(), 'addons', 'alpha.log'),
  copyInfo: () => ({ copy: 'own', version: v }),
  answering: async () => ({ up: true, mine: true }),
  ready: async () => true,
  folders: () => ({ copy: folder(v), data: DATA, global: null }),
  currentFolder: () => folder(v),
  runFacts: async () => ({ pid: 4242, entry: entryOf(v), deleted: false, cgroup: '/user.slice/user-1000.slice/user@1000.service/app.slice/hoprig-gateway-alpha.service' }),
  ...more,
});
const planIn = (env, platform = 'linux') => (g) => servicePlan(g, { platform, env, home, uid: 501 });
const look = (g, env) => G.ownGatewayChecks([g], { plan: planIn(env), ready: async () => ({ status: 200, body: { ready: true, reason: 'ok' } }), started: () => NOW - 5 * 60_000, now: NOW, starters: () => [], linger: async () => 'on' });
const serviceRow = (r) => r.find((x) => x.id === 'gateway-alpha-service');
const write = (text) => {
  const file = planIn(DASHBOARD)(gw()).file;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
  return file;
};
// The same text with another Node in place of this process's one (another nvm version, a Homebrew Node).
const withNode = (text, node) => text.split(`"${process.execPath}"`).join(`"${node}"`);
const otherNode = () => {
  const n = path.join(s.tmp, 'other-node', 'bin', 'node');
  fs.mkdirSync(path.dirname(n), { recursive: true });
  if (!fs.existsSync(n)) fs.symlinkSync(process.execPath, n);
  return n;
};

test('one service file, looked at from the dashboard, a terminal and a chat: no row from any of them', LINUX, async () => {
  const text = planIn(DASHBOARD)(gw()).text; // the dashboard wrote it (Run as a service, the update's switch)
  assert.match(text, /^Environment="PATH=\/usr\/local\/bin:\/usr\/bin:\/bin"$/m);
  write(text);
  for (const env of [DASHBOARD, TERMINAL, CHAT]) {
    if (env !== DASHBOARD) assert.notEqual(planIn(env)(gw()).text, text, 'each place makes its own text');
    assert.equal(serviceRow(await look(gw(), env)), undefined, env.PATH);
  }
  // Written by another Node that is there (the terminal's nvm version): the same.
  write(withNode(text, otherNode()));
  assert.equal(serviceRow(await look(gw(), TERMINAL)), undefined);
});

test('a service file that runs an older folder: the row, and its mend at a quiet moment', LINUX, async () => {
  write(planIn(DASHBOARD)(gw('1.1.13')).text);
  for (const env of [DASHBOARD, TERMINAL]) {
    const row = serviceRow(await look(gw('1.2.0'), env));
    assert.ok(row, env.PATH);
    assert.equal(row.status, 'warn');
    assert.deepEqual(row.repair, { id: 'gateway-service-rewrite', class: 'self', when: 'quiet', gateway: 'alpha' });
  }
});

test('a service file whose Node is not there any more: the row, from every place', LINUX, async () => {
  write(withNode(planIn(DASHBOARD)(gw()).text, path.join(s.tmp, 'removed-node', 'bin', 'node')));
  for (const env of [DASHBOARD, TERMINAL, CHAT]) {
    const row = serviceRow(await look(gw(), env));
    assert.ok(row, env.PATH);
    assert.match(row.detail, /the Node it names is not there/);
  }
});

test('the port, the data folder, the listen words and the header are still compared', { skip: process.platform === 'win32' && 'no service is made on Windows' }, () => {
  const want = planIn(DASHBOARD)(gw()).text;
  const ok = (had) => sameService(had, want);
  assert.equal(ok(planIn(TERMINAL)(gw()).text), true);
  assert.equal(ok(want.replace('"--port" "20999"', '"--port" "20998"')), false);
  assert.equal(ok(want.replace(`"${DATA}"`, `"${DATA}-old"`)), false);
  assert.equal(ok(want.replace(/^Environment="HOST=127\.0\.0\.1"\n/m, '')), false);
  assert.equal(ok(want.replace(/^# Written by .*\n/, '')), false);
  assert.equal(ok(want.replace(/^ExecCondition=.*\n/m, '')), false, 'the file as 0.4.27 wrote it');
  // The same on macOS: the plist's PATH key and its program.
  const mac = planIn(DASHBOARD, 'darwin')(gw()).text;
  assert.equal(sameService(planIn(TERMINAL, 'darwin')(gw()).text, mac), true);
  assert.equal(sameService(planIn(TERMINAL, 'darwin')(gw()).text.replace(`<string>${process.execPath}</string>`, `<string>${otherNode()}</string>`), mac), true);
  assert.equal(sameService(planIn(TERMINAL, 'darwin')(gw('1.1.13')).text, mac), false);
  assert.equal(sameService(mac.replace(`<string>${process.execPath}</string>`, `<string>${path.join(s.tmp, 'removed-node', 'bin', 'node')}</string>`), mac), false);
});

test('the doctor mend on a file that differs only by PATH and Node writes nothing and restarts nothing; on an older folder it writes, reloads and restarts', LINUX, async () => {
  const calls = [];
  const run = async (argv) => {
    calls.push(argv.join(' '));
    return { ok: true, stdout: '', stderr: '' };
  };
  const a = gw('1.2.0', {
    answering: async () => ({ up: false, mine: false }), // quiet at once
    stop: async () => (calls.push('stop'), { ok: true }),
    start: async () => (calls.push('start'), { ok: true }),
  });
  const find = (id) => (id === 'alpha' ? a : null);
  // Written by a terminal with its own PATH and another Node; the mend runs in this process (its own PATH and Node).
  const file = write(withNode(planIn(TERMINAL)(a).text, otherNode()));
  const before = fs.readFileSync(file, 'utf8');
  assert.equal(serviceFileCurrent(servicePlan(a)), true);
  const r = await rewriteGatewayService('alpha', { find, run });
  assert.equal(r.ok, true, r.said);
  assert.match(r.said, /is as this version writes it/);
  assert.equal(fs.readFileSync(file, 'utf8'), before, 'not written');
  assert.deepEqual(calls, [], 'no daemon-reload, no stop, no start');
  // An older folder: written as this process writes it, read again, restarted once.
  write(planIn(TERMINAL)(gw('1.1.13')).text);
  const r2 = await rewriteGatewayService('alpha', { find, run });
  assert.equal(r2.ok, true, r2.said);
  assert.equal(fs.readFileSync(file, 'utf8'), servicePlan(a).text);
  assert.deepEqual(calls, ['systemctl --user daemon-reload', 'stop', 'start']);
});

test('a unit made by hand that names another data folder: its row asks first and is never mended by itself', LINUX, async () => {
  write(`[Unit]\nDescription=by hand\n\n[Service]\nExecStart=${process.execPath} ${entryOf('1.2.0')} --port 20999 --data-dir ${path.join(s.tmp, 'his-own-data')}\n`);
  const row = serviceRow(await look(gw(), DASHBOARD));
  assert.ok(row);
  assert.deepEqual(row.repair, { id: 'gateway-service-takeover', class: 'ask', when: 'quiet', gateway: 'alpha' });
  assert.match(JSON.stringify(row), /made by hand and names another data folder/);
  // The same file without a folder of its own: taken over by itself, as before.
  write(`[Unit]\nDescription=by hand\n\n[Service]\nExecStart=${process.execPath} ${entryOf('1.2.0')} --port 20999\n`);
  assert.equal(serviceRow(await look(gw(), DASHBOARD)).repair.id, 'gateway-service-rewrite');
});
