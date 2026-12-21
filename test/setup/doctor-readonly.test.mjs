// `hoprig doctor` changes NOTHING when it only looks: with --json, with --check, and without a terminal (a script, a
// chat's shell). A whole-tree compare of a scratch home (every file and link with its mode and content, every folder
// with its mode) before and after each, as its own process, on a home full of things a fix would change: no password,
// a settings folder others can read, a provider named like a command, an address in Claude Code's own settings, a
// stale gateway pid file, the record of a session whose process ended, changed service files and a foreign unit that
// starts the gateway at boot. systemctl is a stand-in that writes down each call outside the home: none may change
// anything.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { fakeNodeBin, pathWith } from './helpers.mjs';
import { closedGateways, sealed } from '../seal.mjs';

if (process.platform === 'win32') process.env.HOPRIG_SEAL_REAL = [process.env.HOPRIG_SEAL_REAL, 'whoami'].filter(Boolean).join(','); // seal: doctor as its own process may ask this account's SID of the system's whoami by its full path when it reads who owns its folders; it only reads

const posix = process.platform !== 'win32';
const CLI = pathToFileURL(path.resolve(import.meta.dirname, '../../src/setup/cli.mjs')).href;
const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'hoprig-doctor-ro-log-'));
const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hoprig-doctor-ro-')));
test.after(() => {
  fs.rmSync(outside, { recursive: true, force: true });
  fs.rmSync(root, { recursive: true, force: true });
});
const log = path.join(outside, 'calls.txt');
const warnings = fs.readFileSync(path.join(import.meta.dirname, 'fixtures', 'claude-doctor-2.1.341-warnings.txt'), 'utf8');

async function freePort() {
  const srv = http.createServer().listen(0, '127.0.0.1');
  await new Promise((r) => srv.once('listening', r));
  const { port } = srv.address();
  await new Promise((r) => srv.close(r));
  return port;
}

/** Every file and link under `dir` → its mode and hash (a link: where it points); every folder by its mode. */
function snapshot(dir) {
  const out = {};
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      const rel = path.relative(dir, p).split(path.sep).join('/');
      if (e.isSymbolicLink()) out[rel] = `-> ${fs.readlinkSync(p)}`;
      else if (e.isDirectory()) {
        out[`${rel}/`] = (fs.statSync(p).mode & 0o777).toString(8);
        walk(p);
      } else out[rel] = `${(fs.statSync(p).mode & 0o777).toString(8)} ${crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex')}`;
    }
  };
  walk(dir);
  return out;
}
const changes = (a, b) => [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => a[k] !== b[k]).sort();

const rec = (name) => `require('node:fs').appendFileSync(${JSON.stringify(log)}, ${JSON.stringify(name)} + ' :: ' + process.argv.slice(2).join(' ') + '\\n');`;
const env = sealed({
  HOME: path.join(root, 'home'),
  USERPROFILE: path.join(root, 'home'),
  HOPRIG_CONFIG_DIR: path.join(root, 'config'),
  HOPRIG_STATE_DIR: path.join(root, 'state'),
  CLAUDE_CONFIG_DIR: path.join(root, 'claude'),
  HOPRIG_WORKSPACE_DIR: path.join(root, 'workspace'),
  PATH: pathWith(root, fakeNodeBin(path.join(outside, 'bin'), {
    claude: `${rec('claude')}
const a = process.argv.slice(2);
if (a[0] === '--version') console.log('2.1.341 (Claude Code)');
else if (a[0] === 'auth') { console.log(JSON.stringify({ loggedIn: true, authMethod: 'claude.ai' })); }
else if (a[0] === 'doctor') process.stdout.write(${JSON.stringify(warnings)});`,
    systemctl: `${rec('systemctl')}
const a = process.argv.slice(2).filter((x) => x !== '--user');
if (a[0] === 'is-active') { console.log('inactive'); process.exitCode = 3; }`,
    tmux: "console.log('tmux 3.4')",
  })),
  NO_COLOR: '1',
  ...(process.platform === 'win32' ? { 'ProgramFiles(x86)': path.join(root, 'no-program-files') } : {}),
});

/** The home as a computer with faults leaves it. */
async function plant() {
  const w = (rel, text, mode = 0o600) => {
    const f = path.join(root, rel);
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, text, { mode });
  };
  w('config/config.json', JSON.stringify({ server: { port: await freePort() }, addons: closedGateways() }));
  w('config/profiles/codex.env', 'LABEL="Named like a command"\n');
  w('config/profiles/api.env', 'ANTHROPIC_API_KEY=sk-ant-not-a-real-key\n');
  w('claude/settings.json', JSON.stringify({ env: { ANTHROPIC_BASE_URL: 'http://127.0.0.1:9/' } }));
  // A hub's provider row: listing the providers the usual way makes a key for it (state/hub-keys).
  w('state/hub-rows.json', JSON.stringify({ port: 1, rows: [{ name: 'hub-api', label: 'On the hub', hubRow: 'api', kind: 'api', place: 0 }] }));
  w('state/addons/trouteai.pid', JSON.stringify({ pid: 2147480000, proc: null }));
  w('state/runs/ended.json', JSON.stringify({ runId: 'ended', pid: 2147480001, status: 'idle', cwd: path.join(root, 'workspace', 'x'), startedAt: 1, statusAt: 1 }));
  w('home/.bashrc', '# the owner\'s own\n', 0o644);
  // The background service's own file, as an older version wrote it: a systemd unit on Linux, a LaunchAgent on macOS,
  // the scheduled task's script on Windows.
  if (process.platform === 'darwin') w('home/Library/LaunchAgents/local.hoprig.dashboard.plist', '<plist><string>/old/hoprig</string></plist>\n', 0o644);
  if (process.platform === 'win32') w('state/service/dashboard-service.ps1', "& 'C:\\old\\node.exe' 'C:\\old\\hoprig.mjs' serve\r\n");
  if (posix) {
    if (process.platform === 'linux') w('home/.config/systemd/user/hoprig.service', '[Service]\nExecStart=/old/node /old/hoprig serve\n', 0o644);
    w('home/.config/systemd/user/trouteai.service', '[Service]\nExecStart=/usr/bin/trouteai --port 20128\n', 0o644);
    fs.mkdirSync(path.join(root, 'home/.config/systemd/user/default.target.wants'), { recursive: true });
    fs.symlinkSync(path.join(root, 'home/.config/systemd/user/trouteai.service'), path.join(root, 'home/.config/systemd/user/default.target.wants/trouteai.service'));
    fs.chmodSync(path.join(root, 'config'), 0o755);
  }
  fs.mkdirSync(path.join(root, 'workspace'), { recursive: true });
}

function doctor(args) {
  // No network: the newest-version lookups fail here, as offline. `claude doctor` (the stand-in) still runs.
  // The code is fixed text; what it runs and with which words come as data in its environment.
  const code = "globalThis.fetch = async () => { throw new Error('offline'); }; const m = await import(process.env.DOCTOR_TEST_CLI); const c = await m.main('doctor', JSON.parse(process.env.DOCTOR_TEST_ARGS)); process.stdout.write('', () => process.stderr.write('', () => process.exit(c)));";
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', code], { env: { ...env, DOCTOR_TEST_CLI: CLI, DOCTOR_TEST_ARGS: JSON.stringify(args) }, cwd: root, encoding: 'utf8', timeout: 90_000 });
  return { code: r.status, out: r.stdout + r.stderr };
}

const CHANGING = /^systemctl :: (?:--user )?(start|stop|restart|reload|enable|disable|daemon-reload|reset-failed|kill|mask|unmask|link|edit|set-environment)\b/m;

test('--json, --check, no terminal and --all change nothing in the whole home, and start nothing that changes anything', async () => {
  await plant();
  const before = snapshot(root);
  for (const args of [['--json'], ['--check'], [], ['--json', '--all', '--offline'], ['--check', '--all']]) {
    const r = doctor(args);
    assert.ok(r.code === 0 || r.code === 1, `${args.join(' ')}: ${r.out}`);
    assert.deepEqual(changes(before, snapshot(root)), [], `hoprig doctor ${args.join(' ')} changed these`);
  }
  const calls = fs.existsSync(log) ? fs.readFileSync(log, 'utf8') : '';
  assert.doesNotMatch(calls, CHANGING, calls);
  assert.match(calls, /claude :: doctor/, 'claude doctor was read (not offline)');
  // The two a look of 0.4.27 changed: the record of the ended session, and a field report of the failed checks.
  assert.ok(fs.existsSync(path.join(root, 'state/runs/ended.json')));
  assert.ok(!fs.existsSync(path.join(root, 'state/field')));
  assert.ok(!fs.existsSync(path.join(root, 'state/hub-keys')), 'no key was made for the hub\'s row');
});

test('--json answers in the shape older readers know, with product, repair, uses, updates and products added', async () => {
  const r = doctor(['--json']);
  const j = JSON.parse(r.out);
  assert.equal(typeof j.ok, 'boolean');
  assert.ok(Array.isArray(j.groups) && j.groups.every((g) => typeof g.title === 'string' && Array.isArray(g.checks)));
  const checks = j.groups.flatMap((g) => g.checks);
  for (const c of checks) {
    for (const k of ['id', 'label', 'status', 'detail']) assert.ok(k in c, `${c.id}: ${k}`);
    assert.ok('product' in c && 'repair' in c, c.id);
  }
  assert.equal(j.uses.trouteai, 'here', 'a pid file of this month: Hoprig started it here');
  assert.ok(Array.isArray(j.updates));
  assert.deepEqual(j.products.map((p) => p.id), ['hoprig', 'trouteai', 'claude']);
  const by = Object.fromEntries(checks.map((c) => [c.id, c]));
  assert.equal(by.password.repair.class, 'self');
  assert.equal(by['claude-doctor'].repair.class, 'owner');
  assert.match(by['claude-doctor'].detail, /4 installation issues/);
  assert.equal(by.profiles.repair.id, 'profiles-rename:codex');
  assert.equal(by.ownendpoint.repair.class, 'ask');
  if (posix) assert.equal(by['dir-config'].repair.id, 'dirs-private');
  if (process.platform === 'linux') {
    // The service is not running and its files are old: one line, whose fix writes them again and starts it.
    assert.deepEqual([by.service.repair.id, by.service.repair.when, 'service-files' in by], ['service-files', 'now', false]);
    assert.match(by.service.detail, /installed but inactive, and its files differ from this version/);
  } else {
    // macOS and Windows: the LaunchAgent or the scheduled task is installed; its old files are a line of their own,
    // written again at a quiet moment (they restart the dashboard).
    assert.deepEqual([by.service.status, by['service-files']?.repair], ['ok', { id: 'service-files', class: 'self', when: 'quiet' }], JSON.stringify(by.service));
    assert.match(by['service-files'].detail, /^its files differ from this version$/);
  }
  assert.doesNotMatch(r.out, /sk-ant-not-a-real-key/);
});

test('no terminal: the text says what --fix would do, and changes nothing', () => {
  const r = doctor(['--offline']);
  assert.match(r.out, /Hoprig can fix these by itself \(hop doctor --fix\):/);
  assert.match(r.out, /Need your yes \(hop doctor --fix --yes [^)]*ownendpoint/);
  assert.match(r.out, /^Hoprig \d+\.\d+\.\d+\S* [✓!✗] {3}TRouteAI/m);
  assert.equal(doctor(['--check', '--fix']).code, 2, '--check and --fix together are refused');
  assert.equal(doctor(['--yes', 'not an id']).code, 2);
});
