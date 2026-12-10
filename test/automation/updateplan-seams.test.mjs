// The seams of the one update plan (automation/updater.mjs) with the doctor's look and the gateway update, for real:
// what this computer uses comes from setup/uses.mjs through the doctor's look (overview.mjs lookUses) over the files of
// a scratch home, and the TRouteAI step goes through addons/gatewayupdate.mjs updateGateway into the staged update of a
// gateway add-on. Stand-ins: npm (it writes a made-up package into the prefix it is given), the gateway program (it
// answers its health and ready routes), and the coding tools' programs. updateGateway and gatewayQuiet are the real
// ones, handed only the add-on to work on (their `find`).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { sandbox } from '../server/helpers.mjs';
import { ownPort } from '../preview/ownports.mjs';

const skip = process.platform === 'win32' && 'POSIX layout of the stand-in';
const box = sandbox('updateseams');
const { saveConfig, loadConfig } = await import('../../src/config.mjs');
const { writeProfile } = await import('../../src/profiles.mjs');
const { localGateway } = await import('../../src/addons/localgateway.mjs');
const { SHIPPED, GATEWAY_PIN } = await import('../../src/addons/gateways.mjs');
const { toolsDir, stateDir, profilesDir } = await import('../../src/paths.mjs');
const O = await import('../../src/addons/owncopy.mjs');
const GU = await import('../../src/addons/gatewayupdate.mjs');
const { createUpdater } = await import('../../src/automation/updater.mjs');
const { gatewayItem, toolItem, usesHere } = await import('../../src/automation/updateitems.mjs');
const { lookUses } = await import('../../src/setup/overview.mjs');

const port = await ownPort();
saveConfig({ addons: { trouteai: { port } } });
process.env.DATA_DIR = path.join(box.root, 'gw-data');
fs.mkdirSync(process.env.DATA_DIR, { recursive: true });
const seen = path.join(box.root, 'seen.jsonl');

const entry = (version) => `import fs from 'node:fs';
import http from 'node:http';
const port = Number(process.argv[process.argv.indexOf('--port') + 1]);
fs.appendFileSync(${JSON.stringify(seen)}, JSON.stringify({ version: ${JSON.stringify(version)}, argv: process.argv.slice(1), pid: process.pid }) + '\\n');
http.createServer((q, s) => {
  if (q.url.startsWith('/api/health/ready')) { s.writeHead(200, { 'content-type': 'application/json' }); return s.end(JSON.stringify({ ready: true, reason: 'ok' })); }
  s.end(q.url === '/healthz' ? 'ok' : 'gw');
}).listen(port, '127.0.0.1');
process.on('SIGTERM', () => process.exit(0));
`;
const npm = {
  run: async (argv, { onLine = () => {} } = {}) => {
    const prefix = argv[argv.indexOf('--prefix') + 1];
    const version = argv.at(-1).slice(argv.at(-1).lastIndexOf('@') + 1);
    const pkg = path.join(prefix, 'node_modules', 'trouteai');
    fs.mkdirSync(path.join(pkg, 'bin'), { recursive: true });
    fs.writeFileSync(path.join(pkg, 'package.json'), JSON.stringify({ name: 'trouteai', version, bin: { trouteai: 'bin/trouteai.mjs' } }));
    fs.writeFileSync(path.join(pkg, 'bin', 'trouteai.mjs'), entry(version));
    fs.mkdirSync(path.join(prefix, 'node_modules', '.bin'), { recursive: true });
    const shim = path.join(prefix, 'node_modules', '.bin', 'trouteai');
    fs.rmSync(shim, { force: true });
    fs.symlinkSync(path.join('..', 'trouteai', 'bin', 'trouteai.mjs'), shim);
    onLine(`added trouteai@${version}`);
    return { ok: true, code: 0 };
  },
  check: async (argv) => ({ ok: true, stdout: `TRouteAI ${JSON.parse(fs.readFileSync(path.join(path.dirname(path.dirname(argv[1])), 'package.json'), 'utf8')).version}\n`, stderr: '' }),
};
const starts = () => (fs.existsSync(seen) ? fs.readFileSync(seen, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);
const gw = localGateway(SHIPPED[0], { shipped: true, reason: () => null, tools: npm, sameUser: async () => 'own' });
const find = (id) => (id === gw.id ? gw : null);
// The gateway update's own module; only the add-on it finds is this test's.
const seam = { ...GU, updateGateway: (id, o = {}) => GU.updateGateway(id, { ...o, find }), gatewayQuiet: (id) => GU.gatewayQuiet(id, { find }) };

const settle = async (u) => {
  for (let i = 0; i < 2400; i++) {
    const l = u.log(0);
    if (!l.running) return l;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error('the update did not end');
};
const make = (items) => {
  let cfg = {};
  return createUpdater({ items, cards: async () => [], config: () => cfg, saveConfig: (p) => (cfg = { ...cfg, ...p }), sleep: async () => {}, waitStepMs: 0 });
};
// A provider whose PRERUN starts the shipped gateway: the way a computer uses it (uses.mjs).
const gatewayProvider = (on) => {
  if (on) writeProfile('gw', { prerun: 'hoprig addons start trouteai', env: { ANTHROPIC_BASE_URL: `http://127.0.0.1:${port}` } });
  else for (const f of fs.readdirSync(profilesDir())) if (f.startsWith('gw')) fs.rmSync(path.join(profilesDir(), f), { recursive: true, force: true });
};
const tool = (name, from, to) => ({ name, updateItem: { whenRunning: 'keeps-copy' }, info: async () => ({ installed: from, latest: to, method: 'npm', updateAvailable: true }), installedVersion: () => from, update: async () => ({ ok: true, version: to }) });

test.after(async () => {
  await gw.stop().catch(() => {});
  for (const s of starts()) if (s.pid > 1) try { process.kill(s.pid, 'SIGKILL'); } catch { /* gone */ }
  box.cleanup();
});

test('an update plan whose TRouteAI step goes through updateGateway into the staged update; usesHere says it is used', { skip }, async () => {
  gatewayProvider(true);
  // The copy in the layout before version folders, made to be an older one, and running.
  await gw.install({ onLine: () => {} });
  const pj = path.join(toolsDir(), 'trouteai', 'node_modules', 'trouteai', 'package.json');
  fs.writeFileSync(pj, JSON.stringify({ ...JSON.parse(fs.readFileSync(pj, 'utf8')), version: '1.1.11' }));
  assert.equal((await gw.start()).ok, true);
  const old = starts().at(-1);

  assert.equal((await usesHere())[gw.id], 'here', 'the update plan sees the gateway used here (uses.mjs with the gateway add-ons)');
  const u = make([gatewayItem({ gatewayupdate: seam, addon: gw, pin: GATEWAY_PIN })]);
  const p = await u.preview('all');
  assert.deepEqual(p.ids, [gw.id], JSON.stringify(p));
  const lines = [];
  const r = await u.start('all');
  assert.deepEqual(r.ids, [gw.id]);
  const l = await settle(u);
  lines.push(...l.lines.map((x) => (typeof x === 'string' ? x : x.line || x.text || JSON.stringify(x))));
  assert.equal(l.results?.[0]?.ok ?? l.results?.[gw.id]?.ok, true, JSON.stringify(l));
  assert.equal((await gw.status()).version, GATEWAY_PIN);
  assert.equal(O.currentFolder(gw.id), path.join(toolsDir(), 'trouteai-v', GATEWAY_PIN), 'the pointer names the new version folder');
  const now = starts().at(-1);
  assert.notEqual(now.pid, old.pid, 'stopped and started again');
  assert.ok(now.argv[0].startsWith(path.join(toolsDir(), 'trouteai-v', GATEWAY_PIN) + path.sep), now.argv[0]);
  assert.equal(fs.existsSync(path.join(stateDir(), 'addons', 'trouteai.update.json')), false, 'the update mark is off');
  assert.ok(lines.some((x) => x.includes(`trouteai@${GATEWAY_PIN}`)), lines.join('\n'));
  assert.equal((await u.pendingUpdates()).length, 0, 'nothing waits once it is at the pin');
  await gw.stop();
});

test('uses() filters the plan: no gateway provider and no OpenCode: only Claude Code; with them: all three, in order', async () => {
  const uses = () => lookUses();
  const items = () => [
    gatewayItem({ gatewayupdate: seam, uses, pin: '9.9.9', addon: { profile: () => ({ name: 'gw' }), status: async () => ({ installed: true, version: '1.1.11' }) } }),
    toolItem('claude', { tool: tool('Claude Code', '2.1.341', '2.1.342'), uses, updatesItself: () => false }),
    toolItem('opencode', { tool: tool('OpenCode', '0.1.0', '0.2.0'), uses }),
  ];
  gatewayProvider(false);
  // A start of it in the last 30 days counts as used too (its pid file or log): the test above started it.
  for (const f of ['trouteai.pid', 'trouteai.log']) fs.rmSync(path.join(stateDir(), 'addons', f), { force: true });
  saveConfig({ codingTools: ['claude'] });
  let u = make(items());
  let v = await u.view();
  assert.deepEqual(v.items.map((x) => x.id), ['claude', 'opencode'], 'no TRouteAI row where it is not used');
  let r = await u.start('all');
  assert.deepEqual(r.ids, ['claude']);
  assert.deepEqual(r.skipped, [{ id: 'opencode', why: 'not used on this computer' }]);
  await settle(u);
  assert.deepEqual((await u.pendingUpdates()).map((x) => x.id), ['claude']);

  gatewayProvider(true);
  saveConfig({ codingTools: ['claude', 'opencode'] });
  assert.deepEqual(loadConfig().codingTools, ['claude', 'opencode']);
  u = make(items());
  v = await u.view();
  assert.deepEqual(v.items.map((x) => x.id), [gw.id, 'claude', 'opencode']);
  const pv = await u.preview('all');
  assert.deepEqual(pv.ids, [gw.id, 'claude', 'opencode'], `TRouteAI first; left out: ${JSON.stringify(pv.skipped)}`);
});
