// The gateway's staged update (DESIGN-doctor-update section 7): the update mark of another process holds every start,
// a new version goes into a folder of its own beside the one that runs (whose files are never changed), the switch is
// the pointer, a new version that fails its proof is undone (pointer and database back, the old version ready), and an
// update that would not fit on the disk changes nothing. npm, the registry and the gateway are stand-ins: the npm
// writes a made-up package into the prefix it is given, the gateway is a small program that answers its health and
// ready routes and writes into a real SQLite database.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { sandbox } from '../server/helpers.mjs';
import { ownPort } from '../preview/ownports.mjs';

const skip = process.platform === 'win32' && 'POSIX layout of the stand-in';
const box = sandbox('gatewayupdate');
const { saveConfig } = await import('../../src/config.mjs');
const { localGateway } = await import('../../src/addons/localgateway.mjs');
const { SHIPPED, GATEWAY_PIN } = await import('../../src/addons/gateways.mjs');
const { toolsDir, stateDir } = await import('../../src/paths.mjs');
const O = await import('../../src/addons/owncopy.mjs');
const currentFolder = (id) => O.currentFolder(id);
const readPointer = (id) => (O.readPointer ? O.readPointer(id) : null);

const port = await ownPort();
saveConfig({ addons: { trouteai: { port } } });
const DATA = path.join(box.root, 'gw-data');
process.env.DATA_DIR = DATA;
const seen = path.join(box.root, 'seen.jsonl');
const DB = path.join(DATA, 'storage.sqlite');

// The made-up gateway: records how it was started; a version named in BROKEN answers its ready route 503 and writes a
// row into the database as a new version's migration would.
const BROKEN = '1.1.99';
const entry = (version) => `import fs from 'node:fs';
import http from 'node:http';
import { DatabaseSync } from 'node:sqlite';
const port = Number(process.argv[process.argv.indexOf('--port') + 1]);
const data = process.argv[process.argv.indexOf('--data-dir') + 1];
fs.appendFileSync(${JSON.stringify(seen)}, JSON.stringify({ version: ${JSON.stringify(version)}, argv: process.argv.slice(1), pid: process.pid }) + '\\n');
const broken = ${JSON.stringify(version === BROKEN)};
if (broken && fs.existsSync(data + '/storage.sqlite')) { const db = new DatabaseSync(data + '/storage.sqlite'); db.exec("INSERT INTO t VALUES ('migrated')"); db.close(); }
http.createServer((q, s) => {
  if (q.url.startsWith('/api/health/ready')) { s.writeHead(broken ? 503 : 200, { 'content-type': 'application/json' }); return s.end(JSON.stringify(broken ? { ready: false, reason: 'database' } : { ready: true, reason: 'ok' })); }
  s.end(q.url === '/healthz' ? 'ok' : 'gw');
}).listen(port, '127.0.0.1');
process.on('SIGTERM', () => process.exit(0));
`;
function fakeNpm() {
  const calls = [];
  const run = async (argv, { onLine = () => {} } = {}) => {
    calls.push(argv);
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
  };
  const check = async (argv) => {
    const dir = path.dirname(path.dirname(argv[1]));
    return { ok: true, stdout: `TRouteAI ${JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')).version}\n`, stderr: '' };
  };
  return { calls, run, check };
}
const starts = () => (fs.existsSync(seen) ? fs.readFileSync(seen, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);
const make = () => {
  for (const d of ['trouteai', 'trouteai-v', 'trouteai.json']) fs.rmSync(path.join(toolsDir(), d), { recursive: true, force: true });
  fs.rmSync(path.join(stateDir(), 'addons', 'trouteai.update.json'), { force: true });
  const npm = fakeNpm();
  return { g: localGateway(SHIPPED[0], { shipped: true, reason: () => null, tools: { run: npm.run, check: npm.check }, sameUser: async () => 'own' }), npm };
};
// The copy installed in the layout before version folders, made to be an older one.
const older = async (g, version = '1.1.11') => {
  await g.install({ onLine: () => {} });
  const pj = path.join(toolsDir(), 'trouteai', 'node_modules', 'trouteai', 'package.json');
  fs.writeFileSync(pj, JSON.stringify({ ...JSON.parse(fs.readFileSync(pj, 'utf8')), version }));
};
const rows = () => {
  const db = new DatabaseSync(DB, { readOnly: true });
  try {
    return db.prepare('SELECT v FROM t').all().map((r) => r.v);
  } finally {
    db.close();
  }
};
const freshDb = () => {
  fs.rmSync(DATA, { recursive: true, force: true });
  fs.mkdirSync(DATA, { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(DB);
  db.exec("PRAGMA journal_mode=WAL; CREATE TABLE t (v TEXT); INSERT INTO t VALUES ('old')");
  db.close();
};
const ready = async () => {
  try {
    return (await fetch(`http://127.0.0.1:${port}/api/health/ready`, { signal: AbortSignal.timeout(2000) })).status;
  } catch {
    return 0;
  }
};
const others = [];
test.after(async () => {
  for (const s of starts()) if (s.pid > 1) try { process.kill(s.pid, 'SIGKILL'); } catch { /* gone */ }
  for (const c of others) try { c.kill('SIGKILL'); } catch { /* gone */ }
  box.cleanup();
});

test('a start waits while another process holds the update mark, spawns nothing meanwhile, and goes on when the mark ends', { skip }, async () => {
  const { g } = make();
  await g.install({ onLine: () => {} });
  // The second process: one that runs while the test does, named as the holder of the mark.
  const holder = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { stdio: 'ignore' });
  others.push(holder);
  const mark = path.join(stateDir(), 'addons', 'trouteai.update.json');
  fs.mkdirSync(path.dirname(mark), { recursive: true });
  fs.writeFileSync(mark, JSON.stringify({ pid: holder.pid, at: Date.now(), port }));
  const before = starts().length;
  let done = null;
  const p = g.start().then((r) => (done = r));
  await new Promise((r) => setTimeout(r, 1500));
  assert.equal(done, null, 'the start is still waiting');
  assert.equal(starts().length, before, 'nothing was spawned while the mark is on');
  fs.rmSync(mark);
  const r = await p;
  assert.equal(r.ok, true, r.error);
  assert.equal(starts().length, before + 1, 'started once the update ended');
  holder.kill('SIGKILL');
  await g.stop();
});

test('a mark of this same process holds another start too, and a start that waits never holds the update\'s own stop behind it', { skip }, async () => {
  const { g } = make();
  await g.install({ onLine: () => {} });
  assert.equal((await g.start()).ok, true);
  const mark = path.join(stateDir(), 'addons', 'trouteai.update.json');
  fs.writeFileSync(mark, JSON.stringify({ pid: process.pid, at: Date.now(), port })); // as the dashboard's updater writes it
  let started = null;
  const waiting = g.start().then((r) => (started = r)); // the Operator, in the same process
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(started, null, 'held while the mark is on');
  const t0 = Date.now();
  assert.deepEqual(await g.stop({ byUpdate: true }), { ok: true }, 'the update\'s own stop goes on');
  assert.ok(Date.now() - t0 < 15_000, `the stop was not held behind the waiting start (${Date.now() - t0} ms)`);
  assert.equal((await g.answering()).up, false);
  assert.equal(started, null, 'and the start still waits: it did not start a copy in the update\'s stop');
  fs.rmSync(mark);
  assert.equal((await waiting).ok, true);
  await g.stop();
});

test('the switch: the new version goes into a folder of its own, the running files are never changed, the pointer names the new folder', { skip }, async () => {
  const { g } = make();
  freshDb();
  await older(g);
  const legacy = path.join(toolsDir(), 'trouteai');
  const files = (d) => fs.readdirSync(d, { recursive: true }).sort().map((f) => {
    const p = path.join(d, f);
    const st = fs.lstatSync(p);
    return `${f}:${st.isFile() ? fs.readFileSync(p, 'utf8').length : st.isSymbolicLink() ? 'link' : 'dir'}:${st.mtimeMs}`;
  });
  assert.equal((await g.start()).ok, true);
  const old = starts().at(-1);
  const legacyBefore = files(legacy);
  const lines = [];
  const r = await g.update({ onLine: (l) => lines.push(l) });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.deepEqual([r.from, r.version], ['1.1.11', GATEWAY_PIN]);
  assert.ok(Number.isFinite(r.stopMs) && r.stopMs < 20_000, `the stop took ${r.stopMs} ms`);
  assert.deepEqual(files(legacy), legacyBefore, 'the folder the old version ran from was not changed');
  assert.deepEqual(readPointer('trouteai'), { current: GATEWAY_PIN, previous: null, retired: {} });
  assert.equal(currentFolder('trouteai'), path.join(toolsDir(), 'trouteai-v', GATEWAY_PIN));
  const now = starts().at(-1);
  assert.notEqual(now.pid, old.pid);
  assert.ok(now.argv[0].startsWith(path.join(toolsDir(), 'trouteai-v', GATEWAY_PIN) + path.sep), now.argv[0]);
  assert.equal((await g.status()).version, GATEWAY_PIN);
  assert.equal(await ready(), 200);
  assert.ok(fs.existsSync(path.join(stateDir(), 'addons', 'trouteai-snapshot', 'storage.sqlite')), 'a snapshot of the database was kept for the way back');
  assert.equal(fs.existsSync(path.join(stateDir(), 'addons', 'trouteai.update.json')), false, 'the mark is off');
  // The snapshot holds keys: it goes some days after the proof, never before.
  const { SNAPSHOT_KEEP_MS, dropProvenSnapshot } = await import('../../src/addons/gatewaystage.mjs');
  const snap = path.join(stateDir(), 'addons', 'trouteai-snapshot', 'storage.sqlite');
  assert.equal(dropProvenSnapshot('trouteai', { now: Date.now() + SNAPSHOT_KEEP_MS - 60_000 }), false);
  assert.ok(fs.existsSync(snap));
  assert.equal(dropProvenSnapshot('trouteai', { now: Date.now() + SNAPSHOT_KEEP_MS + 60_000 }), true);
  assert.equal(fs.existsSync(path.dirname(snap)), false);
  await g.stop();
});

test('the way back: a new version that fails its proof is undone, pointer and database restored, the old version ready again', { skip }, async () => {
  const { g } = make();
  freshDb();
  await older(g);
  assert.equal((await g.update({ onLine: () => {} })).ok, true, 'first at the pin, in a version folder');
  assert.equal((await g.start()).ok, true);
  assert.equal(await ready(), 200);
  const pointer = readPointer('trouteai');
  const lines = [];
  const r = await g.update({ target: BROKEN, onLine: (l) => lines.push(l), proofMs: 3000 });
  assert.equal(r.ok, false);
  assert.equal(r.rolledBack, true, JSON.stringify(r));
  assert.ok(r.error.includes(`${BROKEN} did not pass its check: it was ready before and is not now (its ready route says database). ${GATEWAY_PIN} and its database are back and ready.`), r.error);
  assert.ok(starts().some((s) => s.version === BROKEN), 'the new version did run');
  assert.deepEqual(readPointer('trouteai'), pointer, 'the pointer is back');
  assert.equal(fs.existsSync(path.join(toolsDir(), 'trouteai-v', BROKEN)), false, 'the failed folder is gone');
  assert.deepEqual(rows(), ['old'], 'the database is as it was before the update');
  const { dropProvenSnapshot } = await import('../../src/addons/gatewaystage.mjs');
  assert.equal(dropProvenSnapshot('trouteai', { now: Date.now() + 365 * 24 * 3600_000 }), false, 'a failed update\'s snapshot is not proven: it stays');
  assert.ok(fs.existsSync(path.join(stateDir(), 'addons', 'trouteai-snapshot', 'storage.sqlite')));
  assert.equal(starts().at(-1).version, GATEWAY_PIN);
  assert.equal(await ready(), 200, 'the old version answers ready');
  await g.stop();
});

test('the disk check: an update that does not fit changes nothing, and says how much is free and needed', { skip }, async () => {
  const { g, npm } = make();
  await older(g);
  npm.calls.length = 0;
  const r = await g.update({ onLine: () => {}, room: () => 'the disk has 100 MB free and the update needs 1324 MB (the new copy, the database\'s snapshot and 1 GB to spare)' });
  assert.equal(r.ok, false);
  assert.match(r.error, /^TRouteAI was not updated: the disk has 100 MB free and the update needs 1324 MB .* Nothing was changed\.$/);
  assert.equal(npm.calls.length, 0, 'nothing was downloaded');
  assert.equal(readPointer('trouteai'), null);
  // The rule itself: the copy and 1 GiB, Hoprig's snapshot of the database, and the copy of it the new version makes in
  // its data folder before it changes it (TRouteAI 1.2.0: 317 MB for a database of 347 MB, gw120 row T2), each on its
  // own disk; on one disk together.
  const { roomFor } = await import('../../src/addons/gatewaystage.mjs');
  const GiB = 1024 ** 3;
  const MiB64 = 64 * 1024 ** 2;
  const one = (free) => () => ({ free, dev: 1 });
  const at = { tools: '/x/tools', state: '/y/state', data: '/z/data' };
  assert.equal(roomFor({ copyBytes: 300e6, dbBytes: 500e6, ...at, free: one(300e6 + 2 * 500e6 + GiB) }), null);
  assert.equal(roomFor({ copyBytes: 300e6, dbBytes: 500e6, ...at, free: one(300e6 + 2 * 500e6 + GiB - 1) }),
    'the disk has 2264 MB free and the update needs 2264 MB (the new copy, Hoprig\'s snapshot of the database, the copy of the database the new version makes before it changes it and 1 GB to spare)');
  // The data folder on a disk of its own: the new version's copy counts there.
  const disks = (room) => (d) => ({ free: room[d[1]], dev: d[1] });
  assert.equal(roomFor({ copyBytes: 300e6, dbBytes: 500e6, ...at, free: disks({ x: 300e6 + 500e6 + GiB, z: 500e6 + MiB64 }) }), null);
  assert.equal(roomFor({ copyBytes: 300e6, dbBytes: 500e6, ...at, free: disks({ x: 300e6 + 500e6 + GiB, z: 500e6 + MiB64 - 1 }) }),
    'the disk of the gateway\'s data folder has 541 MB free and the copy of the database the new version makes before it changes it needs 477 MB');
  // The state folder on another disk: the snapshot counts there; with the data folder on it too, both.
  assert.match(roomFor({ copyBytes: 300e6, dbBytes: 500e6, ...at, data: '/x/data', free: disks({ x: 300e6 + 500e6 + GiB, y: 100 }) }), /^the disk of Hoprig's state folder has 1 MB free and Hoprig's snapshot of the database needs 477 MB$/);
  assert.equal(roomFor({ copyBytes: 300e6, dbBytes: 500e6, ...at, data: '/y/data', free: disks({ x: 300e6 + GiB, y: 2 * 500e6 + MiB64 - 1 }) }),
    'the disk of Hoprig\'s state folder and the gateway\'s data folder has 1018 MB free and Hoprig\'s snapshot of the database and the copy of the database the new version makes before it changes it need 954 MB');
  // A data folder whose disk cannot be read counts with the tools' disk.
  assert.match(roomFor({ copyBytes: 300e6, dbBytes: 500e6, ...at, free: (d) => (d === '/z/data' ? null : { free: 300e6 + 500e6 + GiB, dev: 1 }) }), /^the disk has .* the update needs/);
});

test('two updates at once: the second is busy before it installs or copies anything, and the first one\'s way back puts the old rows back', { skip }, async () => {
  const { g, npm } = make();
  freshDb();
  await older(g);
  assert.equal((await g.update({ onLine: () => {} })).ok, true, 'first at the pin, in a version folder');
  assert.equal((await g.start()).ok, true);
  assert.equal(await ready(), 200);
  npm.calls.length = 0;
  let snapsA = 0;
  let snapsB = 0;
  const { snapshotDb } = await import('../../src/addons/gatewaystage.mjs');
  const seenBefore = starts().length;
  const brokenRuns = () => starts().slice(seenBefore).some((s) => s.version === BROKEN);
  const a = g.update({ target: BROKEN, onLine: () => {}, proofMs: 4000, snapshot: (db, out) => (snapsA++, snapshotDb(db, out)) });
  // B starts once A's broken version runs (its migration wrote its row): A waits for its ready route then.
  for (let i = 0; i < 200 && !brokenRuns(); i++) await new Promise((r) => setTimeout(r, 25));
  assert.ok(brokenRuns(), 'A switched to the broken version');
  const installsBefore = npm.calls.length;
  const b = await g.update({ target: '1.1.98', onLine: () => {}, snapshot: (db, out) => (snapsB++, snapshotDb(db, out)) });
  assert.deepEqual([b.ok, b.busy], [false, true], JSON.stringify(b));
  assert.match(b.error, /another update of TRouteAI is running right now/);
  assert.deepEqual([npm.calls.length - installsBefore, snapsB], [0, 0], 'B installed nothing and copied no database');
  const ra = await a;
  assert.deepEqual([ra.ok, ra.rolledBack, snapsA], [false, true, 1], JSON.stringify(ra));
  assert.deepEqual(rows(), ['old'], 'A\'s way back put its own snapshot back');
  assert.equal(await ready(), 200);
  await g.stop();
});

test('the second look after the install: a session that started working during it leaves everything as it was', { skip }, async () => {
  const { g } = make();
  freshDb();
  await older(g);
  assert.equal((await g.update({ onLine: () => {} })).ok, true);
  assert.equal((await g.start()).ok, true);
  const pointer = readPointer('trouteai');
  const pid = starts().at(-1).pid;
  let snaps = 0;
  const r = await g.update({ target: '1.1.98', onLine: () => {}, snapshot: async () => (snaps++, { ok: true }), quiet: async () => '1 session that uses it is working (trouteai)' });
  assert.equal(snaps, 0, 'no snapshot: one taken before a long wait would miss the writes made in it');
  assert.deepEqual([r.ok, r.waited], [false, '1 session that uses it is working (trouteai)'], JSON.stringify(r));
  assert.match(r.error, /^TRouteAI was not updated: 1 session that uses it is working \(trouteai\)\. Nothing was changed\.$/);
  assert.deepEqual(readPointer('trouteai'), pointer, 'the pointer is as it was');
  assert.equal(fs.existsSync(path.join(toolsDir(), 'trouteai-v', '1.1.98')), false, 'the new folder is gone');
  assert.equal(starts().at(-1).pid, pid, 'nothing was stopped or started');
  assert.equal(fs.existsSync(path.join(stateDir(), 'addons', 'trouteai.update.json')), false, 'no mark was set');
  assert.equal(await ready(), 200);
  await g.stop();
});
