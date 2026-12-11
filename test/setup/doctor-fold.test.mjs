// What the doctor shows first: one line per product this computer uses (TRouteAI only where it is used), the problems
// by class, and the coding kits, projects and skills folded unless a line of them fails. --all shows every check.
import assert from 'node:assert/strict';
import path from 'node:path';
import { test } from 'node:test';
import { fakeBin, fakeClaude, fakeFetch, pathWith, scratch, windowsFacts } from './helpers.mjs';
import { closedGateways } from '../seal.mjs';

const s = scratch();
test.after(s.cleanup);
globalThis.fetch = fakeFetch({});
(await import('../../src/config.mjs')).saveConfig({ server: { port: await (await import('../../src/machines/tunnels.mjs')).freePort() }, addons: closedGateways() });
const K = await import('../../src/setup/checks.mjs');
const D = await import('../../src/setup/doctor.mjs');
const F = await import('../../src/setup/fixes.mjs');
const { which } = await import('../../src/setup/system.mjs');

const bin = fakeBin(path.join(s.tmp, 'bin'), { claude: fakeClaude({ loggedIn: true }), tmux: 'echo "tmux 3.4"' });
const env = { ...process.env, PATH: pathWith(s.tmp, bin) };
// Windows: winget is there and starts, as on a usual computer (its line when it does not start:
// test/pcsetup/winget-start.test.mjs). Linux and macOS never look for it.
const facts = windowsFacts(env);
const winget = (c) => process.platform === 'win32' && /^winget(\.exe)?$/i.test(String(c));
const run = async (argv, o) => (winget(argv[0]) ? { ok: true, code: 0, stdout: 'v1.12.350\r\n', stderr: '' } : facts(argv, o));
const sys = K.sysInfo({ env, has: (c) => winget(c) || (c !== 'systemctl' && !!which(c, env, process.platform)), pm: null, root: false, run, probe: async () => 200, running: async () => null, ownGateways: false });
const NONE = { trouteai: null, remoteGateways: [], claude: true, tools: [], link: false, dashboard: true, gateways: [] };
const parts = (used = NONE, pc = []) => ({
  pc: async () => pc,
  skills: async () => ({ user: { installed: [], suggested: [{ id: 'pdf', name: 'pdf', why: ['for PDF files'], command: 'hoprig skills add pdf --user' }] }, updates: [], checked: true }),
  workspace: async () => [], units: async () => [], runs: async () => [], uses: async () => used, routerNow: async () => null,
});
const text = async (args, p) => {
  let out = '';
  const code = await D.doctor(args, { write: (t) => (out += t), sys, parts: p, tty: false });
  return { out, code };
};

test('one line per product: TRouteAI only where it is used, here or on another computer', async () => {
  const none = await text(['--offline'], parts());
  assert.match(none.out, /^Hoprig \S+ [✓!✗] {3}Claude Code 2\.1\.300 [✓!✗]$/m);
  assert.doesNotMatch(none.out, /TRouteAI/);
  const remote = await text(['--offline'], parts({ ...NONE, trouteai: 'remote', remoteGateways: [{ machine: 'box2', gateway: 'trouteai' }] }));
  assert.match(remote.out, /TRouteAI \(on box2\) ✓/);
  const off = await text(['--offline'], parts({ ...NONE, claude: false }));
  assert.doesNotMatch(off.out.split('\n').find((l) => /^Hoprig /.test(l)), /Claude Code/, 'Claude Code turned off here: no product line');
});

test('kits, projects and skills are folded: a warning there is not shown, a failing line is; --all shows them all', async () => {
  const kit = { id: 'node.node', label: 'Node.js', status: 'fail', detail: 'missing', fix: 'nvm install --lts', group: 'kit:node' };
  const r = await text(['--offline'], parts(NONE, [kit]));
  assert.doesNotMatch(r.out, /Node\.js|pdf/, 'a coding kit (a suggestion here) and a skill suggestion are folded');
  assert.match(r.out, /All checks \(\d+\): hop doctor --all/);
  const proj = { id: 'projects', label: 'Projects folder', status: 'fail', detail: 'it is a file', fix: 'mv ~/projects ~/projects.old', group: 'projects' };
  const p = await text(['--offline'], parts(NONE, [kit, proj]));
  assert.match(p.out, /Only you:\n.*✗ Projects folder\s+it is a file/);
  assert.equal(p.code, 1);
  const all = await text(['--offline', '--all'], parts(NONE, [kit]));
  for (const g of ['This computer', 'Claude Code and providers', 'Dashboard', 'Coding tools', 'Skills']) assert.match(all.out, new RegExp(`\\n${g}\\n`));
  assert.match(all.out, /✓ Claude Code\s+2\.1\.300/);
});

test('a gateway nothing here uses is not looked at; its copy on disk is one line of information, shown only with --all', async () => {
  let knocked = 0;
  const fake = { id: 'trouteai', title: 'TRouteAI', copyInfo: () => ({ copy: 'own', version: '1.1.13' }), answering: async () => (knocked++, { mine: false, up: false }), folders: () => ({ copy: '/nowhere', data: '/nowhere', global: null }), gateway: { port: () => 1 } };
  const C = await import('../../src/setup/checks.mjs');
  const list = await C.allChecks({ sys: { ...sys, ownGateways: true, gateways: [fake] }, offline: true, used: NONE });
  assert.deepEqual(list.filter((c) => c.id.startsWith('gateway-')).map((c) => [c.id, c.status]), [['gateway-trouteai-unused', 'info']]);
  const line = list.find((c) => c.id === 'gateway-trouteai-unused');
  assert.match(line.detail, /1\.1\.13 is on disk, and nothing on this computer uses it/);
  assert.equal(F.repairOf(line).class, 'info');
  const plan = F.fixPlan(F.withRepairs([line]));
  assert.equal(plan.self.length + plan.ask.length + plan.owner.length, 0, 'not a fix, not a problem');
  // Used here: its lines are asked for.
  assert.equal(knocked, 0, 'nothing asked of a gateway nothing uses');
  await C.allChecks({ sys: { ...sys, ownGateways: true, gateways: [fake] }, offline: true, used: { ...NONE, trouteai: 'here', gateways: ['trouteai'] } });
  assert.equal(knocked, 1);
});

test('an older computer\'s answer without `repair` still works: its fixes are found from its ids', () => {
  const old = [
    { id: 'password', label: 'Dashboard password', status: 'fail', detail: 'not set', fix: 'hoprig passwd', group: 'Dashboard' },
    { id: 'service', label: 'Background service', status: 'warn', detail: 'not installed', fix: 'hoprig service install', group: 'Dashboard' },
    { id: 'node', label: 'Node.js', status: 'ok', detail: '24.13.1', fix: '', group: 'This computer' },
  ];
  const plan = F.fixPlan(F.withRepairs(old));
  assert.deepEqual(plan.self.map((c) => c.repair.id), ['password']);
  assert.deepEqual(plan.ask.map((c) => c.repair.id), ['service-install']);
  assert.equal(F.withRepairs(old)[2].repair, null);
  assert.equal(F.withRepairs(old)[0].product, 'hoprig');
});
