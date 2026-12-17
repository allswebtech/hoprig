// Run as a service takes over a gateway's service file that Hoprig did not write (src/addons/servicetakeover.mjs):
// one unit of the same name, Hoprig's text, a copy of the old file kept, the old file's own settings kept in a drop-in
// Hoprig writes, and a hand-made port-free drop-in (the same condition Hoprig's unit holds) taken in once, with the
// owner's other drop-ins left alone. A file the same in effect is not written again (makeService compares in effect,
// as the doctor does), and only this process's own Node is masked in that compare. Everything runs in a scratch home
// with a stand-in for every command; nothing of systemd or launchd is reached.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { scratch } from '../setup/helpers.mjs';

const s = scratch();
test.after(() => s.cleanup());
const { makeService, removeService, rewriteService, sameService, servicePlan } = await import('../../src/addons/gatewayservice.mjs');
const { KEPT, entries, keptDir } = await import('../../src/addons/servicetakeover.mjs');
const { stateDir, toolsDir } = await import('../../src/paths.mjs');

const home = process.env.HOME; // the scratch home
const PORT = 20999;
const DATA = path.join(s.tmp, 'alpha-data');
const entryOf = (v) => path.join(toolsDir(), 'alpha-v', v, 'node_modules', 'alpha', 'bin', 'alpha.mjs');
const gw = (v = '1.2.0') => ({
  id: 'alpha', title: 'Gateway alpha', ownCopy: true, marksFirst: false, gateway: { port: () => PORT },
  command: () => [process.execPath, entryOf(v), '--port', String(PORT), '--data-dir', DATA],
  listen: () => ({ args: [], env: { HOST: '127.0.0.1' } }),
  logPath: () => path.join(stateDir(), 'addons', 'alpha.log'),
});
const ENV = { PATH: '/usr/local/bin:/usr/bin:/bin' }; // seal: servicePlan's input, written into the unit's text only
const plan = (platform = 'linux', env = ENV) => servicePlan(gw(), { platform, env, home, uid: 501 });
const LINUX = { skip: process.platform === 'win32' && 'POSIX paths in the unit texts' };
const stand = (active = 'inactive') => {
  const calls = [];
  const run = async (argv) => {
    calls.push(argv.join(' '));
    return { ok: true, stdout: argv.includes('is-active') ? `${active}\n` : argv.includes('is-enabled') ? 'enabled\n' : '', stderr: '' };
  };
  return { calls, run };
};
const unitDir = () => path.dirname(plan().file);
const dropIns = () => path.join(unitDir(), 'hoprig-gateway-alpha.service.d');
const reset = () => {
  fs.rmSync(path.join(home, '.config'), { recursive: true, force: true });
  fs.rmSync(keptDir(), { recursive: true, force: true });
  fs.mkdirSync(dropIns(), { recursive: true });
};
// The settings systemd would run with: the unit, then its drop-ins in name order.
const inEffect = () => [plan().file, ...fs.readdirSync(dropIns()).sort().map((n) => path.join(dropIns(), n))].flatMap((f) => entries(fs.readFileSync(f, 'utf8')));

// A unit made by hand, as on a computer whose gateway service was set up before Hoprig wrote one: an older start
// line, a variable of the owner's own, a memory limit, another restart rule and another target.
const HAND = `[Unit]
Description=TRouteAI gateway (by hand)
After=network-online.target

[Service]
Type=simple
ExecStart=/usr/bin/env node ${path.join(s.tmp, 'old', 'trouteai.mjs')} --port ${PORT}
Environment="PATH=/opt/old/bin:/usr/bin:/bin" "TROUTEAI_TRUST_PROXY=loopback"
Environment=HOST=0.0.0.0
MemoryMax=2G
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
`;
// The drop-in made by hand beside it: the start is skipped while something answers on the port.
const PORT_FREE = `[Service]\nExecCondition=/bin/bash -c '! (exec 3<>/dev/tcp/127.0.0.1/${PORT}) 2>/dev/null'\n`;
const OWN = '[Service]\nNice=5\n'; // another drop-in of the owner's, of another kind

test('a unit made by hand, with a port-free drop-in: one unit, Hoprig\'s text, nothing of the owner\'s lost, the condition once', LINUX, async () => {
  reset();
  const p = plan();
  fs.writeFileSync(p.file, HAND);
  fs.writeFileSync(path.join(dropIns(), 'port-free.conf'), PORT_FREE);
  fs.writeFileSync(path.join(dropIns(), 'limits.conf'), OWN);
  const { calls, run } = stand();
  const r = await makeService(p, { run });
  assert.equal(r.ok, true, r.lines.join(' | '));
  assert.equal(fs.readFileSync(p.file, 'utf8'), p.text, 'the unit is Hoprig\'s text');
  assert.deepEqual(fs.readdirSync(unitDir()).filter((n) => n.endsWith('.service')), ['hoprig-gateway-alpha.service'], 'no second unit');
  assert.equal(fs.readFileSync(path.join(keptDir(), 'hoprig-gateway-alpha.service'), 'utf8'), HAND, 'a copy of the old unit is kept');
  assert.equal(fs.readFileSync(path.join(keptDir(), 'hoprig-gateway-alpha.service.d-port-free.conf'), 'utf8'), PORT_FREE);
  assert.deepEqual(fs.readdirSync(dropIns()).sort(), [KEPT, 'limits.conf'], 'the twin is taken in, the owner\'s other drop-in stays');
  assert.equal(fs.readFileSync(path.join(dropIns(), 'limits.conf'), 'utf8'), OWN);
  const kept = fs.readFileSync(path.join(dropIns(), KEPT), 'utf8');
  assert.equal(fs.statSync(path.join(dropIns(), KEPT)).mode & 0o777, 0o600, 'it may hold a variable of the owner\'s');
  for (const line of ['Environment="TROUTEAI_TRUST_PROXY=loopback"', 'MemoryMax=2G', 'Restart=always']) assert.match(kept, new RegExp(`^${line.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'm'), line);
  assert.doesNotMatch(kept, /ExecStart|PATH=|HOST=|Description|ExecCondition|RestartSec|After=/, 'Hoprig\'s own lines and what it sets the same are not repeated');
  assert.match(r.lines.join('\n'), /Not carried .*WantedBy=multi-user\.target/);
  // In effect: what runs is Hoprig's line, the owner's settings win where he set his own, the condition is there once.
  const all = inEffect();
  const last = (k) => all.filter((e) => e.key === k).at(-1)?.value;
  assert.equal(last('ExecStart'), p.text.match(/^ExecStart=(.*)$/m)[1]);
  assert.deepEqual([last('MemoryMax'), last('Restart'), last('Nice')], ['2G', 'always', '5']);
  assert.equal(all.filter((e) => e.key === 'ExecCondition').length, 1, 'one port-free condition, Hoprig\'s');
  assert.equal(all.filter((e) => e.key === 'Environment' && /HOST=0\.0\.0\.0/.test(e.value)).length, 0, 'the listen words are Hoprig\'s');
  assert.deepEqual(calls, ['systemctl --user daemon-reload', 'systemctl --user enable --now hoprig-gateway-alpha.service']);
  // Pressed again while it runs: nothing changes.
  const again = stand('active');
  const r2 = await makeService(plan(), { run: again.run });
  assert.equal(r2.already, true, r2.lines.join(' | '));
  assert.deepEqual(again.calls, ['systemctl --user is-active hoprig-gateway-alpha.service', 'systemctl --user is-enabled hoprig-gateway-alpha.service']);
  assert.equal(fs.readFileSync(path.join(dropIns(), KEPT), 'utf8'), kept);
});

test('Hoprig\'s own unit with a hand-made port-free drop-in beside it: the update\'s rewrite takes the drop-in in, reloads, and restarts nothing', LINUX, async () => {
  reset();
  const p = plan();
  fs.writeFileSync(p.file, p.text);
  fs.writeFileSync(path.join(dropIns(), 'port-free.conf'), PORT_FREE);
  fs.writeFileSync(path.join(dropIns(), 'mount.conf'), '[Service]\nExecCondition=/usr/bin/test -d /mnt/data\n'); // the owner's own condition
  const { calls, run } = stand();
  const r = await rewriteService(p, { run });
  assert.equal(r.ok, true, r.lines.join(' | '));
  assert.equal(r.changed, false, 'the unit is unchanged: the update does not restart for this');
  assert.deepEqual(calls, ['systemctl --user daemon-reload']);
  assert.deepEqual(fs.readdirSync(dropIns()).sort(), ['mount.conf']);
  assert.equal(fs.readFileSync(p.file, 'utf8'), p.text);
  assert.equal(fs.existsSync(path.join(keptDir(), 'hoprig-gateway-alpha.service')), false, 'Hoprig\'s own unit is not copied');
  // Nothing more to take in: as before, nothing is done.
  const twice = stand();
  assert.equal((await rewriteService(p, { run: twice.run })).changed, false);
  assert.deepEqual(twice.calls, []);
});

test('Run as a service on a unit the same in effect (another PATH, another Node that is there): not written, not enabled again', LINUX, async () => {
  reset();
  const other = path.join(s.tmp, 'other-node', 'bin', 'node');
  fs.mkdirSync(path.dirname(other), { recursive: true });
  if (!fs.existsSync(other)) fs.symlinkSync(process.execPath, other);
  const theirs = plan('linux', { PATH: `${path.join(home, '.local', 'bin')}:/usr/bin:/bin` }).text.split(`"${process.execPath}"`).join(`"${other}"`); // seal: servicePlan's input, written into the unit's text only
  fs.writeFileSync(plan().file, theirs);
  const { calls, run } = stand('active');
  const r = await makeService(plan(), { run });
  assert.equal(r.already, true, r.lines.join(' | '));
  assert.equal(fs.readFileSync(plan().file, 'utf8'), theirs, 'not written');
  assert.deepEqual(calls, ['systemctl --user is-active hoprig-gateway-alpha.service', 'systemctl --user is-enabled hoprig-gateway-alpha.service'], 'no daemon-reload, no enable');
  // It does not run: started, still not written.
  const off = stand('inactive');
  assert.equal((await makeService(plan(), { run: off.run })).ok, true);
  assert.equal(fs.readFileSync(plan().file, 'utf8'), theirs);
  assert.deepEqual(off.calls, ['systemctl --user is-active hoprig-gateway-alpha.service', 'systemctl --user daemon-reload', 'systemctl --user enable --now hoprig-gateway-alpha.service']);
});

test('only this process\'s own Node is masked: another program in the start line (the old global form) is compared as it is', LINUX, () => {
  const bin = (d) => {
    const f = path.join(s.tmp, d, 'bin', 'trouteai');
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, '#!/usr/bin/env node\n', { mode: 0o755 });
    return f;
  };
  const [a, b] = [bin('global-a'), bin('global-b')];
  const want = plan().text.replace(/^ExecStart="[^"]+" "[^"]+"/m, `ExecStart="${a}"`);
  assert.equal(sameService(want, want), true);
  assert.equal(sameService(want.replace(`"${a}"`, `"${b}"`), want), false, 'another global copy is another program');
  // The own copy: another Node that is there is the same, as before.
  const other = path.join(s.tmp, 'other-node', 'bin', 'node');
  assert.equal(sameService(plan().text.split(`"${process.execPath}"`).join(`"${other}"`), plan().text), true);
  // macOS: the same rule for the plist's first program string.
  const mac = plan('darwin').text;
  assert.equal(sameService(mac.replace(`<string>${process.execPath}</string>`, `<string>${other}</string>`), mac), true);
  const macGlobal = mac.replace(`<string>${process.execPath}</string>\n      <string>${entryOf('1.2.0')}</string>`, `<string>${a}</string>`);
  assert.equal(sameService(macGlobal.replace(`<string>${a}</string>`, `<string>${b}</string>`), macGlobal), false);
});

test('taking the service away removes the drop-in Hoprig wrote and leaves the owner\'s', LINUX, async () => {
  reset();
  const p = plan();
  fs.writeFileSync(p.file, HAND);
  fs.writeFileSync(path.join(dropIns(), 'limits.conf'), OWN);
  assert.equal((await makeService(p, stand())).ok, true);
  assert.equal(fs.existsSync(path.join(dropIns(), KEPT)), true);
  const r = await removeService(p, stand());
  assert.equal(r.ok, true);
  assert.equal(fs.existsSync(p.file), false);
  assert.deepEqual(fs.readdirSync(dropIns()), ['limits.conf']);
  // Without drop-ins of the owner's, its folder goes too.
  reset();
  fs.writeFileSync(p.file, HAND);
  assert.equal((await makeService(p, stand())).ok, true);
  await removeService(p, stand());
  assert.equal(fs.existsSync(dropIns()), false);
});

test('macOS: an agent file of the same name made by hand is kept as a copy before Hoprig writes its own; Windows makes none', LINUX, async () => {
  reset();
  const p = plan('darwin');
  const before = '<?xml version="1.0"?>\n<plist version="1.0"><dict><key>Label</key><string>local.hoprig.gateway.alpha</string></dict></plist>\n';
  fs.mkdirSync(path.dirname(p.file), { recursive: true });
  fs.writeFileSync(p.file, before);
  const { calls, run } = stand();
  const r = await makeService(p, { run });
  assert.equal(r.ok, true, r.lines.join(' | '));
  assert.equal(fs.readFileSync(p.file, 'utf8'), p.text);
  assert.equal(fs.readFileSync(path.join(keptDir(), path.basename(p.file)), 'utf8'), before);
  assert.deepEqual(calls, [`launchctl bootstrap gui/501 ${p.file}`]);
  const win = plan('win32');
  assert.equal(win.kind, 'none');
  assert.equal((await makeService(win, { run })).ok, false);
});
