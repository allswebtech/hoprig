// The on-demand start (a session's PRERUN, the router, Tia: every one calls the add-on's start) with the gateway's own
// service made (Health → Gateways → Run as a service): it goes through that service and never spawns a copy of its own,
// also while an update holds the gateway (it waits for the update's mark and then finds the update's new version
// running), also when the service's file still names a version folder that is gone (the file is written again with
// the folder that runs now, then the service starts), and also for a gateway the owner defined. systemctl is a stand-in
// that runs what the unit's ExecStart says; nothing real of systemd is reached.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { sandbox } from '../server/helpers.mjs';
import { traps } from '../machines/traps.mjs';
import { ownPort } from '../preview/ownports.mjs';

const skip = process.platform !== 'linux' && 'systemd user units are Linux';
const box = sandbox('gatewayonestarter-hold');
const { saveConfig } = await import('../../src/config.mjs');
const { localGateway } = await import('../../src/addons/localgateway.mjs');
const { SHIPPED, gatewayAddons } = await import('../../src/addons/gateways.mjs');
const { makeService, servicePlan, serviceNow } = await import('../../src/addons/gatewayservice.mjs');
const { stateDir, toolsDir } = await import('../../src/paths.mjs');

const port = await ownPort();
const relayPort = await ownPort();
process.env.DATA_DIR = path.join(box.root, 'gw-data');
process.env.XDG_CONFIG_HOME = path.join(box.home, '.config');
const units = path.join(box.home, '.config', 'systemd', 'user');
const seen = path.join(box.root, 'seen.jsonl');
const ctl = path.join(box.root, 'systemctl.log');
const standins = path.join(box.root, 'standins');
fs.mkdirSync(standins);
const trap = traps(box.root);
const savePath = process.env.PATH;

// A made-up gateway: it notes who started it (BY_SERVICE: the stand-in of systemd) and the file it runs from.
const ENTRY = `import fs from 'node:fs';
import http from 'node:http';
const port = Number(process.argv[process.argv.indexOf('--port') + 1]);
fs.appendFileSync(${JSON.stringify(seen)}, JSON.stringify({ pid: process.pid, by: process.env.BY_SERVICE || 'hoprig', file: process.argv[1] }) + '\\n');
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

// systemd as far as a gateway's service needs it, for any unit: start runs the unit's ExecStart in the background
// (marked BY_SERVICE) and keeps its pid, stop ends it, show gives the pid, is-active tells.
const SYSTEMCTL = path.join(standins, 'systemctl');
fs.writeFileSync(SYSTEMCTL, `#!/bin/sh
echo "systemctl $*" >> '${ctl}'
for U in "$@"; do :; done
F='${units}'/"$U"; P='${box.root}'/"$U".pid
[ -f "$P" ] || echo 0 > "$P"
case "$*" in
  *show*MainPID*) cat "$P" ;;
  *is-active*) if [ "$(cat "$P")" = 0 ]; then echo inactive; else echo active; fi ;;
  *" stop "*) M=$(cat "$P"); if [ "$M" -gt 1 ]; then kill "$M" 2>/dev/null; while kill -0 "$M" 2>/dev/null; do sleep 0.1; done; fi; echo 0 > "$P" ;;
  *" start "*|*"enable --now"*) if [ "$(cat "$P")" = 0 ]; then eval "BY_SERVICE=1 $(sed -n 's/^ExecStart=//p' "$F") >/dev/null 2>&1 &"; echo $! > "$P"; fi ;;
esac
exit 0
`, { mode: 0o755 });
const starts = () => (fs.existsSync(seen) ? fs.readFileSync(seen, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);
const calls = () => (fs.existsSync(ctl) ? fs.readFileSync(ctl, 'utf8').trim().split('\n').filter(Boolean) : []);
const startsStops = () => calls().filter((c) => / (start|stop) /.test(c));
const others = [];
test.after(() => {
  process.env.PATH = savePath;
  for (const s of starts()) try { process.kill(s.pid, 'SIGKILL'); } catch { /* gone */ }
  for (const c of others) try { c.kill('SIGKILL'); } catch { /* gone */ }
  box.cleanup();
});

saveConfig({ addons: { trouteai: { port } } });
const g = localGateway(SHIPPED[0], { shipped: true, reason: () => null, tools: { run, check }, sameUser: async () => 'own' });
const up = async (a = g) => {
  for (let i = 0; i < 100 && !(await a.answering()).up; i++) await new Promise((r) => setTimeout(r, 100));
  return (await a.answering()).up;
};
const noPidFile = (id) => assert.equal(fs.existsSync(path.join(stateDir(), 'addons', `${id}.pid`)), false, 'Hoprig started nothing of its own');

test('while an update holds the gateway, the on-demand start waits, starts nothing, and then finds the update\'s new version that its service runs', { skip }, async () => {
  process.env.PATH = trap.path(standins);
  assert.equal((await g.install({ onLine: () => {} })).ok, true);
  assert.equal((await makeService(servicePlan(g))).ok, true);
  assert.equal(await up(), true);
  assert.deepEqual(await g.stop(), { ok: true }, 'the update\'s stop, through the service');
  // The update of another process (the dashboard's updater) holds its mark.
  const holder = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { stdio: 'ignore' });
  others.push(holder);
  const mark = path.join(stateDir(), 'addons', 'trouteai.update.json');
  fs.writeFileSync(mark, JSON.stringify({ pid: holder.pid, at: Date.now(), port }));
  fs.writeFileSync(ctl, '');
  const before = starts().length;
  let done = null;
  const p = g.start().then((r) => (done = r)); // a session's PRERUN: hoprig addons start trouteai
  await new Promise((r) => setTimeout(r, 1500));
  assert.equal(done, null, 'the start still waits for the update');
  assert.deepEqual(startsStops(), [], 'no systemctl start while the update holds it');
  assert.equal(starts().length, before, 'and no copy of its own');
  // The update starts the new version through the service and ends its mark.
  spawnSync(SYSTEMCTL, ['--user', 'start', 'hoprig-gateway-trouteai.service']);
  assert.equal(await up(), true);
  fs.writeFileSync(ctl, '');
  fs.rmSync(mark);
  const r = await p;
  assert.equal(r.ok, true, r.error);
  assert.equal(r.already, true, 'it found the update\'s copy running');
  assert.deepEqual(startsStops(), [], 'and started nothing over it');
  assert.deepEqual(starts().slice(before).map((s) => s.by), ['1'], 'the one copy that runs is the service\'s');
  noPidFile('trouteai');
  holder.kill('SIGKILL');
  assert.deepEqual(await g.stop(), { ok: true });
  trap.check();
});

test('a service file that names a version folder that is gone: written again with the folder that runs now, then the service starts that one', { skip }, async () => {
  process.env.PATH = trap.path(standins);
  const plan = servicePlan(g);
  const [, entry] = g.command();
  assert.ok(entry.startsWith(toolsDir()) && fs.existsSync(entry), entry);
  const gone = path.join(toolsDir(), 'trouteai-v', '0.0.1-gone', 'node_modules', 'trouteai', 'bin', 'trouteai.mjs');
  assert.equal(fs.existsSync(gone), false);
  fs.writeFileSync(path.join(units, 'hoprig-gateway-trouteai.service'), plan.text.split(`"${entry}"`).join(`"${gone}"`));
  fs.writeFileSync(ctl, '');
  const before = starts().length;
  const r = await g.start();
  assert.equal(r.ok, true, r.error);
  assert.equal(r.service, true);
  assert.equal(fs.readFileSync(path.join(units, 'hoprig-gateway-trouteai.service'), 'utf8'), plan.text);
  const c = calls();
  assert.ok(c.indexOf('systemctl --user daemon-reload') >= 0 && c.indexOf('systemctl --user daemon-reload') < c.indexOf('systemctl --user start hoprig-gateway-trouteai.service'), c.join(' | '));
  assert.deepEqual(starts().slice(before).map((s) => [s.by, s.file]), [['1', entry]], 'one copy, the service\'s, from the folder that runs now');
  noPidFile('trouteai');
  assert.deepEqual(await g.stop(), { ok: true });
  trap.check();
});

test('a gateway the owner defined, its service made: the on-demand start goes through that service too', { skip }, async () => {
  process.env.PATH = trap.path(standins);
  const script = path.join(box.root, 'relay.mjs');
  fs.writeFileSync(script, ENTRY);
  const program = path.join(box.root, 'relay');
  fs.writeFileSync(program, `#!/bin/sh\nexec "${process.execPath}" "${script}" "$@"\n`, { mode: 0o755 });
  saveConfig({ addons: { trouteai: { port } }, gateways: { defined: [{ id: 'relay', title: 'Relay', bin: program, sha256: crypto.createHash('sha256').update(fs.readFileSync(program)).digest('hex'), port: relayPort, args: ['--port', 'PORT'] }] } });
  const relay = gatewayAddons().find((a) => a.id === 'relay');
  assert.ok(relay, 'the definition is loaded');
  const plan = servicePlan(relay);
  assert.equal(plan.kind, 'systemd');
  fs.mkdirSync(units, { recursive: true });
  fs.writeFileSync(plan.file, plan.text); // made on the owner's press earlier, not running now
  fs.writeFileSync(ctl, '');
  const before = starts().length;
  try {
    const r = await relay.start();
    assert.equal(r.ok, true, r.error);
    assert.equal(r.service, true);
    assert.deepEqual(startsStops(), ['systemctl --user start hoprig-gateway-relay.service']);
    assert.deepEqual(starts().slice(before).map((s) => s.by), ['1'], 'the one copy that runs is the service\'s');
    noPidFile('relay');
    assert.equal((await relay.answering()).mine, true, 'and it is the gateway');
  } finally {
    await serviceNow(plan, 'stop');
    trap.check();
  }
});
