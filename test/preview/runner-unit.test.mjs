// A2 of the preview lane: a preview launched as one unit (src/preview/runner.mjs start { env, setup }), on a real tmux
// backend: the values of `env` never stand on the typed line (a file of mode 600 the wrapper reads and removes), the
// program gets them and HOPRIG_PREVIEW; the record keeps the process group and the wrapper's identity, and Stop ends
// the whole group with the port free; set-up steps run first in the same terminal (phase setup), a failed one is
// `failed` with its last lines; the branch and commit are read from .git, and a changed branch is said.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import test from 'node:test';
import { sandbox } from '../server/helpers.mjs';
import { TmuxBackend } from '../../src/server/backends/tmux.mjs';
import { tmuxUsable } from '../../src/server/backends/index.mjs';
import { allow } from '../../src/ship/allow.mjs';
import { cleanPreview } from '../../src/preview/manifest.mjs';
import { envFileOf, makeRunner, idOf } from '../../src/preview/runner.mjs';
import { store } from '../../src/preview/store.mjs';
import { ownPorts } from './ownports.mjs';

const skip = (!tmuxUsable() || process.platform === 'win32') && 'no tmux 3.2 or newer here (or Windows)';
const box = sandbox('preview-runner-unit');
const tmux = new TmuxBackend({ socket: `hoprig-prevu-${process.pid}` });
const lines = [];
const backend = { create: (o) => (lines.push(o.argv), tmux.create(o)), list: () => tmux.list(), capture: (...a) => tmux.capture(...a), kill: (n) => tmux.kill(n), sendText: (...a) => tmux.sendText(...a) };
test.after(async () => {
  await tmux.killServer().catch(() => {});
  box.cleanup();
});
// A made-up site: answers with what its environment holds; leaves a child of its own in its group.
const SERVER = `
const http = require('node:http'); const fs = require('node:fs'); const { spawn } = require('node:child_process');
const port = Number(process.argv[2]);
const kid = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
fs.writeFileSync('pids.json', JSON.stringify({ me: process.pid, kid: kid.pid }));
const made = fs.existsSync('made.txt');
http.createServer((q, r) => r.end(JSON.stringify({ site: process.env.SITE_URL || '', db: process.env.DATABASE_URL || '', preview: process.env.HOPRIG_PREVIEW || '', made }))).listen(port, '127.0.0.1');
`;
const NODE = process.execPath;
let n = 0;
function site(files = {}) {
  const dir = path.join(box.workspace, `unit${n++}`);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'server.js'), SERVER);
  for (const [k, v] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, k)), { recursive: true });
    fs.writeFileSync(path.join(dir, k), v);
  }
  const real = fs.realpathSync(dir);
  allow(real, 'preview', cleanPreview({ run: [NODE, 'server.js', '{port}'] }).block);
  fs.writeFileSync(path.join(real, 'project.json'), JSON.stringify({ preview: { run: [NODE, 'server.js', '{port}'] } }));
  return real;
}
const runner = (o = {}) => makeRunner({ backend, ...ownPorts(), every: 150, readySeconds: 60, ...o });
const until = async (fn, ms = 30000) => {
  for (const end = Date.now() + ms; ;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 100));
  }
};
const getJson = (port) => new Promise((res, rej) => http.get({ host: '127.0.0.1', port }, (r) => { let b = ''; r.on('data', (c) => (b += c)); r.on('end', () => res(JSON.parse(b))); }).on('error', rej));
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
const groupAlive = (pgid) => { try { process.kill(-pgid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };

test('A2: the values of env never stand on the typed line; the program gets them and HOPRIG_PREVIEW', { skip }, async () => {
  const dir = site();
  const site1 = 'https://shop' + '-web.example.com';
  const db = 'postgres://' + 'demo:made-up-pass' + '@127.0.0.1/shop_preview';
  const r = runner();
  const v = await r.start({ dir, env: { SITE_URL: site1, DATABASE_URL: db } });
  const typed = lines.at(-1).join(' ');
  for (const value of [site1, db, 'made-up-pass']) assert.ok(!typed.includes(value), `the line holds ${value}`);
  await until(() => r.get(v.id).state === 'running');
  const got = await getJson(v.port);
  assert.deepEqual([got.site, got.db, got.preview], [site1, db, idOf(dir)]);
  assert.equal(fs.existsSync(envFileOf(v.id)), false, 'the wrapper removed the file');
  await r.stop(v.id);
  r.close();
});

test('A2: the file of the values is mode 600 and holds them quoted', { skip }, async () => {
  const { writeEnvFile } = await import('../../src/preview/runner.mjs');
  const f = writeEnvFile('a1b2c3d4e5f6', { SITE_URL: "https://x.example.com/it's" });
  assert.equal(fs.statSync(f).mode & 0o777, 0o600);
  assert.match(fs.readFileSync(f, 'utf8'), /^export SITE_URL='https:\/\/x\.example\.com\/it'\\''s'$/m);
  fs.rmSync(f);
  assert.throws(() => writeEnvFile('a1b2c3d4e5f6', { 'BAD NAME': 'x' }), /name/);
});

test('A2: the record keeps the group and the wrapper\'s identity; Stop ends the whole group, the port free', { skip }, async () => {
  const dir = site();
  const r = runner();
  const v = await r.start({ dir });
  await until(() => r.get(v.id).state === 'running');
  const rec = await until(() => store.records().find((x) => x.id === v.id && x.pgid));
  assert.ok(Number.isInteger(rec.pgid) && rec.pgid > 1);
  assert.match(String(rec.proc), /^[LT]:/);
  const pids = JSON.parse(fs.readFileSync(path.join(dir, 'pids.json'), 'utf8'));
  assert.ok(alive(pids.kid));
  const s = await r.stop(v.id);
  assert.equal(s.freed, true);
  await until(() => !alive(pids.kid) && !alive(pids.me), 5000);
  assert.equal(groupAlive(rec.pgid), false);
  r.close();
});

test('A2: set-up steps run first in the same terminal, phase setup; a failed one is failed with its last lines', { skip }, async () => {
  const dir = site();
  const r = runner();
  const slow = [NODE, '-e', "setTimeout(() => require('fs').writeFileSync('made.txt', '1'), 1500)"];
  const v = await r.start({ dir, setup: [slow] });
  assert.equal(v.phase, 'setup');
  await until(() => r.get(v.id).state === 'running');
  assert.equal((await getJson(r.get(v.id).port)).made, true, 'the step ran before the program');
  assert.equal(r.get(v.id).phase, null);
  await r.stop(v.id);
  const bad = site();
  const w = await r.start({ dir: bad, setup: [[NODE, '-e', "console.log('made-up trouble'); process.exit(3)"]] });
  const f = await until(() => (r.get(w.id).state === 'failed' ? r.get(w.id) : null));
  assert.match(f.why, /set-up/i);
  assert.ok(f.tail.some((l) => l.includes('made-up trouble')), f.tail.join('\n'));
  assert.equal(fs.existsSync(path.join(bad, 'pids.json')), false, 'the program never ran');
  await r.stop(w.id);
  r.close();
});

test('A2: the branch and commit are read from .git (nothing run); a changed branch is said as moved', { skip }, async () => {
  const commit = '3f2a1bc9d8e7f60123456789abcdef0123456789';
  const dir = site({ '.git/HEAD': 'ref: refs/heads/main\n', '.git/refs/heads/main': `${commit}\n`, '.git/refs/heads/feature-orders': `${commit}\n` });
  const r = runner();
  const v = await r.start({ dir });
  assert.equal(v.branch, 'main');
  assert.equal(v.commit, commit.slice(0, 7));
  assert.equal(v.moved, null);
  fs.writeFileSync(path.join(dir, '.git', 'HEAD'), 'ref: refs/heads/feature-orders\n');
  assert.deepEqual(r.get(v.id).moved, { was: 'main', now: 'feature-orders' });
  assert.equal(store.records().find((x) => x.id === v.id).branch, 'main');
  await r.stop(v.id);
  r.close();
});

test('P2: a dev script that prints another service address first keeps the port of its own listener', { skip }, async () => {
  const other = http.createServer((q, s) => s.end('another service')).listen(0, '127.0.0.1');
  await new Promise((r) => other.once('listening', r));
  const otherPort = other.address().port;
  const dir = path.join(box.workspace, `twoaddr${n++}`);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'two.js'), `
const port = Number(process.env.PORT);
console.log('API ready at http://localhost:${otherPort}/');
setTimeout(() => require('node:http').createServer((q, r) => r.end('the app')).listen(port, '127.0.0.1', () => console.log('Local: http://localhost:' + port + '/')), 2500);
`);
  const real = fs.realpathSync(dir);
  const find = (d, p) => ({ kind: 'script', dir: d, argv: [NODE, 'two.js'], env: { PORT: String(p), BROWSER: 'none' }, readPort: true, text: 'node two.js' });
  const r = runner({ find });
  const v = await r.start({ dir: real });
  const own = v.port;
  await until(() => r.get(v.id).state === 'running');
  await new Promise((s) => setTimeout(s, 1500)); // several looks at its output
  assert.equal(r.get(v.id).port, own, 'never the port of an address it only printed');
  assert.notEqual(r.get(v.id).port, otherPort);
  await r.stop(v.id);
  r.close();
  other.close();
});
