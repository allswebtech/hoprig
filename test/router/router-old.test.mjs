// A router left running by an older Hoprig, one this code cannot ask to close (a 404 on /__router, or a version from
// before the close route), is ended by its pid and replaced when it is Hoprig's own idle router; with a connection open
// it is left. Stand-ins: a small Node program laid out as an installed Hoprig (".../bin/hoprig.mjs router"), started by
// the test, on a port of the test's own; the new router is this checkout's, in the test's own state folder.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hoprig-router-old-'));
process.env.HOPRIG_CONFIG_DIR = path.join(tmp, 'config');
process.env.HOPRIG_STATE_DIR = path.join(tmp, 'state');
process.env.CLAUDE_CONFIG_DIR = path.join(tmp, 'claude');
delete process.env.HOPRIG_PROFILES_DIR;

const freePort = async () => {
  const s = http.createServer().listen(0, '127.0.0.1');
  await new Promise((r) => s.once('listening', r));
  const { port } = s.address();
  await new Promise((r) => s.close(r));
  return port;
};
const port = await freePort();
fs.mkdirSync(process.env.HOPRIG_CONFIG_DIR, { recursive: true });
fs.writeFileSync(path.join(process.env.HOPRIG_CONFIG_DIR, 'config.json'), JSON.stringify({ router: { port } }));

const R = await import('../../src/router.mjs');
const { routerLine } = await import('../../src/setup/doctor.mjs');
const { portListener } = await import('../../src/procid.mjs');

// The old router: "404" answers 404 to everything (as a router started under another key does); "0.4.4" answers its
// version on /__router and has no close route (it exits 3 on any POST, which an older router would send to a provider).
const OLD = path.join(tmp, 'old', 'lib', 'node_modules', 'hoprig', 'bin', 'hoprig.mjs');
fs.mkdirSync(path.dirname(OLD), { recursive: true });
fs.writeFileSync(OLD, `import http from 'node:http';
const [mode, port] = [process.env.OLD_MODE, Number(process.env.OLD_PORT)];
http.createServer((req, res) => {
  if (req.method === 'POST') process.exit(3);
  if (mode === '0.4.4' && req.url.endsWith('/__router')) return res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ ok: true, version: '0.4.4', pid: process.pid, inflight: 1 }));
  res.writeHead(404).end('{}');
}).listen(port, '127.0.0.1', () => process.stdout.write('listening\\n'));
`);
// A client of the old router from another process: it holds one connection open.
const HOLDER = path.join(tmp, 'holder.mjs');
fs.writeFileSync(HOLDER, `import net from 'node:net';
const c = net.connect(Number(process.argv[2]), '127.0.0.1', () => process.stdout.write('held\\n'));
c.on('error', () => {});
setInterval(() => {}, 1000);
`);

const started = [];
async function run(file, args, env = {}, word = 'listening') {
  const child = spawn(process.execPath, [file, ...args], { env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'inherit'] });
  started.push(child);
  child.exited = new Promise((r) => child.once('exit', (code, signal) => r({ code, signal })));
  await new Promise((resolve, reject) => {
    let out = '';
    child.stdout.on('data', (d) => (out += d) && out.includes(word) && resolve());
    child.once('exit', () => reject(new Error(`${path.basename(file)} ended before "${word}"`)));
  });
  return child;
}
const newRouters = [];
test.after(async () => {
  for (const c of started) if (c.exitCode === null && c.signalCode === null) c.kill('SIGKILL');
  for (const pid of newRouters) {
    try {
      process.kill(pid, 'SIGTERM');
    } catch { /* gone */ }
  }
  // A case that failed half way may leave the router this checkout started on the test's port: ended by its pid.
  const l = portListener(port);
  if (l && l.argv.at(-1) === 'router' && path.basename(l.argv.at(-2) || '') === 'hoprig.mjs') {
    try {
      process.kill(l.pid, 'SIGTERM');
    } catch { /* gone */ }
  }
  fs.rmSync(tmp, { recursive: true, force: true });
});

const linux = process.platform === 'linux';

test('an idle old router that answers 404 is ended and this version starts on its port', { skip: !linux && 'the listener is read from /proc' }, async () => {
  const old = await run(OLD, ['router'], { OLD_MODE: '404', OLD_PORT: String(port) });
  const url = await R.ensureRouter({ say: () => assert.fail('nothing to say') });
  const gone = await old.exited;
  assert.equal(gone.signal, 'SIGTERM', 'the old router was ended by its pid');
  const up = await (await fetch(`${url}/__router`)).json();
  newRouters.push(up.pid);
  assert.equal(up.version, R.diskVersion());
  assert.notEqual(up.pid, old.pid);
  assert.ok(up.since > Date.now() - 60_000 && up.since <= Date.now(), 'the router says since when it runs');
  const now = await R.routerNow();
  assert.deepEqual(now, { version: R.diskVersion(), pid: up.pid, since: up.since });
  assert.match(routerLine(now, R.diskVersion()).detail, new RegExp(`^${R.diskVersion().replace(/\./g, '\\.')}, pid ${up.pid}, since \\d{4}-\\d\\d-\\d\\d \\d\\d:\\d\\d UTC$`));
  process.kill(up.pid, 'SIGTERM');
  for (let i = 0; i < 50 && (await R.routerNow()).running !== false; i++) await new Promise((r) => setTimeout(r, 100));
});

test('an old router with no close route (0.4.4) is ended by its pid: no POST reaches it', { skip: !linux && 'the listener is read from /proc' }, async () => {
  const old = await run(OLD, ['router'], { OLD_MODE: '0.4.4', OLD_PORT: String(port) });
  const url = await R.ensureRouter({ say: () => assert.fail('nothing to say') });
  assert.equal((await old.exited).signal, 'SIGTERM', 'ended by a signal, not by a POST (exit 3)');
  const up = await (await fetch(`${url}/__router`)).json();
  newRouters.push(up.pid);
  assert.equal(up.version, R.diskVersion());
  process.kill(up.pid, 'SIGTERM');
  for (let i = 0; i < 50 && (await R.routerNow()).running !== false; i++) await new Promise((r) => setTimeout(r, 100));
});

test('an old router with a connection open is left, and why is said once', { skip: !linux && 'the listener is read from /proc' }, async () => {
  const old = await run(OLD, ['router'], { OLD_MODE: '404', OLD_PORT: String(port) });
  const holder = await run(HOLDER, [String(port)], {}, 'held');
  const said = [];
  await assert.rejects(R.ensureRouter({ say: (w) => said.push(w) }), /connections open/);
  assert.equal(said.length, 1);
  assert.match(said[0], new RegExp(`older Hoprig router \\(pid ${old.pid}\\) has connections open`));
  assert.equal(old.exitCode, null, 'the old router still runs');
  assert.deepEqual(await R.routerNow(), { version: null, pid: old.pid });
  holder.kill('SIGKILL');
  old.kill('SIGKILL');
  await old.exited;
});

test('a program on the port that is not a Hoprig router is left', { skip: !linux && 'the listener is read from /proc' }, async () => {
  const other = path.join(tmp, 'other.mjs');
  fs.copyFileSync(OLD, other);
  const child = await run(other, ['router'], { OLD_MODE: '404', OLD_PORT: String(port) });
  await assert.rejects(R.ensureRouter({ say: () => {} }), /held by another program/);
  assert.equal(child.exitCode, null);
  child.kill('SIGKILL');
  await child.exited;
});

test('a Hoprig router of a newer version (its package file says so) is left: older code never replaces it', { skip: !linux && 'the listener is read from /proc' }, async () => {
  const pkg = path.join(path.dirname(path.dirname(OLD)), 'package.json');
  fs.writeFileSync(pkg, JSON.stringify({ name: 'hoprig', version: '99.0.0' }));
  const old = await run(OLD, ['router'], { OLD_MODE: '404', OLD_PORT: String(port) });
  await assert.rejects(R.ensureRouter({ say: () => {} }), /newer Hoprig router \(99\.0\.0/);
  assert.equal(old.exitCode, null, 'it still runs');
  old.kill('SIGKILL');
  await old.exited;
  fs.rmSync(pkg);
});

test('doctor line: an older version, one that names none, none running', () => {
  assert.deepEqual(routerLine({ running: false }, '0.4.16').status, 'info');
  assert.match(routerLine({ version: null, pid: 41 }, '0.4.16').detail, /older Hoprig router, pid 41/);
  const older = routerLine({ version: '0.4.6', pid: 42, since: Date.UTC(2026, 11, 5, 6, 0) }, '0.4.16');
  assert.equal(older.status, 'warn');
  assert.match(older.detail, /^0\.4\.6, pid 42, since 2026-12-05 06:00 UTC \(this Hoprig is 0\.4\.16;/);
});
