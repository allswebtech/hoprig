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
  // Offline nothing is asked of another computer: "not checked", never ✓ (it was ✓ with no look before 0.4.30).
  const remote = await text(['--offline'], parts({ ...NONE, trouteai: 'remote', remoteGateways: [{ machine: 'box2', gateway: 'trouteai' }] }));
  assert.match(remote.out, /TRouteAI \(on box2\) · not checked/);
  assert.doesNotMatch(remote.out, /TRouteAI \(on box2\) ✓/);
  const off = await text(['--offline'], parts({ ...NONE, claude: false }));
  assert.doesNotMatch(off.out.split('\n').find((l) => /^Hoprig /.test(l)), /Claude Code/, 'Claude Code turned off here: no product line');
});

test('a gateway used from elsewhere: ✓ only when it is ready, ! with its computer when not; an address that answers as it counts', async () => {
  const REMOTE = { ...NONE, trouteai: 'remote', remoteGateways: [{ machine: 'box2', gateway: 'trouteai' }] };
  const asked = [];
  // Online, with nothing else asked: no `claude doctor`, no update plan.
  const ask = (list) => ({ remoteReady: async (o) => (asked.push(o), list), claudeDoctor: async () => null, updateItems: () => [] });
  const ready = await text([], { ...parts(REMOTE), ...ask([{ where: 'box2', kind: 'hoprig', state: 'ready' }]) });
  assert.match(ready.out, /TRouteAI \(on box2\) ✓/);
  assert.deepEqual(asked.at(-1), { offline: false, known: ['box2'], fresh: false });
  // The look after the fixes (doctor's "Now", fresh) asks again: a fix may have changed the answer.
  await D.look({ sys, offline: false, parts: { ...parts(REMOTE), ...ask([]) }, fresh: true });
  assert.equal(asked.at(-1).fresh, true);
  const down = await text([], { ...parts(REMOTE), ...ask([{ where: 'box2', kind: 'hoprig', state: 'not-ready', reason: 'database' }]) });
  assert.match(down.out, /TRouteAI \(on box2\) !/);
  assert.match(down.out, /Only you:\n.*! TRouteAI on box2\s+not ready on box2: its database does not answer\n.*fix: on box2: hop doctor/);
  // a provider straight at an address, with the gateway's own key (no Hoprig key): found by its answer.
  const direct = await text(['--json'], { ...parts(NONE), ...ask([{ where: 'tai.example.com', kind: 'direct', state: 'ready' }]) });
  const j = JSON.parse(direct.out);
  assert.equal(j.uses.trouteai, 'remote');
  assert.deepEqual(j.uses.remoteGateways, [{ machine: 'tai.example.com', gateway: 'trouteai' }]);
  assert.deepEqual(j.products.find((p) => p.id === 'trouteai'), { id: 'trouteai', name: 'TRouteAI', version: null, status: 'ok', where: 'tai.example.com' });
  assert.equal(NONE.remoteGateways.length, 0, 'what uses() gave is not changed');
});

test('a provider with the gateway own key at an address whose gateway is down: TRouteAI ! with that host, from the files', async () => {
  const U = await import('../../src/setup/uses.mjs');
  const R = await import('../../src/setup/remoteready.mjs');
  // A key of the gateway's own shape, made up here (no line of this file has a key's shape).
  const keyed = { name: 'tai', env: { ANTHROPIC_BASE_URL: 'https://tai.example.com', ANTHROPIC_AUTH_TOKEN: ['sk', '0123456789abcdef', 'a1b2c3', 'd4e5f607'].join('-') } };
  const facts = { startedAt: () => null, serviceMade: () => false, shared: () => false, toolRanAt: () => null, fixedLink: () => false };
  const p = {
    ...parts(),
    uses: async () => U.uses({ profiles: [keyed], gateways: [{ id: 'trouteai', port: 20017 }], sys: { env: {} }, facts }),
    remoteReady: (o) => R.remoteReady({ ...o, profiles: [keyed], fetchImpl: async () => ({ status: 502, body: null, text: async () => '<html>Bad gateway</html>' }) }),
    claudeDoctor: async () => null,
    updateItems: () => [],
  };
  R.forgetReady();
  const r = await text(['--check'], p);
  assert.match(r.out, /TRouteAI \(on tai\.example\.com\) !/);
  assert.match(r.out, /Only you:\n.*! TRouteAI on tai\.example\.com\s+tai\.example\.com does not answer \(it answers HTTP 502\)/);
  R.forgetReady();
  const off = await text(['--check', '--offline'], p);
  assert.match(off.out, /TRouteAI \(on tai\.example\.com\) · not checked/);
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

// The ready GETs of a TRouteAI elsewhere (5 s at most each) run beside the other checks: the look waited for them
// before it started any other check, which added about a second to every `hop doctor` (measured on a server).
test('the ready state of a gateway elsewhere is asked beside the other checks, not before them', async () => {
  const REMOTE = { ...NONE, trouteai: 'remote', remoteGateways: [{ machine: 'box2', gateway: 'trouteai' }] };
  let checking = false;
  let during = null;
  const p = {
    ...parts(REMOTE),
    pc: async () => ((checking = true), []),
    remoteReady: async () => {
      for (let i = 0; i < 150 && !checking; i++) await new Promise((r) => setTimeout(r, 20));
      during = checking;
      return [{ where: 'box2', kind: 'hoprig', state: 'ready' }];
    },
    claudeDoctor: async () => null,
  };
  const r = await D.look({ sys, offline: false, parts: p, readOnly: true });
  assert.equal(during, true, 'the other checks ran while the ready state was asked');
  assert.equal(r.results.find((c) => c.id === 'gateway-trouteai-remote:box2')?.status, 'ok');
  assert.deepEqual(D.productLine(r.results, r.used).find((x) => x.id === 'trouteai'), { id: 'trouteai', name: 'TRouteAI', version: null, status: 'ok', where: 'box2' });
});

// Health is read only when the owner opens it or presses Refresh, so its look asks the ready state again every time:
// a TRouteAI that answers again shows its tick at the next Refresh, and one that went down its "!". The answer kept in
// the process (10 minutes) showed the state before as the current one.
test('Health asks the ready state of a gateway elsewhere again at every look', async () => {
  const U = await import('../../src/setup/uses.mjs');
  const R = await import('../../src/setup/remoteready.mjs');
  const H = await import('../../src/machines/health.mjs');
  // A key of the gateway's own shape, made up here (no line of this file has a key's shape).
  const keyed = { name: 'tai', env: { ANTHROPIC_BASE_URL: 'https://tai.example.com', ANTHROPIC_AUTH_TOKEN: ['sk', '0123456789abcdef', 'a1b2c3', 'd4e5f607'].join('-') } };
  const facts = { startedAt: () => null, serviceMade: () => false, shared: () => false, toolRanAt: () => null, fixedLink: () => false };
  let up = false;
  let asked = 0;
  const fetchImpl = async () => (asked++, up ? { status: 200, body: null, text: async () => '{"ready":true,"reason":"ok"}' } : { status: 502, body: null, text: async () => '<html>Bad gateway</html>' });
  const p = {
    ...parts(),
    uses: async () => U.uses({ profiles: [keyed], gateways: [{ id: 'trouteai', port: 20017 }], sys: { env: {} }, facts }),
    remoteReady: (o) => R.remoteReady({ ...o, profiles: [keyed], fetchImpl }),
    claudeDoctor: async () => null,
  };
  // Health's own look, with this file's computer and parts (its box line is not what this test is about).
  const health = async () => (await H.localChecks({ parts: { look: ({ box, ...o }) => D.look({ ...o, sys, parts: p }), plans: async () => ({}) } })).find((c) => c.id === 'gateway-trouteai-remote:tai.example.com');
  R.forgetReady();
  assert.equal((await health()).status, 'warn');
  up = true;
  assert.equal((await health()).status, 'ok', 'it answers again: a tick at the next Refresh');
  up = false;
  assert.match((await health()).detail, /^tai\.example\.com does not answer/, 'it went down: "!" at once');
  assert.equal(asked, 3);
  // The doctor's other looks in one process keep the answer: a second one asks nothing.
  await D.look({ sys, offline: false, parts: p, readOnly: true });
  assert.equal(asked, 3);
  R.forgetReady();
});
