// The world of the way-back tests with a new version whose start never answers (gatewaystage-leftover.test.mjs,
// gatewaystage-stubborn.test.mjs): the shipped gateway's add-on with a stand-in npm that writes a made-up gateway into
// the prefix it is given, a real SQLite database, and per version how its start goes wrong. The made-up gateway records
// each of its processes (version, role, pid) in a file of the test. `modes.pin`: the mode of the version that runs
// before the update (default ok).
//   ok        listens on its port, ready 200 (the version that runs before the update)
//   linger    as ok, but on SIGTERM it closes its port and ends 1.5 s later (a server that drains and closes its database)
//   lag       listens, its ready route says 503 starting, holds the database open after writing into it; on SIGTERM as linger
//   lagaway   listens, ready 503; its child leaves the process group, writes into the database and ends 1.5 s after it
//   hang      never listens on its port, holds the database open after writing into it
//   side      never listens on its port; its child (same process group) listens on a port of its own and writes into the database
//   stubborn  never listens on its port, holds the database open, ignores SIGTERM
//   away      never listens on its port; its child leaves the process group (detached) and keeps running from the folder
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { boxProcesses, sandbox } from '../server/helpers.mjs';
import { ownPort } from '../preview/ownports.mjs';

export async function leftoverWorld(name, modes) {
  const box = sandbox(name);
  const { saveConfig } = await import('../../src/config.mjs');
  const { localGateway } = await import('../../src/addons/localgateway.mjs');
  const { SHIPPED, GATEWAY_PIN } = await import('../../src/addons/gateways.mjs');
  const { toolsDir } = await import('../../src/paths.mjs');
  const port = await ownPort();
  const side = await ownPort();
  saveConfig({ addons: { trouteai: { port } } });
  const DATA = path.join(box.root, 'gw-data');
  process.env.DATA_DIR = DATA;
  const seen = path.join(box.root, 'seen.jsonl');
  const DB = path.join(DATA, 'storage.sqlite');
  const modeOf = (v) => modes[v] || (v === GATEWAY_PIN && modes.pin) || 'ok';

  const entry = (version) => `import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
const port = Number(process.argv[process.argv.indexOf('--port') + 1]);
const data = process.argv[process.argv.indexOf('--data-dir') + 1];
const mode = ${JSON.stringify(modeOf(version))};
fs.appendFileSync(${JSON.stringify(seen)}, JSON.stringify({ version: ${JSON.stringify(version)}, role: 'main', pid: process.pid }) + '\\n');
if (['ok', 'linger', 'lag', 'lagaway'].includes(mode)) {
  const ready = mode === 'ok' || mode === 'linger';
  const server = http.createServer((q, s) => {
    if (q.url.startsWith('/api/health/ready')) { s.writeHead(ready ? 200 : 503, { 'content-type': 'application/json' }); return s.end(ready ? '{"ready":true,"reason":"ok"}' : '{"ready":false,"reason":"starting"}'); }
    s.end(q.url === '/healthz' ? 'ok' : 'gw');
  }).listen(port, '127.0.0.1');
  if (mode === 'lag') {
    globalThis.db = new DatabaseSync(data + '/storage.sqlite');
    globalThis.db.exec("INSERT INTO t VALUES ('migrated')");
  }
  if (mode === 'lagaway') {
    const part = path.join(path.dirname(fileURLToPath(import.meta.url)), 'part.mjs');
    spawn(process.execPath, [part, mode, ${JSON.stringify(version)}, String(${side}), data, ${JSON.stringify(seen)}], { stdio: 'ignore', detached: true }).unref();
  }
  process.on('SIGTERM', () => {
    if (mode === 'ok' || mode === 'lagaway') process.exit(0);
    server.close();
    server.closeAllConnections();
    setTimeout(() => process.exit(0), 1500);
  });
} else {
  setInterval(() => {}, 60_000);
  process.on('SIGTERM', () => (mode === 'stubborn' ? null : process.exit(0)));
  if (mode === 'hang' || mode === 'stubborn') {
    globalThis.db = new DatabaseSync(data + '/storage.sqlite');
    globalThis.db.exec("INSERT INTO t VALUES ('migrated')");
  }
  if (mode === 'side' || mode === 'away') {
    const part = path.join(path.dirname(fileURLToPath(import.meta.url)), 'part.mjs');
    const c = spawn(process.execPath, [part, mode, ${JSON.stringify(version)}, String(${side}), data, ${JSON.stringify(seen)}], { stdio: 'ignore', detached: mode === 'away' });
    if (mode === 'away') c.unref();
  }
}
`;
  const part = `import fs from 'node:fs';
import http from 'node:http';
import { DatabaseSync } from 'node:sqlite';
const [mode, version, side, data, seen] = process.argv.slice(2);
fs.appendFileSync(seen, JSON.stringify({ version, role: mode === 'side' ? 'part' : 'away', pid: process.pid }) + '\\n');
globalThis.db = new DatabaseSync(data + '/storage.sqlite');
globalThis.db.exec("INSERT INTO t VALUES ('migrated')");
if (mode === 'side') http.createServer((q, s) => s.end('side')).listen(Number(side), '127.0.0.1');
else setInterval(() => {}, 60_000);
// lagaway: ends 1.5 s after the process that started it.
const parent = process.ppid;
if (mode === 'lagaway') {
  const look = setInterval(() => {
    try {
      process.kill(parent, 0);
    } catch {
      clearInterval(look);
      setTimeout(() => process.exit(0), 1500);
    }
  }, 100);
}
`;
  const run = async (argv, { onLine = () => {} } = {}) => {
    const prefix = argv[argv.indexOf('--prefix') + 1];
    const version = argv.at(-1).slice(argv.at(-1).lastIndexOf('@') + 1);
    const pkg = path.join(prefix, 'node_modules', 'trouteai');
    fs.mkdirSync(path.join(pkg, 'bin'), { recursive: true });
    fs.writeFileSync(path.join(pkg, 'package.json'), JSON.stringify({ name: 'trouteai', version, bin: { trouteai: 'bin/trouteai.mjs' } }));
    fs.writeFileSync(path.join(pkg, 'bin', 'trouteai.mjs'), entry(version));
    fs.writeFileSync(path.join(pkg, 'bin', 'part.mjs'), part);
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

  const starts = () => (fs.existsSync(seen) ? fs.readFileSync(seen, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);
  /** The pin running from the folder of the layout before version folders, on a fresh database with one row 'old'. */
  const running = async () => {
    for (const d of ['trouteai', 'trouteai-v', 'trouteai.json']) fs.rmSync(path.join(toolsDir(), d), { recursive: true, force: true });
    fs.rmSync(DATA, { recursive: true, force: true });
    fs.mkdirSync(DATA, { recursive: true, mode: 0o700 });
    const db = new DatabaseSync(DB);
    db.exec("PRAGMA journal_mode=WAL; CREATE TABLE t (v TEXT); INSERT INTO t VALUES ('old')");
    db.close();
    const g = localGateway(SHIPPED[0], { shipped: true, reason: () => null, tools: { run, check }, sameUser: async () => 'own' });
    await g.install({ onLine: () => {} });
    const st = await g.start();
    if (!st.ok) throw new Error(`the pin did not start: ${st.error}`);
    return g;
  };
  const rows = () => {
    const db = new DatabaseSync(DB, { readOnly: true });
    try {
      return db.prepare('SELECT v FROM t').all().map((r) => r.v);
    } finally {
      db.close();
    }
  };
  const ready = async (p = port) => {
    try {
      return (await fetch(`http://127.0.0.1:${p}/api/health/ready`, { signal: AbortSignal.timeout(2000) })).status;
    } catch {
      return 0;
    }
  };
  /** Process `pid` has ended (a zombie counts as ended): looked at for up to `ms`. */
  const ended = async (pid, ms = 3000) => {
    const gone = () => {
      try {
        process.kill(pid, 0);
      } catch (e) {
        return e.code !== 'EPERM';
      }
      try {
        const stat = fs.readFileSync(`/proc/${pid}/stat`, 'utf8');
        return stat[stat.lastIndexOf(')') + 2] === 'Z';
      } catch {
        return false; // no /proc (macOS): it lives
      }
    };
    for (const until = Date.now() + ms; !gone(); await new Promise((r) => setTimeout(r, 100))) if (Date.now() > until) return false;
    return true;
  };
  const stageDir = (v) => path.join(toolsDir(), 'trouteai-v', v);
  // What a failing test left: on Linux the sandbox's own processes (never a pid handed to another program since), else
  // the recorded ones.
  const after = async () => {
    const left = process.platform === 'linux' ? boxProcesses(box.root).map((l) => parseInt(l, 10)) : starts().map((s) => s.pid);
    for (const pid of left) if (pid > 1) try { process.kill(pid, 'SIGKILL'); } catch { /* gone */ }
    for (const pid of left) await ended(pid, 2000);
    box.cleanup();
  };
  return { box, port, side, GATEWAY_PIN, running, starts, rows, ready, ended, stageDir, after };
}
