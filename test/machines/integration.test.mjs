// Two real dashboards on this computer, each in its own process with its own config, state and profiles folders,
// the fake launcher and the built-in pty backend: B is paired to the hub A by code and by SSH (fake ssh, real
// tunnel), and everything goes through A: the sessions of both, a terminal, send, profile switch, upload, then B
// revokes A's token and A shows "not authorised". Nothing touches the user's own setup.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import WebSocket from 'ws';
import { portIn } from '../../src/preview/port.mjs';
import { ownRange } from '../preview/ownports.mjs';
import { closedGateways, sealedPath } from '../seal.mjs';
import { REPO, fakeRemote } from './harness.mjs';

const integrated = fs.readFileSync(path.join(REPO, 'src', 'server', 'server.mjs'), 'utf8').includes('../machines/index.mjs');
const skip = !integrated ? 'src/server/server.mjs does not call src/machines yet (phase 2)' : process.platform === 'win32' && 'POSIX scripts';

const BIN = path.join(REPO, 'bin', 'hoprig.mjs');
const FAKE_LAUNCHER = path.join(REPO, 'test', 'server', 'fixtures', 'fake-launcher.mjs');
const PASSWORD = 'test-password-1';

// A dashboard's port is of this process's own block below the system's ephemeral range (ownports.mjs): a port asked
// of the system and let go was taken under a loaded suite by another program's outgoing connection before `serve`
// bound it, and B ended at once on EADDRINUSE. One at a time, and never one given out already in this file.
const given = [];
let giving = Promise.resolve();
const freePort = () =>
  (giving = giving.then(async () => {
    const p = await portIn(ownRange(), given);
    given.push(p);
    return p;
  }));

const until = async (what, fn, ms = 20_000) => {
  const end = Date.now() + ms;
  let last;
  while (Date.now() < end) {
    try {
      last = await fn();
      if (last) return last;
    } catch (e) {
      last = e;
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`timed out waiting for ${what} (last: ${last && (last.message || JSON.stringify(last))})`);
};

/** A machine: its folders, its config written through the real modules (run in a child with its env). */
async function machine(root, name, extraEnv = {}) {
  const dir = path.join(root, name);
  // A workspace of its own too: a dashboard looks after its workspace's map a second after it starts.
  const d = { config: path.join(dir, 'config'), state: path.join(dir, 'state'), profiles: path.join(dir, 'profiles'), claude: path.join(dir, 'claude'), work: path.join(dir, 'work'), workspace: path.join(dir, 'workspace'), home: path.join(dir, 'home') };
  for (const x of Object.values(d)) fs.mkdirSync(x, { recursive: true });
  const port = await freePort();
  // A home of its own, with its XDG folders and no user bus: a bare `node --test` once started a real serve here that
  // rewrote the person's own service unit (~/.config/systemd/user).
  const h = d.home;
  const own = { HOME: h, USERPROFILE: h, XDG_CONFIG_HOME: path.join(h, '.config'), XDG_DATA_HOME: path.join(h, '.local', 'share'), XDG_STATE_HOME: path.join(h, '.local', 'state'), XDG_CACHE_HOME: path.join(h, '.cache'), GH_CONFIG_DIR: path.join(h, '.config', 'gh') };
  const env = { ...process.env, ...own, HOPRIG_CONFIG_DIR: d.config, HOPRIG_STATE_DIR: d.state, HOPRIG_PROFILES_DIR: d.profiles, CLAUDE_CONFIG_DIR: d.claude, HOPRIG_WORKSPACE_DIR: d.workspace, ...extraEnv };
  for (const k of ['XDG_RUNTIME_DIR', 'DBUS_SESSION_BUS_ADDRESS', 'HOPRIG_RUN_FILE', 'HOPRIG_TERM_ID', 'GH_TOKEN', 'GITHUB_TOKEN']) delete env[k];
  // A claude stand-in first on PATH (after any sealed PATH extraEnv brought): the dashboard checks Claude Code's
  // version and sign-in (resolveClaude -> which claude), so the owner's real Claude Code is never read.
  const cbin = path.join(dir, 'cbin');
  fs.mkdirSync(cbin, { recursive: true });
  fs.writeFileSync(path.join(cbin, 'claude'), '#!/bin/sh\ncase "$1" in --version) echo "1.0.0 (Claude Code)";; auth) exit 1;; *) exit 0;; esac\n', { mode: 0o755 });
  env.PATH = sealedPath([cbin, env.PATH]);
  const setup = `
    const { saveConfig } = await import(${JSON.stringify(path.join(REPO, 'src', 'config.mjs'))});
    const { writeProfile } = await import(${JSON.stringify(path.join(REPO, 'src', 'profiles.mjs'))});
    const { hashPassword } = await import(${JSON.stringify(path.join(REPO, 'src', 'server', 'auth.mjs'))});
    saveConfig({ addons: ${JSON.stringify(closedGateways())}, launcher: [process.execPath, ${JSON.stringify(FAKE_LAUNCHER)}], server: { backend: 'pty', host: '127.0.0.1', port: ${port}, roots: [${JSON.stringify(dir)}], passwordHash: await hashPassword(${JSON.stringify(PASSWORD)}) } });
    writeProfile('work', { label: 'Work' });
    writeProfile('reserve', { label: 'Reserve', env: { ANTHROPIC_BASE_URL: 'http://127.0.0.1:9' } });`;
  execFileSync(process.execPath, ['--input-type=module', '-e', setup], { env });
  const cli = (...args) => execFileSync(process.execPath, [BIN, ...args], { env, encoding: 'utf8' });
  return { name, dir, port, env, base: `http://127.0.0.1:${port}`, work: d.work, cli, ...d };
}

test('each machine has a home of its own: a bare run never reaches the real home, its service units or its user bus', { skip }, async () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hop-home-')));
  try {
    const m = await machine(root, 'h');
    const inside = (p) => typeof p === 'string' && path.resolve(p).startsWith(root + path.sep);
    for (const k of ['HOME', 'USERPROFILE', 'XDG_CONFIG_HOME', 'XDG_DATA_HOME', 'XDG_STATE_HOME', 'XDG_CACHE_HOME', 'GH_CONFIG_DIR']) assert.ok(inside(m.env[k]), `${k} is inside the test folder`);
    assert.notEqual(m.env.HOME, os.homedir());
    assert.equal(m.env.XDG_RUNTIME_DIR, undefined, 'no user bus of the person running the tests');
    assert.equal(m.env.DBUS_SESSION_BUS_ADDRESS, undefined);
  } finally {
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 });
  }
});

test('a dashboard the tests start never starts the doctor look, and reaches no systemctl', { skip }, async () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hop-doc-')));
  const m = await machine(root, 'd');
  // A systemctl of the test's own first on PATH that writes down every call.
  const sbin = path.join(m.dir, 'sbin');
  const calls = path.join(m.dir, 'systemctl-calls');
  fs.mkdirSync(sbin, { recursive: true });
  fs.writeFileSync(path.join(sbin, 'systemctl'), `#!/bin/sh\necho "$@" >> ${JSON.stringify(calls)}\nexit 1\n`, { mode: 0o755 });
  m.env.PATH = sealedPath([sbin, m.env.PATH]);
  // What the doctor own restart carries: a doctor whose look starts reads and removes it at its start.
  const carry = path.join(m.state, 'doctor', 'fixes-carry.json');
  fs.mkdirSync(path.dirname(carry), { recursive: true });
  fs.writeFileSync(carry, JSON.stringify({ at: Date.now(), restarted: ['dashboard-listen'], tries: {}, gaveUp: {} }));
  try {
    await serve(m);
    await new Promise((r) => setTimeout(r, 1500));
    assert.ok(fs.existsSync(carry), `the doctor look started (it took the carry at its start): ${m.output().slice(-300)}`);
    assert.equal(fs.existsSync(calls) ? fs.readFileSync(calls, 'utf8') : '', '', 'no systemctl was asked');
  } finally {
    await stopAll([m], root);
  }
});

function serve(m) {
  const child = spawn(process.execPath, [BIN, 'serve'], { env: m.env, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  child.stdout.on('data', (c) => (out += c));
  child.stderr.on('data', (c) => (out += c));
  m.child = child;
  m.output = () => out;
  // A dashboard that ended before it listened is said at once with what it printed, not after the whole wait.
  return until(`${m.name} to listen`, async () => (child.exitCode !== null || child.signalCode !== null ? 'ended' : (await fetch(`${m.base}/login`)).status === 200)).then((r) => {
    if (r === 'ended') throw new Error(`${m.name} ended before it listened (${child.exitCode ?? child.signalCode}): ${out.trim()}`);
  });
}

/**
 * Stop the machines' dashboards and remove their folders once they have exited: a dashboard still shutting down
 * writes its state again, and a folder removed before that was left behind in the temp folder.
 */
async function stopAll(machines, root) {
  await Promise.all(machines.map((m) => {
    const c = m.child;
    if (!c || c.exitCode !== null || c.signalCode !== null) return null;
    return new Promise((resolve) => {
      const hard = setTimeout(() => c.kill('SIGKILL'), 5000);
      c.once('exit', () => {
        clearTimeout(hard);
        resolve();
      });
      c.kill('SIGTERM');
    });
  }));
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 });
}

/** A browser on `m`: logs in, then fetch with the cookie and Origin. */
async function browser(m) {
  const login = await fetch(`${m.base}/api/login`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: m.base }, body: JSON.stringify({ password: PASSWORD }) });
  assert.equal(login.status, 200);
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const req = async (p, { body, raw, headers = {} } = {}) => {
    const r = await fetch(m.base + p, {
      method: body !== undefined || raw !== undefined ? 'POST' : 'GET',
      headers: { Origin: m.base, Cookie: cookie, ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...headers },
      body: raw ?? (body !== undefined ? JSON.stringify(body) : undefined),
    });
    const text = await r.text();
    let json = null;
    try {
      json = JSON.parse(text);
    } catch {
      /* not JSON */
    }
    return { status: r.status, json, text };
  };
  req.cookie = cookie;
  return req;
}

test('two dashboards: pair, see, drive and revoke through the hub', { skip, timeout: 180_000 }, async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hop-two-'));
  const b = await machine(root, 'b');
  // The hub's ssh is the fake one; its "remote user" runs B's hoprig, found only in the login shell.
  const ssh = fakeRemote(path.join(root, 'ssh'), {
    script: `export HOPRIG_CONFIG_DIR='${b.config}' HOPRIG_STATE_DIR='${b.state}' HOPRIG_PROFILES_DIR='${b.profiles}' CLAUDE_CONFIG_DIR='${b.claude}' HOPRIG_WORKSPACE_DIR='${b.workspace}'\nexec "${process.execPath}" "${BIN}" "$@"`,
  });
  const a = await machine(root, 'a', { PATH: ssh.sshEnv.PATH, FAKE_SSH_LOG: ssh.log, FAKE_SSH_SHELL: ssh.sshEnv.FAKE_SSH_SHELL }); // seal: the PATH test/machines/harness.mjs sealed
  t.after(() => stopAll([a, b], root));
  await Promise.all([serve(a), serve(b)]);
  const hub = await browser(a);

  // --- pair by code: `hoprig pair` on B (not a terminal: prints the code and exits) ---
  const code = /([A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4})/.exec(b.cli('pair'))[1];
  const added = await hub('/api/machines/url', { body: { url: b.base, code, name: 'b' } });
  assert.equal(added.status, 200, added.text);
  assert.equal(added.json.machine.state, 'online');
  assert.match(b.cli('tokens'), /Who may control this computer/);

  // --- start a session on B, through the hub ---
  const started = await hub('/m/b/api/sessions', { body: { dir: b.work, profile: 'work', mode: 'new' } });
  assert.equal(started.status, 200, started.text);
  const name = started.json.name;
  const card = await until('the session on B, in the list of all machines', async () => {
    const all = (await hub('/api/machines/sessions')).json.machines;
    const mb = all.find((x) => x.machine === 'b');
    return mb && mb.status === 'online' && mb.sessions.find((s) => s.name === name && s.status === 'waiting');
  });
  assert.equal(card.profile.name, 'work');
  const all = (await hub('/api/machines/sessions')).json.machines;
  assert.ok(all.some((x) => x.machine === null && Array.isArray(x.sessions)), "the hub's own sessions are in the list too");
  assert.equal(JSON.stringify(all).includes('127.0.0.1:9'), false, 'no profile values');

  // --- the terminal, through the hub's WebSocket relay ---
  let screen = '';
  const ws = new WebSocket(`ws://127.0.0.1:${a.port}/m/b/ws/term?name=${name}&cols=100&rows=30`, { headers: { Origin: a.base, Cookie: hub.cookie } });
  ws.on('message', (d) => (screen += d.toString()));
  await new Promise((resolve, reject) => {
    ws.on('open', resolve);
    ws.on('error', reject);
  });
  await until('launcher output through the hub', () => screen.includes('FAKE-LAUNCH profile=work'));
  assert.ok(screen.includes('漢字') && screen.includes('🙂'), 'UTF-8 intact through the relay');
  ws.send(JSON.stringify({ t: 'in', d: 'typed via hub\r' }));
  await until('typed keys', () => screen.includes('GOT: typed via hub'));

  // --- send, upload, switch profile ---
  assert.equal((await hub(`/m/b/api/sessions/${name}/send`, { body: { text: 'hello from the hub' } })).status, 200);
  await until('the message', () => screen.includes('GOT: hello from the hub'));
  const up = await hub(`/m/b/api/sessions/${name}/upload`, { raw: Buffer.from('bytes-through-the-hub'), headers: { 'Content-Type': 'application/octet-stream', 'X-File-Name': encodeURIComponent('shot.png') } });
  assert.equal(up.status, 200, up.text);
  assert.equal(path.dirname(up.json.path), path.join(fs.realpathSync(b.work), '.uploads'));
  assert.equal(fs.readFileSync(up.json.path, 'utf8'), 'bytes-through-the-hub');
  assert.equal((await hub(`/m/b/api/sessions/${name}/switch`, { body: { profile: 'reserve' } })).status, 200);
  await until('the session on the other profile', () => screen.includes('FAKE-LAUNCH profile=reserve'));

  // --- B's password stays B's: not reachable through the hub ---
  const pw = await hub('/m/b/api/settings/password', { body: { current: PASSWORD, next: 'another-password' } });
  assert.equal(pw.status, 403);
  assert.equal(pw.json.code, 'bad-answer');

  // --- B revokes the code-paired hub: "not authorised" at once ---
  const tokens = JSON.parse(b.cli('tokens', '--json'));
  assert.equal(tokens.length, 1);
  b.cli('tokens', 'revoke', tokens[0].id, '--yes');
  const after = await hub('/m/b/api/state');
  assert.equal(after.status, 403);
  assert.equal(after.json.code, 'computer-not-allowed');
  assert.equal((await hub('/api/machines?fresh=1')).json.machines.find((m) => m.name === 'b').state, 'unauthorised');

  // --- the same dashboard by SSH while it is under Computers: refused, and the right it just gave handed back ---
  const twice = await hub('/api/machines/ssh', { body: { target: 'alex@b-host', name: 'bssh' } });
  assert.equal(twice.status, 409, twice.text);
  assert.equal(twice.json.code, 'already-added');
  assert.deepEqual(JSON.parse(b.cli('tokens', '--json')), [], 'no second token there');
  // Removed here: its right was gone already, so there is nothing to remove there.
  const gone = await hub('/api/machines/b/remove', { body: { confirm: 'b' } });
  assert.equal(gone.json.revoked, true);
  assert.equal(gone.json.note, null);

  // --- add by SSH in one step (fake ssh, real tunnel, hoprig only in the login shell) ---
  const viaSsh = await hub('/api/machines/ssh', { body: { target: 'alex@b-host', name: 'bssh' } });
  assert.equal(viaSsh.status, 200, viaSsh.text);
  assert.equal(viaSsh.json.machine.state, 'online');
  assert.ok((await hub('/m/bssh/api/state')).json.sessions.some((s) => s.name === name));
  assert.ok(ssh.calls().some((c) => c.at(-1).startsWith('$SHELL -lic')), 'found through the login shell');
  ws.close();
  await hub(`/m/bssh/api/sessions/${name}/kill`, { body: {} }).catch(() => {});

  // --- removing the SSH one revokes its token on B too ---
  assert.equal((await hub('/api/machines/bssh/remove', { body: { confirm: 'bssh' } })).json.revoked, true);
  assert.deepEqual(JSON.parse(b.cli('tokens', '--json')), []);
});

test('a computer behind a router joins the hub by itself: driven from the hub, back after a restart, then leaves', { skip, timeout: 180_000 }, async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hop-join-'));
  const a = await machine(root, 'a');
  // B can SSH to A's machine (fake ssh; A's hoprig is found only in the login shell). A cannot reach B at all.
  const toA = fakeRemote(path.join(root, 'ssh-to-a'), {
    script: `export HOPRIG_CONFIG_DIR='${a.config}' HOPRIG_STATE_DIR='${a.state}' HOPRIG_PROFILES_DIR='${a.profiles}' CLAUDE_CONFIG_DIR='${a.claude}' HOPRIG_WORKSPACE_DIR='${a.workspace}'\nexec "${process.execPath}" "${BIN}" "$@"`,
  });
  const b = await machine(root, 'b', { PATH: toA.sshEnv.PATH, FAKE_SSH_LOG: toA.log, FAKE_SSH_SHELL: toA.sshEnv.FAKE_SSH_SHELL }); // seal: the PATH test/machines/harness.mjs sealed
  t.after(() => stopAll([a, b], root));
  await Promise.all([serve(a), serve(b)]);
  const hub = await browser(a);
  const home = await browser(b);

  // --- on B: Settings → Connect this computer to another dashboard ---
  const joined = await home('/api/joins', { body: { target: 'alex@a-server' } });
  assert.equal(joined.status, 200, joined.text);
  const jid = joined.json.joined.id;
  const machineOf = async () => (await hub('/api/machines?fresh=1')).json.machines.find((m) => m.via === 'join');
  const m = await machineOf();
  assert.equal(m.state, 'online');
  assert.ok(toA.calls().every((c) => !JSON.stringify(c).includes('hop_')), 'the token never on a command line');
  assert.deepEqual(JSON.parse(a.cli('tokens', '--json')), [], 'B got no right to control A');
  assert.equal(JSON.parse(b.cli('tokens', '--json')).length, 1, 'A got a token for B');

  // --- A drives B through the reverse tunnel ---
  const started = await hub(`/m/${m.name}/api/sessions`, { body: { dir: b.work, profile: 'work', mode: 'new' } });
  assert.equal(started.status, 200, started.text);
  let screen = '';
  const ws = new WebSocket(`ws://127.0.0.1:${a.port}/m/${m.name}/ws/term?name=${started.json.name}&cols=80&rows=24`, { headers: { Origin: a.base, Cookie: hub.cookie } });
  ws.on('message', (d) => (screen += d.toString()));
  await new Promise((resolve, reject) => {
    ws.on('open', resolve);
    ws.on('error', reject);
  });
  await until('B\'s terminal on A', () => screen.includes('FAKE-LAUNCH profile=work'));
  ws.send(JSON.stringify({ t: 'in', d: 'from the hub\r' }));
  await until('typed keys reach B', () => screen.includes('GOT: from the hub'));
  ws.close();

  // --- B restarts: offline on A meanwhile, then back by itself (the service keeps the tunnel, not the command) ---
  b.child.kill('SIGTERM');
  await new Promise((r) => b.child.once('exit', r));
  await until('B offline on A', async () => (await machineOf()).state === 'offline');
  assert.match((await machineOf()).error, /connects again by itself/);
  await serve(b);
  await until('B online again on A', async () => (await machineOf()).state === 'online', 30_000);

  // --- B leaves: A forgets it ---
  const home2 = await browser(b);
  const left = await home2(`/api/joins/${jid}/leave`, { body: {} });
  assert.equal(left.status, 200, left.text);
  assert.equal(left.json.hubForgot, true);
  assert.equal(await machineOf(), undefined);
  assert.deepEqual(JSON.parse(b.cli('tokens', '--json')), []);
});

test('direct link: B joins A by address + code; A drives B (terminal, resize, 5 MB upload); B restarts; Leave', { skip, timeout: 180_000 }, async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hop-link-'));
  const [a, b] = await Promise.all([machine(root, 'a'), machine(root, 'b')]);
  t.after(() => stopAll([a, b], root));
  await Promise.all([serve(a), serve(b)]);
  const hub = await browser(a);
  const home = await browser(b);

  // --- A: "Add a computer that connects by itself" → a code; B: address + code ---
  const c = (await hub('/api/links/code', { body: {} })).json;
  const joined = await home('/api/joins', { body: { url: a.base, code: c.code } });
  assert.equal(joined.status, 200, joined.text);
  assert.equal(joined.json.joined.via, 'link');
  assert.equal(joined.json.joined.state, 'up');
  const machineOf = async () => (await hub('/api/machines?fresh=1')).json.machines.find((m) => m.via === 'link');
  const m = await machineOf();
  assert.equal(m.state, 'online');
  assert.deepEqual(JSON.parse(a.cli('tokens', '--json')), [], 'B got no right to control A');
  assert.equal(fs.readFileSync(path.join(a.config, 'machines.json'), 'utf8').includes('ccl_'), false, 'A keeps only the secret\'s hash');

  // --- A sees B's sessions and drives a terminal on B: typing and resizing ---
  const sh = await hub(`/m/${m.name}/api/shells`, { body: {} });
  assert.equal(sh.status, 200, sh.text);
  await until('B\'s shell in the list of all computers', async () => {
    const all = (await hub('/api/machines/sessions')).json.machines.find((x) => x.machine === m.name);
    return all && all.status === 'online' && all.sessions.some((s) => s.name === sh.json.name);
  });
  let screen = '';
  const ws = new WebSocket(`ws://127.0.0.1:${a.port}/m/${m.name}/ws/term?name=${sh.json.name}&cols=80&rows=24`, { headers: { Origin: a.base, Cookie: hub.cookie } });
  ws.on('message', (d) => (screen += d.toString()));
  await new Promise((resolve, reject) => {
    ws.on('open', resolve);
    ws.on('error', reject);
  });
  ws.send(JSON.stringify({ t: 'resize', cols: 71, rows: 23 }));
  await new Promise((r) => setTimeout(r, 300));
  ws.send(JSON.stringify({ t: 'in', d: 'stty size; echo typed-through-the-link\r' }));
  await until('the resize and the typing reached B', () => screen.includes('23 71') && screen.includes('typed-through-the-link'));
  ws.close();

  // --- a 5 MB upload through the link arrives byte for byte ---
  const data = crypto.randomBytes(5 * 1024 * 1024);
  const up = await hub(`/m/${m.name}/api/sessions/${sh.json.name}/upload`, { raw: data, headers: { 'Content-Type': 'application/octet-stream', 'X-File-Name': 'big.bin' } });
  assert.equal(up.status, 200, up.text);
  const sha = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
  assert.equal(sha(fs.readFileSync(up.json.path)), sha(data));

  // --- B restarts: offline on A meanwhile, then back by itself ---
  b.child.kill('SIGTERM');
  await new Promise((r) => b.child.once('exit', r));
  await until('B offline on A', async () => (await machineOf()).state === 'offline');
  await serve(b);
  await until('B online again on A', async () => (await machineOf()).state === 'online', 30_000);

  // --- Leave on B: A forgets it ---
  const home2 = await browser(b);
  const list = (await home2('/api/joins')).json.joined;
  const left = await home2(`/api/joins/${list[0].id}/leave`, { body: {} });
  assert.equal(left.status, 200, left.text);
  assert.equal(left.json.hubForgot, true);
  assert.equal(await machineOf(), undefined);
});
