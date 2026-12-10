// One starter (DESIGN-doctor-update section 7, mechanism 3): once the gateway's own service is made, every start and
// stop of the add-on goes through it (a systemctl stand-in here: it runs what the unit's ExecStart says), Hoprig spawns
// no copy of its own beside it, a copy started beside it by an older version is ended at the stop, an older unit text
// is written again before the start, and the unit carries the port-free condition. Nothing real of systemd is run.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { sandbox } from '../server/helpers.mjs';
import { traps } from '../machines/traps.mjs';
import { ownPort } from '../preview/ownports.mjs';

const skip = process.platform !== 'linux' && 'systemd user units are Linux';
const box = sandbox('gatewayonestarter');
const { saveConfig } = await import('../../src/config.mjs');
const { localGateway } = await import('../../src/addons/localgateway.mjs');
const { SHIPPED } = await import('../../src/addons/gateways.mjs');
const { makeService, servicePlan } = await import('../../src/addons/gatewayservice.mjs');
const { stateDir } = await import('../../src/paths.mjs');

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

// systemd as far as the gateway needs it: start runs the unit's ExecStart in the background (marked BY_SERVICE) and
// keeps its pid, stop ends it, show gives the pid, is-active tells, daemon-reload is noted.
fs.writeFileSync(path.join(standins, 'systemctl'), `#!/bin/sh
echo "systemctl $*" >> '${ctl}'
case "$*" in
  *show*MainPID*) cat '${mainPid}' ;;
  *is-active*) if [ "$(cat '${mainPid}')" = 0 ]; then echo inactive; else echo active; fi ;;
  *" stop "*) P=$(cat '${mainPid}'); if [ "$P" -gt 1 ]; then kill "$P" 2>/dev/null; while kill -0 "$P" 2>/dev/null; do sleep 0.1; done; fi; echo 0 > '${mainPid}' ;;
  *" start "*|*"enable --now"*) if [ "$(cat '${mainPid}')" = 0 ]; then eval "BY_SERVICE=1 $(sed -n 's/^ExecStart=//p' '${unit}') >/dev/null 2>&1 &"; echo $! > '${mainPid}'; fi ;;
esac
exit 0
`, { mode: 0o755 });
fs.writeFileSync(mainPid, '0\n');
const starts = () => (fs.existsSync(seen) ? fs.readFileSync(seen, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);
const calls = () => (fs.existsSync(ctl) ? fs.readFileSync(ctl, 'utf8').trim().split('\n').filter(Boolean) : []);
const strays = [];
test.after(() => {
  process.env.PATH = savePath;
  for (const s of starts()) try { process.kill(s.pid, 'SIGKILL'); } catch { /* gone */ }
  for (const c of strays) try { c.kill('SIGKILL'); } catch { /* gone */ }
  box.cleanup();
});

const g = localGateway(SHIPPED[0], { shipped: true, reason: () => null, tools: { run, check }, sameUser: async () => 'own' });

test('its service made: start and stop go through systemctl, Hoprig spawns no copy of its own and writes no pid file', { skip }, async () => {
  process.env.PATH = trap.path(standins);
  assert.equal((await g.install({ onLine: () => {} })).ok, true);
  const plan = servicePlan(g);
  assert.equal((await makeService(plan)).ok, true);
  for (let i = 0; i < 50 && !(await g.answering()).up; i++) await new Promise((r) => setTimeout(r, 100));
  assert.deepEqual((await g.stop()), { ok: true });
  assert.equal((await g.answering()).up, false);
  fs.writeFileSync(ctl, '');
  const before = starts().length;
  const r = await g.start();
  assert.equal(r.ok, true, r.error);
  assert.equal(r.service, true);
  assert.deepEqual(calls().filter((c) => / (start|stop) /.test(c)), ['systemctl --user start hoprig-gateway-trouteai.service']);
  assert.deepEqual(starts().slice(before).map((s) => s.by), ['1'], 'the one copy that runs is the service\'s');
  assert.equal(fs.existsSync(path.join(stateDir(), 'addons', 'trouteai.pid')), false, 'Hoprig started nothing of its own');
  fs.writeFileSync(ctl, '');
  assert.deepEqual(await g.stop(), { ok: true });
  assert.deepEqual(calls().filter((c) => / (start|stop) /.test(c)), ['systemctl --user stop hoprig-gateway-trouteai.service']);
  assert.equal((await g.answering()).up, false);
  trap.check();
});

test('a copy started beside the service by an older version is ended at the stop, after the service', { skip }, async () => {
  process.env.PATH = trap.path(standins);
  const [node, entry, ...args] = g.command();
  const stray = spawn(node, [entry, ...args], { stdio: 'ignore' });
  strays.push(stray);
  for (let i = 0; i < 50 && !(await g.answering()).up; i++) await new Promise((r) => setTimeout(r, 100));
  fs.writeFileSync(ctl, '');
  const s = await g.stop();
  assert.equal(s.ok, true, s.error);
  assert.match(calls().join('\n'), /--user stop hoprig-gateway-trouteai\.service/);
  assert.equal((await g.answering()).up, false, 'the stray copy is gone too');
  trap.check();
});

test('a unit an older version wrote is written again before its start; the unit holds the port-free condition', { skip }, async () => {
  process.env.PATH = trap.path(standins);
  const plan = servicePlan(g);
  assert.match(plan.text, new RegExp(`^ExecCondition="[^"]+" "-e" "const s=require\\('net'\\)\\.connect\\(${port},'127\\.0\\.0\\.1'\\);`, 'm'));
  assert.ok(plan.text.indexOf('ExecCondition=') < plan.text.indexOf('ExecStart='));
  fs.writeFileSync(unit, plan.text.replace(/^ExecCondition=.*\n/m, '')); // the file as 0.4.27 wrote it
  fs.writeFileSync(ctl, '');
  const r = await g.start();
  assert.equal(r.ok, true, r.error);
  assert.equal(fs.readFileSync(unit, 'utf8'), plan.text, 'written as this version writes it');
  const c = calls();
  assert.ok(c.indexOf('systemctl --user daemon-reload') >= 0 && c.indexOf('systemctl --user daemon-reload') < c.indexOf('systemctl --user start hoprig-gateway-trouteai.service'), c.join(' | '));
  await g.stop();
  trap.check();
});

test('the port-free condition itself: it ends with 1 while something answers on the port, with 0 when nothing does', { skip }, async () => {
  const { portFreeCheck } = await import('../../src/addons/gatewayservice.mjs');
  const [node, flag, js] = portFreeCheck(g);
  const code = () => new Promise((r) => spawn(node, [flag, js], { stdio: 'ignore' }).on('exit', r));
  assert.equal(await code(), 0, 'nothing listens');
  const http = await import('node:http');
  const s = http.createServer((q, res) => res.end('x'));
  await new Promise((r) => s.listen(port, '127.0.0.1', r));
  try {
    assert.equal(await code(), 1, 'something answers: the start is skipped');
  } finally {
    await new Promise((r) => s.close(r));
  }
});
