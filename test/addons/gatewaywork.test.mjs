// The update's wait for a new gateway version at work on its database (src/addons/gatewaywork.mjs, the start of
// gatewaystage.mjs step 4 through localgateway.mjs): past the 30 seconds of a start while its process lives and shows
// life (CPU time, a new line in its log, its database files), given up at once when it ended, after the still limit
// when it stands still, and at the upper end sized by the database; the way back and every other start keep their
// short wait. npm and the gateway are stand-ins (as in gatewayupdate.test.mjs); the waits are made shorter here.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { sandbox } from '../server/helpers.mjs';
import { ownPort } from '../preview/ownports.mjs';

const skip = process.platform === 'win32' && 'POSIX layout of the stand-in';
const box = sandbox('gatewaywork');
const { saveConfig } = await import('../../src/config.mjs');
const { localGateway } = await import('../../src/addons/localgateway.mjs');
const { SHIPPED, GATEWAY_PIN } = await import('../../src/addons/gateways.mjs');
const { toolsDir, stateDir } = await import('../../src/paths.mjs');
const { readPointer } = await import('../../src/addons/owncopy.mjs');
const W = await import('../../src/addons/gatewaywork.mjs');
const { stagedUpdate } = await import('../../src/addons/gatewaystage.mjs');

const port = await ownPort();
saveConfig({ addons: { trouteai: { port } } });
const DATA = path.join(box.root, 'gw-data');
process.env.DATA_DIR = DATA;
const DB = path.join(DATA, 'storage.sqlite');
const seen = path.join(box.root, 'seen.jsonl');

// The stand-in versions. Each one records how it was started, then:
const SLOW = '1.1.97'; // works for 3 s (CPU, a line and a growing copy of its database every half second), then listens
const BUSY = '1.1.94'; // only CPU for 3 s (no line, no file), then listens: Linux only, where CPU time is read
const DIES = '1.1.96'; // works for 2.5 s, then ends with exit code 3
const STILL = '1.1.95'; // prints its banner, then does nothing and never listens
const LONG = '1.1.93'; // works on and on (CPU and lines) and never listens
const entry = (version) => `import fs from 'node:fs';
import http from 'node:http';
const port = Number(process.argv[process.argv.indexOf('--port') + 1]);
const data = process.argv[process.argv.indexOf('--data-dir') + 1];
const v = ${JSON.stringify(version)};
fs.appendFileSync(${JSON.stringify(seen)}, JSON.stringify({ version: v, pid: process.pid, at: Date.now() }) + '\\n');
process.on('SIGTERM', () => process.exit(0));
console.log('TRouteAI ' + v);
const listen = () => http.createServer((q, s) => {
  if (q.url.startsWith('/api/health/ready')) { s.writeHead(200, { 'content-type': 'application/json' }); return s.end(JSON.stringify({ ready: true, reason: 'ok' })); }
  s.end(q.url === '/healthz' ? 'ok' : 'gw');
}).listen(port, '127.0.0.1');
// CPU in slices of 50 ms, so that a stop's SIGTERM is taken between them.
const burn = (ms, then) => { const end = Date.now() + ms; const step = () => { const t = Date.now(); while (Date.now() - t < 50); if (Date.now() < end) setImmediate(step); else then(); }; step(); };
// Its work shows as a copy of the database growing in db_backups and a line in its log, every half second.
const talk = () => { fs.mkdirSync(data + '/db_backups', { recursive: true }); return setInterval(() => { console.log('[Migration] working'); fs.appendFileSync(data + '/db_backups/db_pre-migration.sqlite', 'x'.repeat(4096)); }, 500); };
if (v === ${JSON.stringify(SLOW)}) { const t = talk(); burn(3000, () => { clearInterval(t); listen(); }); }
else if (v === ${JSON.stringify(BUSY)}) burn(3000, listen);
else if (v === ${JSON.stringify(DIES)}) { talk(); burn(2500, () => process.exit(3)); }
else if (v === ${JSON.stringify(STILL)}) setTimeout(() => {}, 120000);
else if (v === ${JSON.stringify(LONG)}) { talk(); burn(120000, () => {}); }
else listen();
`;
function fakeNpm() {
  const run = async (argv, { onLine = () => {} } = {}) => {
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
  const check = async (argv) => ({ ok: true, stdout: `TRouteAI ${JSON.parse(fs.readFileSync(path.join(path.dirname(path.dirname(argv[1])), 'package.json'), 'utf8')).version}\n`, stderr: '' });
  return { run, check };
}
const starts = () => (fs.existsSync(seen) ? fs.readFileSync(seen, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);
const rows = () => {
  const db = new DatabaseSync(DB, { readOnly: true });
  try {
    return db.prepare('SELECT v FROM t').all().map((r) => r.v);
  } finally {
    db.close();
  }
};
/** A gateway at the pin in a version folder, running on a database with one row: the start of every update test. */
async function atPin() {
  for (const d of ['trouteai', 'trouteai-v', 'trouteai.json']) fs.rmSync(path.join(toolsDir(), d), { recursive: true, force: true });
  fs.rmSync(path.join(stateDir(), 'addons', 'trouteai.update.json'), { force: true });
  fs.rmSync(DATA, { recursive: true, force: true });
  fs.mkdirSync(DATA, { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(DB);
  db.exec("PRAGMA journal_mode=WAL; CREATE TABLE t (v TEXT); INSERT INTO t VALUES ('old')");
  db.close();
  const npm = fakeNpm();
  const g = localGateway(SHIPPED[0], { shipped: true, reason: () => null, tools: { run: npm.run, check: npm.check }, sameUser: async () => 'own' });
  await g.install({ onLine: () => {} });
  const pj = path.join(toolsDir(), 'trouteai', 'node_modules', 'trouteai', 'package.json');
  fs.writeFileSync(pj, JSON.stringify({ ...JSON.parse(fs.readFileSync(pj, 'utf8')), version: '1.1.11' }));
  assert.equal((await g.update({ onLine: () => {} })).ok, true, 'first at the pin, in a version folder');
  assert.equal((await g.start()).ok, true);
  return g;
}
/** An update to `target` with its lines, each with the ms since the update began. */
async function updateTo(g, target, waits) {
  const lines = [];
  const t0 = Date.now();
  const r = await g.update({ target, onLine: (l) => lines.push({ l, ms: Date.now() - t0 }), proofMs: 3000, waits });
  const at = (re) => lines.find((x) => re.test(x.l))?.ms ?? null;
  return { r, lines, at, text: lines.map((x) => x.l).join('\n') };
}
const others = [];
test.after(async () => {
  for (const s of starts()) if (s.pid > 1) try { process.kill(s.pid, 'SIGKILL'); } catch { /* gone */ }
  for (const c of others) try { c.kill('SIGKILL'); } catch { /* gone */ }
  box.cleanup();
});

test('a new version at work past the short wait: waited for while it works, the lines say what for, and it runs', { skip }, async () => {
  const g = await atPin();
  const u = await updateTo(g, SLOW, { startMs: 1000, stillMs: 1500 });
  assert.equal(u.r.ok, true, JSON.stringify(u.r) + '\n' + u.text);
  assert.equal(readPointer('trouteai').current, SLOW);
  const said = u.lines.filter((x) => /is bringing its database to/.test(x.l));
  assert.equal(said.length, 1, u.text);
  assert.equal(said[0].l, `TRouteAI is bringing its database to ${SLOW} (1 MB): this can take a few minutes. Hoprig waits while it works (2 minutes at most)…`);
  assert.ok(u.r.stopMs >= 3000, `it was waited for until it listened (${u.r.stopMs} ms)`);
  assert.ok(u.text.includes(`TRouteAI ${SLOW} runs from its new folder`), u.text);
  await g.stop();
});

test('CPU time alone is a sign of work: a new version that only computes is waited for', { skip: skip || (process.platform !== 'linux' && 'CPU time is read on Linux') }, async () => {
  const g = await atPin();
  const u = await updateTo(g, BUSY, { startMs: 1000, stillMs: 1500 });
  assert.equal(u.r.ok, true, JSON.stringify(u.r) + '\n' + u.text);
  assert.ok(u.r.stopMs >= 3000, `${u.r.stopMs} ms`);
  await g.stop();
});

test('a new version whose process ends: back at once, not after the still limit; the old version and its database are back', { skip }, async () => {
  const g = await atPin();
  const u = await updateTo(g, DIES, { startMs: 1000, stillMs: 8000 });
  assert.deepEqual([u.r.ok, u.r.rolledBack], [false, true], JSON.stringify(u.r));
  assert.match(u.r.error, /did not pass its check: .*did not answer on port \d+: its process ended after [23] seconds \(exit code 3\)\./);
  const waited = u.at(/did not pass its check/) - u.at(/^Starting TRouteAI/);
  assert.ok(waited < 5000, `given up ${waited} ms after the start, not after the still limit of 8 s`);
  assert.equal(readPointer('trouteai').current, GATEWAY_PIN);
  assert.deepEqual(rows(), ['old']);
  assert.equal(starts().at(-1).version, GATEWAY_PIN, 'the old version was started again');
  await g.stop();
});

test('a new version that stands still: back after the still limit, and the lines say so', { skip }, async () => {
  const g = await atPin();
  const u = await updateTo(g, STILL, { startMs: 1000, stillMs: 2500 });
  assert.deepEqual([u.r.ok, u.r.rolledBack], [false, true], JSON.stringify(u.r));
  assert.match(u.r.error, /did not answer on port \d+ within \d+ seconds, and it showed no sign of work for 3 seconds \(no CPU time, no new line in its log, no change of its database\)\./);
  const waited = u.at(/did not pass its check/) - u.at(/^Starting TRouteAI/);
  assert.ok(waited >= 2500 && waited < 6000, `given up after ${waited} ms (still limit 2.5 s)`);
  assert.equal(readPointer('trouteai').current, GATEWAY_PIN);
  assert.deepEqual(rows(), ['old']);
  await g.stop();
});

test('a new version still at work at the upper end: back then, with the limit in its words', { skip }, async () => {
  const g = await atPin();
  const u = await updateTo(g, LONG, { startMs: 1000, stillMs: 2000, limitMs: 4000 });
  assert.deepEqual([u.r.ok, u.r.rolledBack], [false, true], JSON.stringify(u.r));
  assert.match(u.r.error, /did not answer on port \d+ within 4 seconds, the most the update waits for a database of 1 MB, although it was still at work\./);
  assert.match(u.text, /is bringing its database to 1\.1\.93 \(1 MB\): this can take a few minutes\. Hoprig waits while it works \(4 seconds at most\)…/);
  assert.equal(readPointer('trouteai').current, GATEWAY_PIN);
  assert.deepEqual(rows(), ['old']);
  await g.stop();
});

test('only the new version\'s start gets the longer wait: the way back starts with none', async () => {
  // The staged update with stand-in parts (as gatewaystage-wayback.test.mjs): what each start was given.
  const id = 'gwwork1';
  const vdir = (v) => path.join(toolsDir(), `${id}-v`, v);
  fs.mkdirSync(vdir('1.0.0'), { recursive: true });
  const O = await import('../../src/addons/owncopy.mjs');
  O.writePointer(id, { current: '1.0.0', previous: null, retired: {} });
  const data = path.join(box.root, `${id}-data`);
  fs.mkdirSync(data, { recursive: true });
  fs.writeFileSync(path.join(data, 'storage.sqlite'), 'x'.repeat(3 * 1024 * 1024));
  const given = [];
  const own = {
    dir: () => vdir(O.readPointer(id)?.current || '1.0.0'),
    version: () => O.readPointer(id)?.current || '1.0.0',
    stage: (v) => ({ name: v, dir: vdir(v), tool: { install: async ({ version }) => (fs.mkdirSync(vdir(version), { recursive: true }), { ok: true, version }) } }),
  };
  const ctx = {
    id, title: 'Gateway', pin: '1.1.0', own,
    copy: () => ({ version: own.version() }), runs: async () => ({ mine: true, up: false }),
    stop: async () => ({ ok: true }), start: async (work) => (given.push(work), { ok: true }), port: () => port,
    listener: async () => null, service: async () => ({ made: false }), rewrite: async () => {},
    data: () => data, missing: () => false, healthy: async () => true, toolOptions: () => ({}), why: () => 'install failed',
  };
  const snapshot = async (db, out) => (fs.mkdirSync(path.dirname(out), { recursive: true }), fs.writeFileSync(out, 'old'), { ok: true });
  const r = await stagedUpdate(ctx, { onLine: () => {}, room: () => null, proofMs: 300, snapshot, waits: { stillMs: 1234 } });
  assert.deepEqual([r.ok, r.rolledBack], [false, true], JSON.stringify(r)); // nothing listens: the proof fails
  assert.equal(given.length, 2);
  assert.equal(given[0].version, '1.1.0');
  assert.equal(given[0].dbBytes, 3 * 1024 * 1024);
  assert.equal(given[0].stillMs, 1234);
  assert.equal(typeof given[0].onLine, 'function');
  assert.equal(given[1], undefined, 'the way back keeps the short wait of every start');
});

test('the wait itself: at once when it ended, the short wait when it stands still, on while it works, the upper end', async () => {
  // A clock of its own: each look is half a second later.
  const run = async ({ answerAt = Infinity, endAt = Infinity, lifeUntil = Infinity, work = {} }) => {
    let t = 0;
    let lastLife = 0;
    const lines = [];
    const r = await W.waitForPort({
      title: 'Gateway', now: () => t, nap: async (ms) => { t += ms; if (t <= lifeUntil) lastLife = t; },
      answers: async () => t >= answerAt, ended: () => t >= endAt, watch: () => t - lastLife,
      work: { version: '2.0.0', dbBytes: 900 * 1024 ** 2, onLine: (l) => lines.push(l), ...work },
    });
    return { ...r, t, lines };
  };
  assert.deepEqual(await run({ answerAt: 2000 }), { ok: true, t: 2000, lines: [] }, 'answers within the short wait: nothing said');
  const ended = await run({ endAt: 4000 });
  assert.deepEqual([ended.ok, ended.why, ended.t], [false, 'ended', 4000], 'ended: at once, also within the 30 seconds');
  const still = await run({ lifeUntil: 0 });
  assert.deepEqual([still.why, still.t, still.lines, still.words], ['still', 30_000, [], ' within 30 seconds'], 'no life at all: given up at the 30 seconds of every start, in its words');
  const stopped = await run({ lifeUntil: 50_000 });
  assert.deepEqual([stopped.why, stopped.t], ['still', 70_000], 'at work, then still: given up after the still limit');
  const works = await run({ answerAt: 200_000 });
  assert.deepEqual([works.ok, works.t], [true, 200_000]);
  assert.deepEqual(works.lines, ['Gateway is bringing its database to 2.0.0 (900 MB): this can take a few minutes. Hoprig waits while it works (5 minutes at most)…']);
  const limit = await run({});
  assert.deepEqual([limit.why, limit.t], ['limit', 300_000]);
  assert.match(limit.words, /^ within 5 minutes, the most the update waits for a database of 900 MB, although it was still at work$/);
});

test('the upper end by the size of the database: whole minutes, 2 to 10', () => {
  const MB = 1024 ** 2;
  assert.deepEqual([0, 10 * MB, 300 * MB, 800 * MB, 1600 * MB, 2200 * MB, 8000 * MB].map((b) => W.workLimitMs(b) / 60_000), [2, 2, 3, 5, 8, 10, 10]);
});

test('signs of work: the CPU time of a process and its child, the files of its data folder', { skip: process.platform !== 'linux' && 'CPU time is read on Linux' }, async () => {
  // A parent that sleeps, and its child that computes: the child's CPU counts for the parent.
  const parent = spawn(process.execPath, ['-e', "require('node:child_process').spawn(process.execPath, ['-e', 'const e = Date.now() + 1500; while (Date.now() < e);'], { stdio: 'ignore' }); setTimeout(() => {}, 5000)"], { stdio: 'ignore' });
  others.push(parent);
  // On a loaded computer the child gets less than a whole CPU, so the test waits for what it means (CPU time that
  // grows, then stops growing once the child has ended), never for a fixed time.
  const until = async (ok, ms, step) => { const end = Date.now() + ms; while (Date.now() < end) { await new Promise((r) => setTimeout(r, step)); if (ok()) return true; } return false; };
  await new Promise((r) => setTimeout(r, 300));
  const a = W.treeCpuMs(parent.pid);
  let b = a;
  assert.ok(Number.isFinite(a), `the tree's CPU time is read (${a})`);
  assert.ok(await until(() => (b = W.treeCpuMs(parent.pid)) - a >= 500, 15000, 100), `the child's CPU counts (${a} → ${b} ms)`);
  let c = W.treeCpuMs(parent.pid);
  const still = await until(() => { const d = W.treeCpuMs(parent.pid); const same = d - c < 60; c = d; return same; }, 15000, 600);
  assert.ok(still, 'a parent that sleeps uses next to none once its child has ended');
  parent.kill('SIGKILL');
  assert.equal(W.treeCpuMs(0), null);
  assert.equal(W.treeCpuMs(process.pid, { platform: 'darwin' }), null);

  const data = path.join(box.root, 'look-data');
  fs.mkdirSync(path.join(data, 'db_backups'), { recursive: true });
  const log = path.join(box.root, 'look.log');
  const one = W.filesLook(data, log);
  assert.equal(W.filesLook(data, log), one, 'nothing changed: the same look');
  fs.writeFileSync(path.join(data, 'db_backups', 'db_pre-migration.sqlite'), 'copy');
  const two = W.filesLook(data, log);
  assert.notEqual(two, one, 'a copy of the database being written');
  fs.appendFileSync(log, 'a line\n');
  assert.notEqual(W.filesLook(data, log), two, 'a new line in its log');
});
