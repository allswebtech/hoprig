// The shipped gateway told truly (src/addons/localgateway.mjs works, update): "works" means its health route says ok AND
// its model list and its first page answer below 500, not only that a process listens; a copy that listens but fails
// says why in one line and which press mends it; Update brings the version Hoprig was tested with (the pin), never the
// newest, and leaves a copy at or above the pin alone, unless the log says a part of the install is missing. The npm and
// the gateway are stand-ins on a port of their own; nothing of the real system is reached.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import test from 'node:test';
import { sandbox } from '../server/helpers.mjs';
import { ownPort } from '../preview/ownports.mjs';

const box = sandbox('gateway-works');
const { saveConfig } = await import('../../src/config.mjs');
const { localGateway } = await import('../../src/addons/localgateway.mjs');
const { SHIPPED, GATEWAY_PIN } = await import('../../src/addons/gateways.mjs');
const { toolsDir, stateDir } = await import('../../src/paths.mjs');

const freePort = ownPort;
const port = await freePort();
saveConfig({ addons: { trouteai: { port } } });
process.env.DATA_DIR = path.join(box.root, 'gw-data');

// What the stand-in answers: a status for each of the three addresses, and the headers it saw on the model list.
const says = { health: 200, models: 200, page: 200 };
const seenAuth = [];
let server = null;
const listen = () => new Promise((r) => {
  server = http.createServer((q, s) => {
    if (q.url === '/healthz') return s.writeHead(says.health).end('ok');
    if (q.url.startsWith('/v1/models')) {
      seenAuth.push(q.headers.authorization || null);
      return s.writeHead(says.models).end('{}');
    }
    return s.writeHead(says.page).end('<h1>page</h1>');
  }).listen(port, '127.0.0.1', r);
});
const unlisten = () => new Promise((r) => (server ? server.close(() => r()) : r()));
test.after(async () => {
  await unlisten();
  box.cleanup();
});

// An npm that writes a made-up package at the version it was asked for ("latest" is 1.0.99 for the stand-in).
function fakeNpm() {
  const calls = [];
  const run = async (argv, { onLine = () => {} } = {}) => {
    calls.push(argv);
    const prefix = argv[argv.indexOf('--prefix') + 1];
    const asked = argv.at(-1).slice(argv.at(-1).lastIndexOf('@') + 1);
    const version = asked === 'latest' ? '1.0.99' : asked;
    const pkg = path.join(prefix, 'node_modules', 'trouteai');
    fs.mkdirSync(path.join(pkg, 'bin'), { recursive: true });
    fs.writeFileSync(path.join(pkg, 'package.json'), JSON.stringify({ name: 'trouteai', version, bin: { trouteai: 'bin/trouteai.mjs' } }));
    fs.writeFileSync(path.join(pkg, 'bin', 'trouteai.mjs'), 'process.exit(0);\n');
    fs.mkdirSync(path.join(prefix, 'node_modules', '.bin'), { recursive: true });
    const shim = path.join(prefix, 'node_modules', '.bin', process.platform === 'win32' ? 'trouteai.cmd' : 'trouteai');
    fs.rmSync(shim, { force: true });
    if (process.platform === 'win32') fs.writeFileSync(shim, '@echo off\r\n');
    else fs.symlinkSync(path.join('..', 'trouteai', 'bin', 'trouteai.mjs'), shim);
    onLine(`added trouteai@${version}`);
    return { ok: true, code: 0 };
  };
  const check = async (argv) => {
    const dir = path.dirname(path.dirname(argv[1]));
    return { ok: true, stdout: `TRouteAI ${JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')).version}\n`, stderr: '' };
  };
  return { calls, run, check };
}
const make = async (version = GATEWAY_PIN) => {
  for (const d of ['trouteai', 'trouteai-v', 'trouteai.json']) fs.rmSync(path.join(toolsDir(), d), { recursive: true, force: true });
  fs.rmSync(path.join(stateDir(), 'addons', 'trouteai.log'), { force: true });
  Object.assign(says, { health: 200, models: 200, page: 200 });
  seenAuth.length = 0;
  const npm = fakeNpm();
  const g = localGateway(SHIPPED[0], { shipped: true, reason: () => null, tools: { run: npm.run, check: npm.check }, sameUser: async () => 'own' });
  await g.install({ onLine: () => {} });
  if (version !== GATEWAY_PIN) {
    const pj = path.join(toolsDir(), 'trouteai', 'node_modules', 'trouteai', 'package.json');
    fs.writeFileSync(pj, JSON.stringify({ ...JSON.parse(fs.readFileSync(pj, 'utf8')), version }));
  }
  npm.calls.length = 0;
  return { g, npm };
};
const writeLog = (text) => {
  fs.mkdirSync(path.join(stateDir(), 'addons'), { recursive: true });
  fs.writeFileSync(path.join(stateDir(), 'addons', 'trouteai.log'), text);
};

test('works: the health route, the model list and the first page all answer', async () => {
  const { g } = await make();
  await listen();
  try {
    assert.deepEqual(await g.works(), { works: true });
    assert.equal(await g.ready(), true);
  } finally {
    await unlisten();
  }
});

test('works: a process that says ok on its health route but whose pages answer 500 does not work, and says so in one line', async () => {
  const { g } = await make();
  says.page = 500;
  await listen();
  try {
    const w = await g.works();
    assert.equal(w.works, false);
    assert.match(w.why, /^TRouteAI runs, but its pages do not answer \(HTTP 500\)\./);
    assert.equal(w.mend, 'restart', 'a copy at the tested version: only a restart is offered');
    assert.equal(await g.ready(), false, 'the health check of the setup tool says the same');
  } finally {
    await unlisten();
  }
});

test('works: a model list that answers 500, or a health route that does not say ok, does not work either; a refused key (401) still does', async () => {
  const { g } = await make();
  await listen();
  try {
    says.models = 500;
    assert.match((await g.works()).why, /model list/);
    says.models = 401;
    assert.deepEqual(await g.works(), { works: true }, '401 means it answers and wants a key');
    says.health = 503;
    assert.match((await g.works()).why, /ready/);
  } finally {
    await unlisten();
  }
});

test('works: nothing answers at all is said too, and the key Hoprig made is the one that asks for the model list', async () => {
  const { g } = await make();
  const w = await g.works();
  assert.equal(w.works, false);
  assert.match(w.why, /does not answer/);
  await listen();
  try {
    await g.works({ auth: { authorization: 'Bearer made-up-key' } });
    assert.deepEqual(seenAuth.at(-1), 'Bearer made-up-key');
  } finally {
    await unlisten();
  }
});

test('works: a copy older than the tested version that fails is told to Update, with the version that mends it', async () => {
  const { g } = await make('1.0.11');
  says.page = 500;
  await listen();
  try {
    const w = await g.works();
    assert.equal(w.mend, 'update');
    assert.ok(w.why.endsWith(`The tested version ${GATEWAY_PIN} mends this.`), w.why);
  } finally {
    await unlisten();
  }
});

test('works: the log says a package is missing and nothing answers: the install is told as broken, Update mends it', async () => {
  const { g } = await make();
  writeLog('Error: Failed to load external module zod-0a1b2c3d4e5f6a7b: ERR_MODULE_NOT_FOUND: Cannot find package zod-0a1b2c3d4e5f6a7b\n');
  const w = await g.works();
  assert.equal(w.works, false);
  assert.equal(w.mend, 'update');
  assert.match(w.why, /^A part of TRouteAI.s install is missing, so it does not start\./);
});

test('Update installs the tested version (the pin), never the newest', async () => {
  const { g, npm } = await make('1.0.11');
  const r = await g.update({ onLine: () => {} });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(npm.calls.at(-1).at(-1), `trouteai@${GATEWAY_PIN}`);
  assert.equal(r.version, GATEWAY_PIN);
});

test('Update leaves a copy at or above the pin alone and says so', async () => {
  for (const v of [GATEWAY_PIN, GATEWAY_PIN.replace(/\d+$/, (n) => String(Number(n) + 1))]) { // the pin, and one above it
    const { g, npm } = await make(v);
    const lines = [];
    const r = await g.update({ onLine: (l) => lines.push(l) });
    assert.equal(r.ok, true);
    assert.equal(npm.calls.length, 0, `nothing is installed over ${v}`);
    assert.match(lines.join('\n'), new RegExp(`${GATEWAY_PIN}`));
    assert.equal((await g.status()).version, v);
  }
});

test('Update on a copy at the pin whose log says a package is missing and that does not run: the pin is installed again', async () => {
  const { g, npm } = await make();
  writeLog('Error: Cannot find package zod-0a1b2c3d4e5f6a7b imported from the install\n');
  const r = await g.update({ onLine: () => {} });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(npm.calls.at(-1).at(-1), `trouteai@${GATEWAY_PIN}`);
});
