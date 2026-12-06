// The gateway in a move of Hoprig to another computer (src/gateway/trouteaimove.mjs): collected only while it is stopped,
// whole or refused, without its address, checked on a copy before anything of the receiver's own is touched, swapped in
// with the old folder set aside, its autostart off on the old computer. The gateway is a made-up program (standin.mjs).
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import test from 'node:test';
import { sandbox } from '../server/helpers.mjs';
import { PROGRAM, fakeAddon, makeFolder } from './folder.mjs';

const box = sandbox('gatewaymove-gw');
test.after(() => box.cleanup());
const M = await import('../../src/gateway/trouteaimove.mjs');
const { createKey } = await import('../../src/gateway/keys.mjs');
const { stoppedAt } = await import('../../src/addons/stopmark.mjs');
const { servicePlan, unitName } = await import('../../src/addons/gatewayservice.mjs');

let n = 0;
const dir = (name) => path.join(box.root, `${name}-${++n}`);
const refused = async (fn, re, code) => {
  await assert.rejects(fn, (e) => e instanceof M.MoveError && re.test(e.message) && (!code || e.code === code));
};
const list = (d) => fs.readdirSync(d).sort();
const hashAll = (d) => Object.fromEntries(list(d).filter((f) => fs.statSync(path.join(d, f)).isFile()).map((f) => [f, fs.readFileSync(path.join(d, f), 'utf8')]));
const EXPECT = { accounts: 3, readable: 3, combos: 1, keys: 1 };

async function staged(overrides = {}) {
  const from = makeFolder(dir('a'), overrides);
  const { entries, manifest } = await M.collect({ addon: fakeAddon(), folder: from, expect: EXPECT });
  const to = dir('staged');
  M.writeStaged(to, entries.map((e) => ({ rel: e.rel, data: e.data || fs.readFileSync(e.abs) })), manifest);
  return { from, to, manifest };
}

test('collect refuses while the gateway answers', async () => {
  const from = makeFolder(dir('a'));
  await refused(() => M.collect({ addon: fakeAddon({ up: true }), folder: from }), /still running/, 'running');
});

test('collect refuses a folder without server.env, with its reason', async () => {
  const from = makeFolder(dir('a'), { env: false });
  await refused(() => M.collect({ addon: fakeAddon(), folder: from }), /no server\.env.*cannot be opened/, 'incomplete');
});

test('collect takes the five files, never the command token, logs or backups by default', async () => {
  const from = makeFolder(dir('a'));
  const { entries } = await M.collect({ addon: fakeAddon(), folder: from });
  assert.deepEqual(entries.map((e) => e.rel).sort(), ['.env', 'initial-admin-password.txt', 'server.env', 'storage.sqlite', 'storage.sqlite-shm', 'storage.sqlite-wal']);
  const more = await M.collect({ addon: fakeAddon(), folder: from, extras: ['db_backups'] });
  assert.ok(more.entries.some((e) => e.rel === 'db_backups/old.sqlite'));
  assert.ok(!more.entries.some((e) => /cli-token/.test(e.rel)));
});

test('collect waits while the database is still being finished (a port that closed is not a gateway that ended)', async () => {
  const from = makeFolder(dir('a'));
  const wal = path.join(from, 'storage.sqlite-wal');
  // the gateway writes its -wal back for another 400 ms after its port closed
  let writes = 0;
  const timer = setInterval(() => {
    fs.appendFileSync(wal, '\n');
    if (++writes >= 8) clearInterval(timer);
  }, 50);
  const { entries, manifest } = await M.collect({ addon: fakeAddon(), folder: from, deps: { settle: { quietMs: 200, stepMs: 20, maxMs: 5000 } } });
  assert.equal(writes, 8, 'the collection began only after the last write');
  const e = entries.find((x) => x.rel === 'storage.sqlite-wal');
  assert.equal(manifest.files.find((f) => f.rel === 'storage.sqlite-wal').size, fs.statSync(wal).size);
  assert.equal(e.size, fs.statSync(wal).size);
});

test('collect refuses a database that never gets quiet', async () => {
  const from = makeFolder(dir('a'));
  const timer = setInterval(() => fs.appendFileSync(path.join(from, 'storage.sqlite-wal'), 'x'), 20);
  try {
    await refused(() => M.collect({ addon: fakeAddon(), folder: from, deps: { settle: { quietMs: 300, stepMs: 20, maxMs: 700 } } }), /still changing/, 'busy');
  } finally {
    clearInterval(timer);
  }
});

test('the old address is never carried: no HOST, no base address in .env or server.env', async () => {
  const from = makeFolder(dir('a'));
  const { entries } = await M.collect({ addon: fakeAddon(), folder: from });
  const text = (rel) => entries.find((e) => e.rel === rel).data.toString();
  for (const rel of ['.env', 'server.env']) assert.doesNotMatch(text(rel), /^(HOST|NEXT_PUBLIC_BASE_URL)=/m);
  assert.match(text('.env'), /LOG_LEVEL=info/);
  assert.match(text('server.env'), /KEY_ID=key-one/);
  assert.match(text('server.env'), /API_KEY_SECRET=/);
});

test('a staged copy without its -wal (that its list names) is refused', async () => {
  const { to } = await staged();
  fs.rmSync(path.join(to, 'storage.sqlite-wal'));
  assert.throws(() => M.verifyStaged(to), (e) => e.code === 'incomplete' && /-wal/.test(e.message));
});

test('a staged copy without server.env, without its list or with a changed byte is refused', async () => {
  let s = await staged();
  fs.rmSync(path.join(s.to, 'server.env'));
  assert.throws(() => M.verifyStaged(s.to), /no server\.env/);
  s = await staged();
  fs.rmSync(path.join(s.to, 'manifest.json'));
  assert.throws(() => M.verifyStaged(s.to), /no list/);
  s = await staged();
  fs.appendFileSync(path.join(s.to, 'storage.sqlite'), ' ');
  assert.throws(() => M.verifyStaged(s.to), /not what was sent/);
});

test('writeStaged refuses a name that leaves the folder', () => {
  const to = dir('staged');
  assert.throws(() => M.writeStaged(to, [{ rel: '../escape', data: Buffer.from('x') }], {}), /not allowed/);
  assert.throws(() => M.writeStaged(to, [{ rel: 'logs/../../x', data: Buffer.from('x') }], {}), /not allowed/);
  assert.equal(fs.existsSync(path.join(path.dirname(to), 'escape')), false);
});

test('check: the gateway on a copy reads the same accounts, combos and keys; the staged folder is untouched', async () => {
  const s = await staged();
  const before = hashAll(s.to);
  const r = await M.check({ addon: fakeAddon(), staged: s.to, deps: { program: PROGRAM, waitMs: 20_000, pollMs: 100 } });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.deepEqual(r.counts, EXPECT);
  assert.deepEqual(hashAll(s.to), before, 'the staged folder is as it was');
  assert.equal(fs.existsSync(`${s.to}.check`), false, 'the copy is removed');
});

test('check: it starts on loopback with its own address, never the old one', async () => {
  const s = await staged();
  let seen = null;
  const spawnSpy = (cmd, args, opts) => {
    seen = { args, env: opts.env };
    return spawn(cmd, args, opts);
  };
  const r = await M.check({ addon: fakeAddon(), staged: s.to, deps: { program: PROGRAM, spawn: spawnSpy, waitMs: 20_000, pollMs: 100 } });
  assert.equal(r.ok, true);
  assert.equal(seen.env.HOST, '127.0.0.1');
  assert.ok(seen.args.includes('--host') && seen.args[seen.args.indexOf('--host') + 1] === '127.0.0.1');
  assert.notEqual(seen.args[seen.args.indexOf('--port') + 1], '20123', 'a free port, not the gateway default');
});

test('check: lower counts than the dry run means no swap and the receiver folder untouched', async () => {
  // The database was made with another key than the server.env that came: the accounts cannot be opened.
  const s = await staged();
  fs.writeFileSync(path.join(s.to, 'server.env'), 'KEY_ID=other-key\n');
  const m = JSON.parse(fs.readFileSync(path.join(s.to, 'manifest.json'), 'utf8'));
  const f = m.files.find((x) => x.rel === 'server.env');
  const buf = fs.readFileSync(path.join(s.to, 'server.env'));
  f.size = buf.length;
  f.sha256 = (await import('node:crypto')).createHash('sha256').update(buf).digest('hex');
  fs.writeFileSync(path.join(s.to, 'manifest.json'), JSON.stringify(m));
  const target = makeFolder(dir('n-own'), { keyId: 'n-own-key' });
  const mine = hashAll(target);
  const addon = fakeAddon();
  const r = await M.check({ addon, staged: s.to, deps: { program: PROGRAM, waitMs: 20_000, pollMs: 100 } });
  assert.equal(r.ok, false);
  assert.match(r.reason, /reads 1 of 3 accounts/);
  assert.deepEqual(hashAll(target), mine, 'the receiver own folder is as it was');
  assert.deepEqual(addon.calls, [], 'nothing was started or stopped on the receiver');
});

test('check: a gateway that does not start gives its own reason line, not a stack', async () => {
  const s = await staged();
  fs.rmSync(path.join(s.to, 'server.env'));
  // a copy whose list still names server.env is refused before any start, with its own sentence
  const r1 = await M.check({ addon: fakeAddon(), staged: s.to, deps: { program: PROGRAM } });
  assert.equal(r1.ok, false);
  assert.match(r1.reason, /no server\.env/);
  // a program that fails with a stack in its output
  const bad = dir('bad');
  fs.mkdirSync(bad);
  fs.writeFileSync(path.join(bad, 'p.mjs'), 'console.error("Error: Unable to inspect existing database at /x: file is not a database\\n    at open (/x/y.js:1:1)\\n    at node:internal/main:1:1"); process.exit(1);\n');
  const s2 = await staged();
  const r2 = await M.check({ addon: fakeAddon(), staged: s2.to, deps: { program: [process.execPath, path.join(bad, 'p.mjs')], waitMs: 5000, pollMs: 100 } });
  assert.equal(r2.ok, false);
  assert.match(r2.reason, /Unable to inspect existing database/);
  assert.doesNotMatch(r2.reason, /\bat\b.*\.js|node:internal|\n/);
});

test('reasonOf keeps the line that says what is wrong and cuts anything that looks like a key', () => {
  assert.equal(M.reasonOf('starting\n[bootstrap] Error: Invalid key sk-abcdefghijklmnopqrstuvwxyz0123456789\n    at x (/a/b.js:1:1)'), 'Error: Invalid key …');
  assert.equal(M.reasonOf(''), 'It said nothing.');
});

test('swapIn sets the old folder aside, puts the copy in with 600, and Discard puts the old one back byte for byte', async () => {
  const s = await staged();
  const target = makeFolder(dir('n-own'), { keyId: 'n-own-key' });
  const mine = hashAll(target);
  const addon = fakeAddon();
  const r = await M.swapIn({ addon, staged: s.to, target, now: new Date('2026-11-27T10:00:00Z') });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.kept, `${target}.kept-20261127`);
  assert.deepEqual(hashAll(r.kept), mine);
  assert.match(fs.readFileSync(path.join(target, 'server.env'), 'utf8'), /KEY_ID=key-one/);
  if (process.platform !== 'win32') assert.equal(fs.statSync(path.join(target, 'storage.sqlite')).mode & 0o777, 0o600);
  if (process.platform !== 'win32') assert.equal(fs.statSync(target).mode & 0o777, 0o700);
  assert.equal(fs.existsSync(path.join(target, 'cli-token')), false, 'the command token is made again by the gateway');
  assert.deepEqual(addon.calls, ['start']);
  const back = await M.restoreKept({ addon, target, kept: r.kept });
  assert.equal(back.ok, true);
  assert.deepEqual(hashAll(target), mine);
  assert.equal(fs.existsSync(r.kept), false);
});

test('swapIn: a gateway that will not start puts the old folder back and says why', async () => {
  const s = await staged();
  const target = makeFolder(dir('n-own'), { keyId: 'n-own-key' });
  const mine = hashAll(target);
  const addon = fakeAddon();
  addon.startFails = 'TRouteAI did not answer on port 20123 within 30 seconds. It said: Error: port in use';
  const r = await M.swapIn({ addon, staged: s.to, target });
  assert.equal(r.ok, false);
  assert.match(r.error, /did not start on the copy.*Your own gateway folder is back/);
  assert.deepEqual(hashAll(target), mine);
});

test('swapIn refuses an incomplete copy before it touches anything, and a running gateway', async () => {
  const s = await staged();
  fs.rmSync(path.join(s.to, 'storage.sqlite-wal'));
  const target = makeFolder(dir('n-own'));
  const mine = hashAll(target);
  const r = await M.swapIn({ addon: fakeAddon(), staged: s.to, target });
  assert.equal(r.ok, false);
  assert.deepEqual(hashAll(target), mine);
  const s2 = await staged();
  const r2 = await M.swapIn({ addon: fakeAddon({ up: true }), staged: s2.to, target });
  assert.equal(r2.ok, false);
  assert.match(r2.error, /is running/);
  assert.deepEqual(hashAll(target), mine);
});

test('look counts what a running gateway reads and names what stays; nothing of a value is in it', async () => {
  const from = makeFolder(dir('a'));
  const free = await new Promise((r) => {
    const s = net.createServer().listen(0, '127.0.0.1', () => {
      const p = s.address().port;
      s.close(() => r(p));
    });
  });
  const child = spawn(PROGRAM[0], [PROGRAM[1], '--port', String(free), '--data-dir', from], { stdio: 'ignore' });
  try {
    for (let i = 0; i < 50 && !fs.existsSync(path.join(from, 'standin-started.txt')); i++) await new Promise((r) => setTimeout(r, 100));
    await new Promise((r) => setTimeout(r, 300));
    const addon = fakeAddon({ up: true, port: free });
    const l = await M.look({ addon, folder: from });
    assert.deepEqual(l.counts, EXPECT);
    assert.equal(l.running, true);
    assert.ok(l.stays.length >= 3);
    assert.ok(l.extras.db_backups > 0);
    assert.doesNotMatch(JSON.stringify(l), /made-up-secret|made-up-first-password|key-one/);
  } finally {
    child.kill('SIGTERM');
  }
});
test('the users of a gateway key by address are the keys that are not linked computers', () => {
  createKey('trouteai', 'a laptop at the shop');
  createKey('trouteai', 'linked one', { token: 'abc123abc123' });
  const names = M.usersByAddress('trouteai').map((u) => u.name);
  assert.deepEqual(names, ['a laptop at the shop']);
});

test('stopForMove stops it, takes its service away and keeps it stopped after a restart', async () => {
  const home = dir('home');
  const lookup = () => '/usr/bin/trouteai';
  const planOpts = { platform: 'linux', env: { XDG_CONFIG_HOME: path.join(home, 'cfg'), PATH: '/usr/bin' }, home, lookup }; // seal: only read by servicePlan to write a unit text, nothing runs
  const addon = fakeAddon({ up: true });
  const plan = servicePlan(addon, planOpts);
  fs.mkdirSync(path.dirname(plan.file), { recursive: true });
  fs.writeFileSync(plan.file, plan.text);
  const ran = [];
  const run = async (argv) => {
    ran.push(argv.join(' '));
    if (argv.includes('is-active')) return { ok: true, stdout: 'active\n', stderr: '' };
    return { ok: true, stdout: '', stderr: '' };
  };
  const r = await M.stopForMove({ addon, deps: { run, plan: planOpts } });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.autostartOff, true);
  assert.ok(ran.includes(`systemctl --user stop ${unitName('trouteai')}`), ran.join('|'));
  assert.ok(ran.includes(`systemctl --user disable --now ${unitName('trouteai')}`));
  assert.equal(fs.existsSync(plan.file), false, 'its unit file is gone: nothing starts it after a restart');
  // a restart: a fresh read of what is written on disk
  const fresh = JSON.parse(fs.readFileSync(path.join(box.state, 'addons-stopped.json'), 'utf8'));
  assert.ok(Number.isFinite(fresh.trouteai));
  assert.ok(stoppedAt('trouteai'));
});

test('stopForMove without a service stops it through its add-on', async () => {
  const addon = fakeAddon({ up: true });
  const r = await M.stopForMove({ addon, deps: { run: async () => ({ ok: true, stdout: '', stderr: '' }), plan: { platform: 'linux', env: { XDG_CONFIG_HOME: dir('x') }, home: dir('h'), lookup: () => '/usr/bin/trouteai' } } });
  assert.equal(r.ok, true);
  assert.deepEqual(addon.calls, ['stop']);
});

test('the fake of the seam has the same shape as the real one', () => {
  const real = Object.keys(M.makeGatewayMove(fakeAddon(), { folder: dir('f') })).sort();
  assert.deepEqual(Object.keys(M.fake()).sort(), real);
});

test("check: on Windows a .cmd gateway program is started through cmd.exe with its verbatim option", async () => {
  const s = await staged();
  let seen = null;
  const spawnSpy = (command, args, options) => {
    seen = { command, args, options };
    const child = new EventEmitter();
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    child.kill = () => {};
    setImmediate(() => child.emit("exit", 1));
    return child;
  };
  const r = await M.check({ addon: fakeAddon(), staged: s.to, deps: { program: ["C:\\npm\\trouteai.cmd"], spawn: spawnSpy, platform: "win32", waitMs: 2000, pollMs: 50 } });
  assert.equal(r.ok, false);
  assert.match(seen.command, /cmd\.exe$/i);
  assert.deepEqual(seen.args.slice(0, 3), ["/d", "/s", "/c"]);
  assert.match(seen.args[3], /trouteai\.cmd/);
  assert.equal(seen.options.windowsVerbatimArguments, true, "the plan options reach the start");
});
