// A2 of the preview lane: what an earlier run of THIS folder left is ended before a start (its recorded group, only
// when it is still that group: the wrapper's identity, or a member that carries HOPRIG_PREVIEW of this folder), then
// the recipe's lock files go (inside the folder only). A program of his that listens in the folder and was not started
// by Hoprig is never ended silently: the start says it as a need, and ends it by its pid on his yes.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { sandbox } from '../server/helpers.mjs';
import { TmuxBackend } from '../../src/server/backends/tmux.mjs';
import { tmuxUsable } from '../../src/server/backends/index.mjs';
import { allow } from '../../src/ship/allow.mjs';
import { cleanPreview } from '../../src/preview/manifest.mjs';
import { makeRunner, idOf } from '../../src/preview/runner.mjs';
import { store } from '../../src/preview/store.mjs';
import { freePort as portIn } from '../../src/preview/port.mjs';
import { ownPorts, ownRange } from './ownports.mjs';

const skip = (!tmuxUsable() || process.platform !== 'linux') && 'needs tmux 3.2 or newer and Linux';
const box = sandbox('preview-leftover');
const backend = new TmuxBackend({ socket: `hoprig-prevl-${process.pid}` });
const kids = [];
test.after(async () => {
  for (const k of kids) try { process.kill(-k.pid, 'SIGKILL'); } catch { /* gone */ }
  await backend.killServer().catch(() => {});
  box.cleanup();
});
const SERVER = `
const fs = require('node:fs');
const port = Number(process.argv[2]);
fs.writeFileSync('pid-' + port, String(process.pid));
require('node:http').createServer((q, r) => r.end('ok')).listen(port, '127.0.0.1');
`;
const NODE = process.execPath;
let n = 0;
function site(files = {}) {
  const dir = path.join(box.workspace, `left${n++}`);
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
const runner = () => makeRunner({ backend, ...ownPorts(), every: 150, readySeconds: 60 });
const until = async (fn, ms = 30000) => {
  for (const end = Date.now() + ms; ;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 100));
  }
};
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
const withPreview = (id) => fs.readdirSync('/proc').filter((p) => /^\d+$/.test(p)).filter((p) => {
  try { return fs.readFileSync(`/proc/${p}/environ`, 'utf8').split('\0').includes(`HOPRIG_PREVIEW=${id}`); } catch { return false; }
}).map(Number);
// A port of the file's own block (ownports.mjs), never one the system hands out: a port asked of the system and let go
// is bound by the program only after it starts, and under a loaded suite another program can take it in between.
const freePort = () => portIn([], ownRange());

test('A2: a start after kill -9 of the wrapper ends the earlier group first: one unit', { skip }, async () => {
  const dir = site();
  const a = runner();
  const v = await a.start({ dir });
  await until(() => a.get(v.id).state === 'running');
  const rec = await until(() => store.records().find((x) => x.id === v.id && x.pgid));
  a.close(); // the dashboard is gone
  const old = Number(fs.readFileSync(path.join(dir, `pid-${v.port}`), 'utf8'));
  process.kill(rec.pgid, 'SIGKILL'); // the wrapper alone: the program it started lives on in its group
  await new Promise((r) => setTimeout(r, 300));
  assert.ok(alive(old), 'the earlier program still runs');
  const b = runner();
  const w = await b.start({ dir });
  await until(() => b.get(w.id).state === 'running');
  assert.equal(alive(old), false, 'the earlier program was ended first');
  const groups = new Set(withPreview(idOf(dir)).map((p) => Number(fs.readFileSync(`/proc/${p}/stat`, 'utf8').split(') ')[1].split(' ')[2])));
  assert.equal(groups.size, 1, 'one unit');
  await b.stop(w.id);
  b.close();
});

test('A2: a recorded group that is no longer this folder\'s is never ended', { skip }, async () => {
  const dir = site();
  const k = spawn(NODE, ['-e', 'setInterval(() => {}, 1000)'], { detached: true, stdio: 'ignore', cwd: box.root });
  kids.push(k);
  const id = idOf(dir);
  store.put({ id, dir, shell: 'preview-gone', mark: path.join(box.root, 'gone.mark'), port: 1, kind: 'custom', text: 'x', source: 'project', state: 'running', why: null, startedAt: 1, chat: null, pgid: k.pid, proc: 'L:made-up-boot:1' });
  const r = runner();
  const v = await r.start({ dir });
  await until(() => r.get(v.id).state === 'running');
  assert.ok(alive(k.pid), 'a stranger\'s group stays');
  await r.stop(v.id);
  r.close();
});

test('A2: the recipe\'s lock files inside the folder go before a start; a path out of it is left', { skip }, async () => {
  const dir = site({ '.next/dev/lock': '', 'keep.txt': 'x' });
  fs.writeFileSync(path.join(path.dirname(dir), 'outside.lock'), '');
  const r = runner();
  const v = await r.start({ dir, locks: ['.next/dev/lock', '../outside.lock'] });
  assert.equal(fs.existsSync(path.join(dir, '.next', 'dev', 'lock')), false);
  assert.equal(fs.existsSync(path.join(path.dirname(dir), 'outside.lock')), true);
  assert.equal(fs.existsSync(path.join(dir, 'keep.txt')), true);
  await r.stop(v.id);
  r.close();
});

test('A2: a program of his that listens in the folder is a need, never ended silently; on his yes it ends by pid', { skip }, async () => {
  const dir = site();
  const port = await freePort();
  const k = spawn(NODE, ['server.js', String(port)], { cwd: dir, detached: true, stdio: 'ignore' });
  kids.push(k);
  await until(() => fs.existsSync(path.join(dir, `pid-${port}`)));
  await new Promise((r) => setTimeout(r, 300));
  const r = runner();
  const asked = await r.start({ dir });
  assert.deepEqual(asked.needs, [{ kind: 'stray', name: 'node', pid: k.pid, port }]);
  assert.equal(r.byDir(dir), null, 'nothing started');
  assert.ok(alive(k.pid));
  const v = await r.start({ dir, ok: ['stray'] });
  await until(() => !alive(k.pid), 5000);
  await until(() => r.get(v.id).state === 'running');
  await r.stop(v.id);
  r.close();
});
