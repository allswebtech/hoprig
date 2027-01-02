// `hoprig desk serve` (src/desk/cli.mjs): Desk started as its own process under Node's permission model with the
// flags (deps.mjs deskNodeFlags) answers on its port and its local socket, so nothing it imports reads
// outside its allows; it refuses inside a coding tool's shell and without the local key; it stops on SIGTERM.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { endOwnProcesses } from '../../seal.mjs';

const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hd3v-')));
const home = path.join(tmp, 'h');
const dirs = { HOPRIG_CONFIG_DIR: path.join(home, 'c'), HOPRIG_STATE_DIR: path.join(home, 's'), HOPRIG_TOOLS_DIR: path.join(home, 't') };
Object.assign(process.env, { HOME: home, USERPROFILE: home, APPDATA: path.join(home, 'ad'), LOCALAPPDATA: path.join(home, 'lad'), ...dirs });
const pids = [];
test.after(() => {
  endOwnProcesses(pids);
  fs.rmSync(tmp, { recursive: true, force: true });
});

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const { portOf, serve } = await import('../../../src/desk/cli.mjs');
const { deskNodeFlags } = await import('../../../src/desk/deps.mjs');
const { callDesk, makeLocalKey } = await import('../../../src/desk/localapi.mjs');
const { deskDataDir, deskKeyDir, deskSocket, deskToolsDir, DESK_PORT } = await import('../../../src/desk/paths.mjs');
const { SECURITY_HEADERS } = await import('../../../src/desk/server.mjs');

test('the port: --port, else HOPRIG_DESK_PORT, else 7436; anything else is refused', () => {
  assert.equal(portOf([], {}), DESK_PORT);
  assert.equal(portOf(['--port', '8473'], { HOPRIG_DESK_PORT: '9' }), 8473);
  assert.equal(portOf([], { HOPRIG_DESK_PORT: '8474' }), 8474);
  assert.equal(portOf(['--port', 'x'], {}), null);
  assert.equal(portOf(['--port', '70000'], {}), null);
});

test('serve refuses inside a coding tool, and before the dashboard made the local key', async () => {
  const lines = [];
  try {
    assert.equal(await serve({ env: { CLAUDECODE: '1' }, toolVars: ['CLAUDECODE'], say: (l) => lines.push(l), signals: false }), null);
    assert.match(lines.pop(), /does not start inside a coding tool/);
    assert.equal(await serve({ env: {}, say: (l) => lines.push(l), signals: false }), null);
    assert.match(lines.pop(), /no local key yet/);
    assert.equal(await serve({ argv: ['--port', 'x'], env: {}, say: (l) => lines.push(l), signals: false }), null);
  } finally {
    process.exitCode = 0;
  }
});

const get = (port, p) => new Promise((resolve, reject) => {
  http.get({ host: '127.0.0.1', port, path: p, headers: { host: 'shop-desk.example.test' } }, (res) => {
    res.resume();
    res.on('end', () => resolve(res));
  }).on('error', reject);
});

test('Inbox as its own process under the permission model: it listens, answers with its headers, and stops on SIGTERM', async () => {
  for (const d of [deskKeyDir(), deskDataDir(), deskToolsDir()]) fs.mkdirSync(d, { recursive: true });
  const key = makeLocalKey();
  const flags = deskNodeFlags({ install: repo });
  // An install has its packages (ws) inside its folder; a checkout may link node_modules from elsewhere (the test
  // computers do): then that real folder is allowed too, as the install folder's own would be.
  const nm = fs.realpathSync(path.join(repo, 'node_modules'));
  if (!nm.startsWith(fs.realpathSync(repo) + path.sep)) flags.splice(1, 0, `--allow-fs-read=${nm}`);
  const child = spawn(process.execPath, [...flags, path.join(repo, 'src', 'desk', 'cli.mjs'), 'serve', '--port', '0'], { env: { ...process.env }, stdio: ['ignore', 'pipe', 'pipe'] });
  pids.push(child.pid);
  let out = '';
  child.stdout.on('data', (d) => {
    out += d;
  });
  child.stderr.on('data', (d) => {
    out += d;
  });
  const port = await new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`Inbox did not start: ${out}`)), 20_000);
    const look = () => {
      const m = /Inbox listens on http:\/\/127\.0\.0\.1:(\d+)/.exec(out);
      if (m) {
        clearTimeout(t);
        resolve(Number(m[1]));
      }
    };
    child.stdout.on('data', look);
    child.on('exit', (code) => reject(new Error(`Inbox ended (${code}): ${out}`)));
  });
  const me = await get(port, '/api/me');
  assert.equal(me.statusCode, 401);
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) assert.equal(me.headers[k], v, k);
  const status = await callDesk('GET /local/status', null, { key, socket: deskSocket() });
  assert.deepEqual([status.schema, status.numbers, status.waiting], [2, [], 0]);
  assert.match((await callDesk('POST /local/ticket', {}, { key, socket: deskSocket() })).ticket, /^[A-Za-z0-9_-]{43}$/);
  assert.ok(fs.existsSync(path.join(deskDataDir(), 'desk.sqlite')), 'the store is in its folder');
  assert.ok(fs.existsSync(path.join(deskKeyDir(), 'signin.sqlite')), 'the sign-ins in the key folder');
  assert.ok(!/ERR_ACCESS_DENIED/.test(out), out);
  const ended = new Promise((resolve) => child.on('exit', (code, signal) => resolve({ code, signal })));
  child.kill('SIGTERM');
  const end = await ended;
  if (process.platform !== 'win32') assert.equal(end.code, 0, `${JSON.stringify(end)} ${out}`);
});

test('join: serve makes each kind with the store, and the API way\'s parts answer Meta\'s callback (not 503)', async () => {
  const { pathToFileURL } = await import('node:url');
  const { openStore } = await import('../../../src/desk/store.mjs');
  const { storeFile, localKeyFile } = await import('../../../src/desk/paths.mjs');
  for (const d of [deskKeyDir(), deskDataDir()]) fs.mkdirSync(d, { recursive: true });
  if (!fs.existsSync(localKeyFile())) makeLocalKey();
  const s = openStore(storeFile());
  const number = s.addNumber({ kind: 'qr', label: 'Join test' });
  s.close();
  const mod = path.join(tmp, 'kind-standin.mjs');
  const fake = pathToFileURL(path.join(repo, 'test', 'desk', 'fakes', 'transport.mjs')).href;
  fs.writeFileSync(mod, `import { fakeTransport } from ${JSON.stringify(fake)};\nexport const made = [];\nexport function createTransport(o) {\n  made.push({ number: o.number, kind: o.kind, store: typeof o.store?.view });\n  return fakeTransport({ number: o.number, kind: o.kind });\n}\n`);
  const lines = [];
  const running = await serve({ argv: ['--port', '0'], env: {}, kinds: { qr: pathToFileURL(mod).href }, say: (l) => lines.push(l), signals: false });
  try {
    assert.ok(running, lines.join(' '));
    const { made } = await import(pathToFileURL(mod).href);
    for (let i = 0; i < 50 && !made.length; i += 1) await new Promise((r) => setTimeout(r, 10));
    assert.deepEqual(made, [{ number, kind: 'qr', store: 'function' }], 'the maker got the open store');
    const hook = await get(running.port, '/hook/whatsapp/n_none0000?hub.mode=subscribe&hub.verify_token=x&hub.challenge=y');
    assert.equal(hook.statusCode, 404, 'the API way answers for a number it does not run (without its parts: 503)');
  } finally {
    await running?.stop();
    process.exitCode = 0;
  }
});
