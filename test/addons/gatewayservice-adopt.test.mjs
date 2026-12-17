// A service file of the gateway's name that Hoprig did not write (made by hand, as some owners did before Run as a
// service existed): the start a session or the page asks for adopts it (servicetakeover.mjs) and says so in its answer,
// with where the copy of the old file is kept, and the one copy that runs is the service's. A systemctl stand-in runs
// what the unit's ExecStart says; nothing real of systemd is run.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { sandbox } from '../server/helpers.mjs';
import { traps } from '../machines/traps.mjs';
import { ownPort } from '../preview/ownports.mjs';

const skip = process.platform !== 'linux' && 'systemd user units are Linux';
const box = sandbox('gatewayservice-adopt');
const { saveConfig } = await import('../../src/config.mjs');
const { localGateway } = await import('../../src/addons/localgateway.mjs');
const { SHIPPED } = await import('../../src/addons/gateways.mjs');
const { servicePlan } = await import('../../src/addons/gatewayservice.mjs');
const { keptDir } = await import('../../src/addons/servicetakeover.mjs');

const port = await ownPort();
saveConfig({ addons: { trouteai: { port } } });
process.env.DATA_DIR = path.join(box.root, 'gw-data');
process.env.XDG_CONFIG_HOME = path.join(box.home, '.config');
const seen = path.join(box.root, 'seen.jsonl');
const ctl = path.join(box.root, 'systemctl.log');
const mainPid = path.join(box.root, 'main.pid');
const standins = path.join(box.root, 'standins');
fs.mkdirSync(standins);
const trap = traps(box.root);
const savePath = process.env.PATH;
const unit = path.join(box.home, '.config', 'systemd', 'user', 'hoprig-gateway-trouteai.service');

const ENTRY = `import fs from 'node:fs';
import http from 'node:http';
const port = Number(process.argv[process.argv.indexOf('--port') + 1]);
fs.appendFileSync(${JSON.stringify(seen)}, JSON.stringify({ pid: process.pid, by: process.env.BY_SERVICE || 'hoprig' }) + '\\n');
http.createServer((q, s) => s.end(q.url === '/healthz' ? 'ok' : 'gw')).listen(port, '127.0.0.1');
process.on('SIGTERM', () => process.exit(0));
`;
const run = async (argv, { onLine = () => {} } = {}) => {
  const prefix = argv[argv.indexOf('--prefix') + 1];
  const version = argv.at(-1).slice(argv.at(-1).lastIndexOf('@') + 1);
  const pkg = path.join(prefix, 'node_modules', 'trouteai');
  fs.mkdirSync(path.join(pkg, 'bin'), { recursive: true });
  fs.writeFileSync(path.join(pkg, 'package.json'), JSON.stringify({ name: 'trouteai', version, bin: { trouteai: 'bin/trouteai.mjs' } }));
  fs.writeFileSync(path.join(pkg, 'bin', 'trouteai.mjs'), ENTRY);
  fs.mkdirSync(path.join(prefix, 'node_modules', '.bin'), { recursive: true });
  fs.rmSync(path.join(prefix, 'node_modules', '.bin', 'trouteai'), { force: true });
  fs.symlinkSync(path.join('..', 'trouteai', 'bin', 'trouteai.mjs'), path.join(prefix, 'node_modules', '.bin', 'trouteai'));
  onLine(`added trouteai@${version}`);
  return { ok: true, code: 0 };
};
const check = async (argv) => ({ ok: true, stdout: `TRouteAI ${JSON.parse(fs.readFileSync(path.join(path.dirname(path.dirname(argv[1])), 'package.json'), 'utf8')).version}\n`, stderr: '' });

fs.writeFileSync(path.join(standins, 'systemctl'), `#!/bin/sh
echo "systemctl $*" >> '${ctl}'
case "$*" in
  *show*MainPID*) cat '${mainPid}' ;;
  *is-active*) if [ "$(cat '${mainPid}')" = 0 ]; then echo inactive; else echo active; fi ;;
  *" stop "*) P=$(cat '${mainPid}'); if [ "$P" -gt 1 ]; then kill "$P" 2>/dev/null; while kill -0 "$P" 2>/dev/null; do sleep 0.1; done; fi; echo 0 > '${mainPid}' ;;
  *" start "*) if [ "$(cat '${mainPid}')" = 0 ]; then eval "BY_SERVICE=1 $(sed -n 's/^ExecStart=//p' '${unit}') >/dev/null 2>&1 &"; echo $! > '${mainPid}'; fi ;;
esac
exit 0
`, { mode: 0o755 });
fs.writeFileSync(mainPid, '0\n');
const starts = () => (fs.existsSync(seen) ? fs.readFileSync(seen, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);
test.after(() => {
  process.env.PATH = savePath;
  for (const s of starts()) try { process.kill(s.pid, 'SIGKILL'); } catch { /* gone */ }
  box.cleanup();
});

const g = localGateway(SHIPPED[0], { shipped: true, reason: () => null, tools: { run, check }, sameUser: async () => 'own' });

test('a unit of the same name made by hand: the start adopts it, says so with the kept copy, and the service runs the one copy', { skip }, async () => {
  process.env.PATH = trap.path(standins);
  assert.equal((await g.install({ onLine: () => {} })).ok, true);
  const plan = servicePlan(g);
  const [node, entry] = g.command();
  const hand = `[Unit]\nDescription=my gateway\n\n[Service]\nExecStart=${node} ${entry} --port ${port}\nEnvironment=MY_OWN=1\nRestart=always\n\n[Install]\nWantedBy=default.target\n`;
  fs.mkdirSync(path.dirname(unit), { recursive: true });
  fs.writeFileSync(unit, hand);
  const before = starts().length;
  const r = await g.start();
  assert.equal(r.ok, true, r.error);
  assert.equal(r.service, true);
  assert.equal(fs.readFileSync(unit, 'utf8'), plan.text, 'adopted: the unit is Hoprig\'s text');
  assert.equal(fs.readFileSync(path.join(keptDir(), 'hoprig-gateway-trouteai.service'), 'utf8'), hand, 'the old file is kept');
  assert.match(String(r.note || ''), /made by hand|did not write/, 'the answer says it was adopted');
  assert.ok(String(r.note).includes(keptDir()), 'and where the copy of the old file is');
  assert.deepEqual(starts().slice(before).map((s) => s.by), ['1'], 'the one copy that runs is the service\'s');
  // Started again while it runs: nothing to adopt, nothing said.
  const again = await g.start();
  assert.equal(again.ok, true, again.error);
  assert.equal(again.note, undefined);
  await g.stop();
  trap.check();
});

test('the command prints what the start said about the adopted file (a session\'s PRERUN shows it on its error stream)', { skip }, async () => {
  const src = fs.readFileSync(new URL('../../src/addons/cli.mjs', import.meta.url), 'utf8');
  const at = src.indexOf("case 'start':");
  assert.ok(at > 0);
  assert.match(src.slice(at, src.indexOf("case 'stop':", at)), /r\.note/, 'the start\'s note is printed');
});

test('Run as a service on a unit that runs but is not enabled (adopted at a start, or enabled by nobody): enabled for the next boot, not written again', { skip }, async () => {
  const plan = servicePlan(g);
  fs.writeFileSync(unit, plan.text);
  const { makeService } = await import('../../src/addons/gatewayservice.mjs');
  const said = (enabled) => {
    const calls = [];
    const run = async (argv) => {
      calls.push(argv.join(' '));
      const a = argv.join(' ');
      return { ok: true, stdout: a.includes('is-active') ? 'active\n' : a.includes('is-enabled') ? `${enabled}\n` : '', stderr: '' };
    };
    return { calls, run };
  };
  const off = said('disabled');
  const r = await makeService(plan, { run: off.run });
  assert.equal(r.ok, true, r.lines.join(' | '));
  assert.notEqual(r.already, true, 'not called already while it would not start at the next boot');
  assert.ok(off.calls.includes('systemctl --user enable --now hoprig-gateway-trouteai.service'), off.calls.join(' | '));
  assert.equal(fs.readFileSync(unit, 'utf8'), plan.text);
  const on = said('enabled');
  const r2 = await makeService(plan, { run: on.run });
  assert.equal(r2.already, true, r2.lines.join(' | '));
  assert.ok(!on.calls.some((c) => /enable --now|daemon-reload/.test(c)), on.calls.join(' | '));
  fs.rmSync(unit, { force: true });
});

test('a unit made by hand that names another data folder is left as it is at a start, an update or the doctor\'s own fix, and said; the owner\'s press takes it over', { skip }, async () => {
  const { rewriteService, makeService, handMadeElsewhere } = await import('../../src/addons/gatewayservice.mjs');
  const plan = servicePlan(g);
  const [node, entry] = g.command();
  const other = path.join(box.root, 'his-own-data');
  const hand = `[Unit]\nDescription=my gateway\n\n[Service]\nExecStart=${node} ${entry} --port ${port} --data-dir ${other}\nRestart=on-failure\n\n[Install]\nWantedBy=default.target\n`;
  fs.writeFileSync(unit, hand);
  assert.match(String(handMadeElsewhere(hand, plan)), new RegExp(`another data folder \\(${other.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\)`));
  assert.equal(handMadeElsewhere(plan.text, plan), null, 'Hoprig\'s own file: nothing to leave');
  assert.equal(handMadeElsewhere(hand.replace(` --data-dir ${other}`, ''), plan), null, 'no folder named: taken over as before');
  // The update's switch and the doctor's by-itself fix: nothing written.
  const w = await rewriteService(plan, { run: async () => ({ ok: true, stdout: '', stderr: '' }) });
  assert.deepEqual([w.ok, w.changed, typeof w.left], [true, false, 'string']);
  assert.equal(fs.readFileSync(unit, 'utf8'), hand);
  // A session's start: the service is started as it is, and the answer says why it was left.
  process.env.PATH = trap.path(standins);
  fs.writeFileSync(ctl, '');
  const r = await g.start();
  assert.equal(fs.readFileSync(unit, 'utf8'), hand, 'left as it is');
  assert.match(String(r.note || r.error || ''), /made by hand/);
  assert.ok(fs.readFileSync(ctl, 'utf8').includes('--user start hoprig-gateway-trouteai.service'), 'started through the service as it is');
  await g.stop();
  // His press (Run as a service) takes it over, as before.
  const m = await makeService(plan, { run: async (argv) => ({ ok: true, stdout: argv.includes('is-active') ? 'inactive\n' : '', stderr: '' }) });
  assert.equal(m.ok, true, m.lines.join(' | '));
  assert.equal(fs.readFileSync(unit, 'utf8'), plan.text);
  fs.rmSync(unit, { force: true });
  trap.check();
});

test('a unit made by hand that names another port: a start that fails says why the file was left as it is', { skip }, async () => {
  const plan = servicePlan(g);
  const [node, entry] = g.command();
  const other = await ownPort();
  const hand = `[Unit]\nDescription=my gateway\n\n[Service]\nExecStart=${node} ${entry} --port ${other}\nRestart=on-failure\n\n[Install]\nWantedBy=default.target\n`;
  fs.mkdirSync(path.dirname(unit), { recursive: true });
  fs.writeFileSync(unit, hand);
  process.env.PATH = trap.path(standins);
  try {
    // The update's start (a short wait here) and a session's start (30 seconds): it runs on its own port, not Hoprig's.
    for (const o of [{ work: { startMs: 1000, stillMs: 0, limitMs: 5000 } }, {}]) {
      const r = await g.start(o);
      assert.equal(r.ok, false, 'Hoprig\'s port never answers');
      assert.match(String(r.error), new RegExp(`did not answer on port ${port}`));
      assert.match(String(r.error), new RegExp(`made by hand.*another port \\(${other}\\)`), r.error);
      assert.equal(fs.readFileSync(unit, 'utf8'), hand, 'left as it is');
      await g.stop();
    }
  } finally {
    fs.rmSync(unit, { force: true });
  }
  trap.check();
});
