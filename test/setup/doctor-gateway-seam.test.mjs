// The seam between the doctor (setup/fixes.mjs) and the gateway update (addons/gatewayupdate.mjs): a doctor run whose
// gateway fix goes through runGatewayRepair for real. Only the programs are stand-ins: systemctl and launchctl on PATH
// write what they were asked; every other operation of the doctor (Hoprig's own command, the service, a restart) is a
// stand-in as in doctor-fix.test.mjs, the gateway's operations are the real ones (realOps).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fakeBin, fakeClaude, fakeFetch, pathWith, scratch, windowsFacts } from './helpers.mjs';
import { closedGateways } from '../seal.mjs';

const s = scratch();
test.after(s.cleanup);
globalThis.fetch = fakeFetch({});
const { saveConfig } = await import('../../src/config.mjs');
const K = await import('../../src/setup/checks.mjs');
const D = await import('../../src/setup/doctor.mjs');
const F = await import('../../src/setup/fixes.mjs');
const { which } = await import('../../src/setup/system.mjs');

const asked = path.join(s.tmp, 'asked.txt');
const record = (name) => `echo "${name} $*" >> '${asked}'`;
const bin = fakeBin(path.join(s.tmp, 'bin'), { claude: fakeClaude({ loggedIn: true }), systemctl: record('systemctl'), launchctl: record('launchctl') });
const env = { ...process.env, PATH: pathWith(s.tmp, bin) };
// disableOtherStarter runs its program with this process's environment.
process.env.PATH = env.PATH;
const sys = K.sysInfo({ env, has: (c) => c !== 'systemctl' && !!which(c, env, process.platform), pm: null, root: false, run: windowsFacts(env), probe: async () => 'ECONNREFUSED', running: async () => null, ownGateways: false });
const USED = { trouteai: null, remoteGateways: [], claude: true, tools: [], link: false, dashboard: true, gateways: [] };
const unit = process.platform === 'darwin' ? 'com.example.othergateway' : 'other-gateway.service';
const said = () => (fs.existsSync(asked) ? fs.readFileSync(asked, 'utf8') : '');
// The line of the gateway's check (gatewaycheck.mjs `other-<unit>`) while the other start is on; fine once it is off.
const otherLine = () => (said().includes(unit)
  ? { id: `gateway-trouteai-other-${unit}`, label: 'TRouteAI: another start at login', status: 'ok', detail: 'off', group: 'system' }
  : { id: `gateway-trouteai-other-${unit}`, label: 'TRouteAI: another start at login', status: 'fail', detail: `${unit} starts TRouteAI too`, fix: `systemctl --user disable --now ${unit}`, group: 'system', repair: { id: 'gateway-disable-other', class: 'ask', when: null, unit } });
const parts = { pc: async () => [otherLine()], skills: async () => ({ user: { installed: [], suggested: [] }, updates: [], checked: true }), workspace: async () => [], units: async () => [], runs: async () => [], uses: async () => USED, routerNow: async () => null };

test('a doctor run whose gateway fix (another start at login) goes through the gateway update for real', async () => {
  saveConfig({ addons: closedGateways() });
  const ops = {
    ...F.realOps({ sys }),
    hop: async () => ({ ok: true, said: '' }),
    service: async () => 0,
    serviceRuns: async () => false,
    inside: async () => false,
    quiet: async () => ({ quiet: true, why: '' }),
    sleep: async () => {},
    run: async () => ({ ok: true, stdout: '', stderr: '' }),
  };
  assert.equal(typeof ops.gateway.repair, 'function', 'the gateway operations are realOps own');
  const id = `gateway-disable-other:${unit}`;
  let out = '';
  await D.doctor(['--fix', '--yes', id, '--offline'], { write: (t) => (out += t), sys, parts, tty: false, ops });
  if (process.platform === 'linux') {
    assert.match(said(), new RegExp(`^systemctl --user disable --now ${unit.replace('.', '\\.')}$`, 'm'), said());
    assert.match(out, new RegExp(`Fixed: TRouteAI: another start at login: ${unit.replace('.', '\\.')} is turned off \\(its file is kept\\)\\. To turn it on again: systemctl --user enable --now`), out);
  } else if (process.platform === 'darwin') {
    assert.match(said(), new RegExp(`^launchctl bootout gui/\\d+/${unit}$`, 'm'), said());
    assert.match(said(), new RegExp(`^launchctl disable gui/\\d+/${unit}$`, 'm'), said());
    assert.match(out, /Fixed: TRouteAI: another start at login: .* is turned off \(its file is kept\)\. To turn it on again: launchctl enable/, out);
  } else {
    // Windows: no other program starts the gateway at login; the gateway update says so, nothing is run.
    assert.equal(said(), '');
    assert.match(out, /Not fixed: TRouteAI: another start at login: on this system no other program starts the gateway at login\./, out);
  }
});

test('a gateway fix id the gateway update does not know is refused by it, not run', async () => {
  const r = await F.realOps({ sys }).gateway.repair('gateway-made-up', 'trouteai', () => {});
  assert.deepEqual(r, { ok: false, said: 'there is no gateway fix "gateway-made-up"' });
});

test('--json `updates` is the update plan pendingUpdates(): what is used and newer, in the plan order; unused left out', async () => {
  const item = (id, o) => ({ id, title: id, whenRunning: 'test', installable: false, info: async () => ({ installed: '1.0.0', latest: '1.1.0', method: 'npm', updateAvailable: true, canUpdate: true, ...o }), update: async () => ({ ok: true }), blocked: () => null, autoOk: () => true });
  const updateItems = () => [item('codex', { used: false }), item('claude', {}), item('hoprig', { latest: '1.0.0', updateAvailable: false })];
  let out = '';
  await D.doctor(['--json'], { write: (t) => (out += t), sys, parts: { ...parts, claudeDoctor: async () => null, updateItems }, tty: false });
  const j = JSON.parse(out);
  assert.deepEqual(j.updates, [{ id: 'claude', title: 'claude', from: '1.0.0', to: '1.1.0', when: 'auto' }], 'Automatic is the default');
});
