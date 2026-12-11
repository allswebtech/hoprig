// GWSTOP-1: a gateway started soon after a stop is never ended by that stop. The stand-in behaves as the shipped
// gateway does: a wrapper that passes its signals on to its server (its memory cap re-runs it as a child), and a server
// that keeps listening for seven seconds after SIGTERM while it drains, then ends. Every signal it gets is written down.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { sandbox } from '../server/helpers.mjs';
import { ownPort } from '../preview/ownports.mjs';
import { endOwnProcesses } from '../seal.mjs';

const skip = process.platform === 'win32' && 'POSIX process groups and scripts';
const box = sandbox('gwstop');
const { saveConfig } = await import('../../src/config.mjs');
const { gatewayAddons } = await import('../../src/addons/gateways.mjs');
const { traps } = await import('../machines/traps.mjs');

const freePort = ownPort;
const nap = (ms) => new Promise((r) => setTimeout(r, ms));
const signals = path.join(box.root, 'signals.log');
const servers = path.join(box.root, 'servers.log');
const wrappers = path.join(box.root, 'wrappers.log');
const script = path.join(box.root, 'slowstop.mjs');
fs.writeFileSync(script, `import fs from 'node:fs';
import http from 'node:http';
import { spawn } from 'node:child_process';
const note = (s) => fs.appendFileSync(${JSON.stringify(signals)}, process.pid + ' ' + s + ' ' + Date.now() + '\\n');
if (!process.env.SLOWSTOP_CHILD) {
  fs.appendFileSync(${JSON.stringify(wrappers)}, process.pid + '\\n');
  const child = spawn(process.execPath, process.argv.slice(1), { stdio: 'inherit', env: { ...process.env, SLOWSTOP_CHILD: '1' } });
  for (const s of ['SIGTERM', 'SIGINT', 'SIGHUP']) process.on(s, () => { note('wrapper-' + s); try { child.kill(s); } catch {} });
  child.on('exit', (code) => process.exit(code ?? 1));
} else {
  const port = Number(process.argv[process.argv.indexOf('--port') + 1]);
  fs.appendFileSync(${JSON.stringify(servers)}, process.pid + '\\n');
  const server = http.createServer((q, s) => s.end('ok')).listen(port, '127.0.0.1');
  let stopping = false;
  for (const s of ['SIGTERM', 'SIGINT', 'SIGHUP']) process.on(s, () => {
    note(s);
    if (stopping) return;
    stopping = true;
    setTimeout(() => { server.close(); server.closeAllConnections?.(); setTimeout(() => process.exit(0), 200); }, 7000);
  });
}
`);
const program = path.join(box.root, 'slowstop');
fs.writeFileSync(program, `#!/bin/sh\nexec "${process.execPath}" "${script}" "$@"\n`, { mode: 0o755 });
const port = await freePort();
// Deaf: a server that lets SIGTERM pass and only SIGKILL ends.
const deafPids = path.join(box.root, 'deaf.log');
const deafScript = path.join(box.root, 'deaf.mjs');
fs.writeFileSync(deafScript, `import fs from 'node:fs';
import http from 'node:http';
fs.appendFileSync(${JSON.stringify(deafPids)}, process.pid + '\\n');
process.on('SIGTERM', () => {});
http.createServer((q, s) => s.end('ok')).listen(Number(process.argv[process.argv.indexOf('--port') + 1]), '127.0.0.1');
`);
const deaf = path.join(box.root, 'deaf');
fs.writeFileSync(deaf, `#!/bin/sh\nexec "${process.execPath}" "${deafScript}" "$@"\n`, { mode: 0o755 });
const deafPort = await freePort();
const trap = traps(box.root);
process.env.PATH = trap.path();
saveConfig({ gateways: { defined: [
  { id: 'slowstop', title: 'Slow stop', bin: program, sha256: crypto.createHash('sha256').update(fs.readFileSync(program)).digest('hex'), port, args: ['--port', 'PORT'] },
  { id: 'deaf', title: 'Deaf', bin: deaf, sha256: crypto.createHash('sha256').update(fs.readFileSync(deaf)).digest('hex'), port: deafPort, args: ['--port', 'PORT'] },
] } });
const gw = () => gatewayAddons().find((a) => a.id === 'slowstop');
const lines = (f) => (fs.existsSync(f) ? fs.readFileSync(f, 'utf8').trim().split('\n').filter(Boolean) : []);
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const newest = () => Number(lines(servers).at(-1));
const signalsOf = (pid) => lines(signals).filter((l) => l.startsWith(`${pid} `));

// Everything this file started ends here, also after a failed assert, before anything that may wait: a stop of a
// gateway that drains waits seven seconds, and when that wait was cut a wrapper and its server lived on for hours.
test.after(() => {
  endOwnProcesses([...lines(wrappers), ...lines(servers), ...lines(deafPids)]);
  box.cleanup();
});

test('GWSTOP-1: a start right after a stop of a gateway that drains for seven seconds keeps running after 60 seconds', { skip, timeout: 120_000 }, async () => {
  assert.equal((await gw().start()).ok, true);
  const first = newest();
  const stopped = await gw().stop();
  assert.equal(stopped.ok, true, stopped.error);
  const s = await gw().start();
  assert.equal(s.ok, true, s.error);
  const second = newest();
  assert.notEqual(second, first, 'a new server runs');
  await nap(60_000);
  assert.deepEqual(signalsOf(second), [], 'the new server got no signal');
  assert.equal(alive(second), true, 'the new server still runs');
  assert.equal((await gw().status()).running, true);
  trap.check();
});

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..');
const command = (...args) => new Promise((r) => {
  const c = spawn(process.execPath, [path.join(ROOT, 'bin', 'hoprig.mjs'), ...args], { env: process.env, stdio: 'ignore' });
  c.on('exit', (code) => r(code));
});
const drained = async () => {
  for (let i = 0; i < 100 && lines(servers).map(Number).some((p) => p !== newest() && alive(p)); i++) await nap(200);
};

test('GWSTOP-3: a start while a stop runs waits for it, then starts: the gateway runs after 30 seconds; two stops at once signal once', { skip, timeout: 120_000 }, async () => {
  assert.equal((await gw().start()).ok, true);
  const first = newest();
  let firstDone = 0;
  const stops = [gw().stop().then((r) => ((firstDone = Date.now()), r)), gw().stop()];
  await nap(1000);
  const s = await gw().start();
  assert.equal(s.ok, true, s.error);
  assert.equal(s.already, false, 'it waited for the stop and started a new one');
  const [one, two] = await Promise.all(stops);
  assert.equal(one.ok, true, one.error);
  assert.deepEqual(two, { ok: true, already: true }, 'the second stop waited for the first and found it stopped');
  // One stop signals the group and the listener (the wrapper passes it on too); the second stop signals nothing.
  assert.deepEqual(signalsOf(first).filter((l) => Number(l.split(' ')[2]) > firstDone), [], 'no signal after the first stop returned');
  await nap(30_000);
  assert.equal(alive(newest()), true);
  assert.notEqual(newest(), first);
  assert.equal((await gw().status()).running, true);
  await drained();
});

test('GWSTOP-3: the same through the command: a stop, and a start typed while it drains; the gateway runs after 30 seconds', { skip, timeout: 120_000 }, async () => {
  if (!(await gw().status()).running) assert.equal((await gw().start()).ok, true);
  const first = newest();
  const stopped = command('addons', 'stop', 'slowstop');
  await nap(1500);
  assert.equal(await command('addons', 'start', 'slowstop'), 0);
  assert.equal(await stopped, 0);
  assert.notEqual(newest(), first, 'a new server runs');
  await nap(30_000);
  assert.deepEqual(signalsOf(newest()), []);
  assert.equal(alive(newest()), true);
  await drained();
});

test('GWSTOP-3: the same through the dashboard route: Stop, then Start as soon as it answers; the gateway runs after 30 seconds', { skip, timeout: 120_000 }, async () => {
  const { addonsFeature } = await import('../../src/addons/feature.mjs');
  class HttpError extends Error {}
  const f = addonsFeature({ HttpError, readJson: async () => ({}) }, { addons: [gw()] });
  const press = async (what) => {
    const [, re, fn] = f.routes.find(([m, r]) => m === 'POST' && r.test(`/api/addons/slowstop/${what}`));
    await fn({ headers: {} }, re.exec(`/api/addons/slowstop/${what}`));
    for (let i = 0; i < 400 && f.jobs.get('slowstop')?.running; i++) await nap(100);
    return f.jobs.get('slowstop').result;
  };
  if (!(await gw().status()).running) assert.equal((await gw().start()).ok, true);
  const first = newest();
  assert.equal((await press('stop')).ok, true);
  assert.equal((await press('start')).ok, true);
  assert.notEqual(newest(), first);
  await nap(30_000);
  assert.deepEqual(signalsOf(newest()), []);
  assert.equal(alive(newest()), true);
});

// A gateway that lets SIGTERM pass ends only by SIGKILL, and its port closes a moment after it: the system closes a
// killed process's socket once its memory is freed. Stop looked at the port at once and said it could not be stopped.
test('a gateway that only SIGKILL ends is said stopped once it ended, never "could not be stopped"', { skip, timeout: 60_000 }, async () => {
  const d = () => gatewayAddons().find((a) => a.id === 'deaf');
  assert.equal((await d().start()).ok, true);
  const pid = Number(lines(deafPids).at(-1));
  const stopped = await d().stop();
  assert.equal(stopped.ok, true, stopped.error);
  for (let i = 0; i < 50 && alive(pid); i++) await nap(100);
  assert.equal(alive(pid), false, 'SIGKILL ended it');
  assert.equal((await d().status()).running, false);
});
